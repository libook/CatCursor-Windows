# 本地烘焙改为多工作线程并行

本地烘焙需要把当前皮肤与尺寸的全部帧逐帧求值、Direct2D 软件光栅化、裁剪并编码为 PNG，单帧成本高且帧间互不依赖。旧实现只用单个后台线程串行处理全部帧，在多核机器上大部分核心空闲；同时部分钩子与静态初始化存在跨帧共享可变状态，直接并行会产生数据竞争。本决策把烘焙改为固定工作线程池并补齐线程安全边界，缓存文件格式与版本保持不变（仍为 `FrameDiskCache` 的只追加记录 + 无损 PNG）。

## 决策

- **工作线程池**：`bakeWorkerCount()` 按 `hw==0 → 2`、`hw<=2 → 1`、否则 `min(hw-1, 6)` 计算；本机 8 个逻辑核使用 6 个 worker（保留 1 核余量给实时兜底与界面）。worker 用原子计数器 `next.fetch_add(1)` 动态领帧，最后一个退出的 worker 投递完成消息；`finishBake()` 先 join 全部线程，再统一 `closeFiles()` 刷盘并执行原有的 `finalizeBake()` 原子替换。
- **每 worker 独立渲染上下文，共享 staging 写锁**：每个 worker 创建自己的 `SpriteSupply`（独立 `RigEngine`、`DrawSink`、`RigRenderer`、`IWICImagingFactory`），只共享 `shared_ptr<FrameDiskCache>` staging；`FrameDiskCache::write()` 用互斥锁保护追加记录，写失败立即置 `failed_` 并让任务快速失败；删除逐帧 `fflush`，改为 `closeFiles()` 时统一由 `fclose` 刷盘。
- **钩子与静态状态线程安全**：`DogHooks::sync()` 返回 `thread_local DogConfig`；`rig_draw.h` 的 `glyphs()` 改为函数内 `static const`（magic static）；兔耳折叠值移入 `Pose::Ear::fold`，由 `RabbitExactHooks::pose()` 每帧写入，删除共享的 `lastFold`；删除从未读取但会被并发写入的全局 `gFaceN`。熊猫钩子已有的 `thread_local` 缓冲保持不变。
- **逐帧确定性画布**：`SpriteSupply::rasterize()` 每帧从 `initialCanvas(scale)` 重新计算画布（触及边界时只在本帧内扩展到 384），不继承上一帧或上一个 worker 扩展后的画布。否则画布原点（160 与 192）随渲染历史变化，Direct2D 路径坐标在 float 转换时的舍入差异会让少数边缘像素依赖渲染顺序；这是 6 线程下兔剩余 3 帧不确定性的根因，也与 `layerPool` 无关。
- **失败与取消**：worker 异常或写盘失败会累加 `failures` 并置 `cancel`；关闭窗口/切换目标时 `cancelBake()` join 全部线程并移除 staging；保留复用、失败记录与日志字段，并新增 `workers=%d` 与 `elapsed_ms`。

## 被否决的方案

- **按帧区间静态分片，各自写文件后合并**：需要额外的临时文件、合并与清理逻辑，且不同片段帧成本不均会造成尾部长尾；动态领帧更简单且负载均衡。
- **全局锁共享一个渲染器**：实现最简单但把光栅化重新串行化，实测 6 线程加渲染锁后黑猫烘焙约 5 秒级退化（相对正常并行明显变慢），不能接受。
- **保持跨帧复用画布**：速度略好，但输出依赖 worker 调度顺序（同一皮肤两次烘焙可能出现少量边缘像素差），违背缓存复用与像素确定性。

## 实测与验证（2026-12-30，本机 Ultra 7 258V，隔离临时配置，`scale=0.6825`）

- 黑猫 5192 帧：旧单线程基线约 24.97 s → 6 线程 10.0–11.0 s（约 2.3–2.5×）。
- 狗 1698 帧：旧单线程基线约 8.31 s → 6 线程 3.4–3.6 s（约 2.4×）。
- 兔 1698 帧：旧单线程基线约 7.74 s → 6 线程 4.1–4.7 s（约 1.8×）。
- 确定性：同一版本 6 线程兔两次烘焙 PNG 字节完全一致；单 worker 正序/逆序与 6 线程结果一致。缓存格式未变，exe 时间戳变化会按既有逻辑换目录。
- 像素差异：新实现与旧单线程基线相比，黑猫/狗有少量记录在个别边缘通道相差 1–25 级（黑猫 76/5128 条约 1.5%，狗 3/1634 条约 0.2%），来自旧实现按渲染历史混用 320/384 画布的浮点舍入；新实现固定为逐帧画布，输出不再随顺序变化。兔的旧基线本身受 `lastFold` 竞态影响，不做逐字节对比；修正折叠状态后 `golden_regress.cjs --quick --skin rabbit` 的 avgMAE 从 0.952 降到 0.914、avgPSNR 从 34.96 升到 35.77 dB（更接近 JS 真值）。