# 参考资产转换器（`cc-animal-converter`）

把上游 macOS 版的 JS 动画/外观定义转换为确定性的 `.ccpack` 资产包与 JSON 清单。转换只发生在开发/构建期，不进入用户运行时。

## 用法

```powershell
# 默认转换 black + orange，输出到 spec/generated/
node spec/tools/convert-assets.cjs

# 显式指定皮肤、输出目录与缓存目录
node spec/tools/convert-assets.cjs --skins black,orange --out spec/generated --name black-orange --cache-dir spec/.cache/converter

# 冷转换（不读不写缓存）
node spec/tools/convert-assets.cjs --no-cache --out spec/generated

# 漂移检查：完全旁路缓存冷重算，与磁盘上的包/清单逐字节对比（忽略清单换行符 CRLF/LF）
node spec/tools/convert-assets.cjs --check --out spec/generated

# 全量 15 皮肤包的漂移检查（冷重算，约 4 s）
node spec/tools/convert-assets.cjs --check --no-cache --skins all --out spec/generated --name all-skins

# 独立 L0 校验
node spec/tools/validate-pack.cjs spec/generated/all-skins.ccpack --manifest spec/generated/all-skins.manifest.json

# 独立体积报告（raw/DEFLATE 预算与各节构成）
node spec/tools/measure-size.cjs --pack spec/generated/all-skins.ccpack --out size-report.json
```

退出码：

| 退出码 | 含义 |
|---:|---|
| `0` | 转换成功；或 `--check` 确认产物与冷重算一致 |
| `1` | 转换失败（不支持的皮肤/钩子 fail-closed、L0 校验失败、超出包体积预算）；或 `--check` 发现缺失/包或清单漂移、冷重算超出体积预算 |
| `2` | 命令行用法错误或文件 I/O 错误 |

`--skins` 支持逗号分隔；`all` 会展开到 `src/rig/skins.json` 的全部 15 款皮肤。全量 15 款皮肤（含钩子元数据/程序/能力引用/片段）打包为 `spec/generated/all-skins.*`（validator 通过）：`black`/`orange` 各含 13 条专属 rest 片段，`silver`（28 条）、`devon`（22 条）、`longhair`（27 条）含完整 breed rest 配方，其余 10 款共享 10 条 rest 片段。未注册皮肤、未登记钩子家族/种类或未被家族声明的上游钩子均 fail-closed 报错并给出 `animal/skin/family/hook/owner/upstreamHash/code` 诊断。

### 体积门禁

转换与 `--check` 都会对构建出的 `.ccpack` 执行体积预算检查（`spec/tools/lib/size.cjs`）：raw ≤ **2,800,000 B** 且 DEFLATE（zlib raw, level 9）≤ **700,000 B**。任一超限即返回退出码 `1`，不写产物，并在 stderr 输出 `BUDGET FAIL` 及构成报告：每节的 `rawBytes/paddedBytes/itemCount/stride`、节合计、容器头/ToC/对齐开销、raw 与 DEFLATE 实际值/上限。独立工具 `measure-size.cjs` 可对已有包输出同样口径的 JSON 报告。

## 清单新增的 `pool` 块

清单顶层新增（可选但转换器总是写入）的 `pool` 便于跨版本 diff 总量：

```json
"pool": { "frames": 7952, "clips": 493, "tailRefs": 3051, "uniqueTailCurves": 1685, "hookPrograms": 45, "capabilities": 7 }
```

- `tailRefs` 是逻辑尾帧引用总数（15 皮肤所有片段中带尾帧的帧数，对应旧 `rest_clips_gen.h` 的 `kRestTailCount=3051` 语义）；
- `uniqueTailCurves` 是 `TAILS` 节实际存储的唯一曲线记录数（按 156 B 内容寻址去重）；两者关系为 `tailRefs ≥ uniqueTailCurves`，validator 会校验。
- `frames`/`clips`/`hookPrograms`/`capabilities` 必须与包内对应节计数一致。

## 输入与输出

输入（相对仓库根）：

- 上游运行时代码与数据：`Resources/upstream/{cat.js,calico.js,golden.js,cat_models.cjs,silver_rest.cjs,breed_rest.cjs}`、`tools/rig/skins.cjs`
- 项目契约/注册表：`src/rig/skins.json`、`src/animation_contract.h`、`src/rig/pose_clips.h`

输出（`--out` 目录，默认 `spec/generated/`）：

- `<name>.ccpack`：规范 v1 二进制包（13 个节，含可选 `SPECS` 节）
- `<name>.manifest.json`：canonical JSON 清单（皮肤/片段/钩子内容哈希、`coat`/`hookFamily`/能力集合、契约引用、上游 commit 与源文件 SHA-256、包 SHA-256/大小/节数、`pool` 总量块）
- `<name>.hook-coverage.json`：钩子覆盖报告（`families` 列出全部 12 个家族/45 个 lowering 函数的入口、helper 列表、lowering 模式 `core`/`core+capability`/`capability:<id>`、能力、哈希、步数、应用皮肤与说明；`capabilities` 列出本包实际使用的能力；`skins` 列出每皮肤钩子程序哈希/源码哈希/上游哈希/步数/指令数）

全量 15 皮肤产物内容（`spec/generated/all-skins.ccpack`，2,767,712 B；DEFLATE 509,285 B；两项预算均通过）：

- 68 条片段契约（`CONTRACTS` 全量输出，保持 `src/animation_contract.h` 顺序）
- 共享帧池 **7,952 帧**（classic 1,165 + rest 全量 6,787）：仅对**整 clip 内容签名完全相同**的片段做帧区间复用；内容签名含契约、帧姿态/尾曲线与时长/循环等元数据
- 尾曲线：**3,051 条逻辑尾引用**，按 156 B 曲线内容寻址去重后 `TAILS` 节存 **1,685 条唯一曲线**（`manifest.pool.tailRefs=3051`、`pool.uniqueTailCurves=1685`）。来源：shared rest 10 条（无尾）+ `black` 13 条（302 尾）+ `orange` 13 条（302 尾）+ `silver` 28 条 + `devon` 22 条 + `longhair` 27 条，全部按上游配方提取；内容完全相同的曲线复用同一记录，逻辑尾帧语义不变。去重前按每条逻辑尾帧存一份曲线会达到约 2.83 MB 原始数据，仅此一项就超过 2.8 MB raw 上限。`black-orange` 包同理：`pool.tailRefs=604`、唯一曲线 290 条（包 1,600,640 B）
- 片段总数 **493**，命名空间化为 `<skin>.<contractId>`（例如 `black.clip.idle`、`orange.nk.circle`）；每皮肤片段数：`black`/`orange` 39（16 classic + 10 shared rest + 13 专属 rest）、`silver` 54（+28）、`devon` 48（+22）、`longhair` 53（+27），其余 10 款各 26（16 classic + 10 shared rest）
- `black`/`orange` 无钩子/能力引用；其余 13 款皮肤覆盖 11 个钩子家族共 **45 个唯一 `CCIR` v1 程序**与 **7 项能力**（`all-skins.hook-coverage.json` 含 12 个家族/45 个降低函数的 `families` 段与每皮肤 `skins` 段）；`golden`/`rabbit` 仍是轻量样板包（7 个程序、1,414,568 B、52 片段、4,562 帧、无 rest 尾曲线）
- 非 `paint` 钩子全部为核心原语程序（`silver.tailPaint` 按注册表使用 `cc.raster.tail-material.v1`）；`dog`/`pug`/`dachshund` 的矢量 `paint` 因上游 helper 栈（旋转路径批次）无法原语化，按规范映射到已登记能力 `cc.vector.canine-paint.v1`，转换器只产出 `cap()` 调用而不嵌入原始 JS；`calico`/`panda`/`maodie`/`retriever` 的 `paint` 同样映射到已登记的栅格能力；`silver`/`devon`/`longhair` 的 `paint` 为 `core+capability`（核心绘制 + `leg-shade`/`ear-lining` 调用）
- 45 个家族降低程序已全部可编译（12 个家族，11 个含钩子），`buildPackModel` 按选中皮肤收集唯一 `HOOK_PROGRAMS`、`HOOK_CODE`、`CAPABILITY_REFS` 与 `CAPABILITIES`，并把 `CALL_CAP` 索引重映射到包内能力顺序
- `SPECS` 可选节（`0x0040`）：`{ animals, coats }` 的 canonical UTF-8 JSON，承载动物尺寸/头部参数与毛色调色板，供后续引擎绘制使用

## 增量缓存

- 缓存默认位于 `spec/.cache/converter/`（已 gitignore），缓存键 schema 版本 `2`（钩子数据入条目）。
- 键由内容哈希依赖图计算：共享项依赖缓存 schema、采样配方、钩子工具链文件哈希与 `cat.js` / `tools/rig/skins.cjs` / `src/animation_contract.h` / `src/rig/pose_clips.h`；每皮肤项再叠加注册表静态字段（`key/rig/animal/coat`）与工具链哈希；`CLIP_DEPENDENCY_FILES` 含 `silver_rest.cjs` 与 `breed_rest.cjs`，breed rest 配方变化会使旧缓存失效。
- 缓存条目带 envelope（version/kind/key/digest/data），读取时校验 digest；损坏条目计为 `corrupt` 并回退重算，不阻塞构建。
- 全命中时**不加载 VM、不执行上游 JS 提取**，只复用缓存数据重新组装/校验并写产物；删除单个皮肤缓存时仅该皮肤重算，共享池与另一皮肤仍命中。
- 写入采用临时文件 + 原子替换；输出字节与冷转换完全一致。

## 确定性

- 同一输入冷跑与增量跑产出的 `.ccpack` 和清单逐字节一致。
- 数值统一经 `normF32`（`-0 → 0`、非有限值拒绝）；字符串、JSON key 与节顺序均规范化。
- `--check` 始终冷重算且不读不写缓存；回读清单时按 UTF-8 BOM 与 CRLF/LF 归一化比较，避免 Windows 换行误报。

## 本机参考耗时（2026-12-30，Windows / Node v22.23.2）

| 命令 | 耗时 |
|---|---:|
| 已退役旧导出器（历史基线，不再随仓库提供） `export_animals.cjs --check` | ~1.04 s |
| 已退役旧导出器（历史基线，不再随仓库提供） `export_rest_clips.cjs --check` | ~2.43 s |
| 转换器冷跑 `--no-cache`（black+orange） | ~1.2 s |
| 转换器冷跑 `--no-cache --skins golden,rabbit`（含 7 个钩子程序编译） | ~1.2 s |
| 转换器冷跑 `--no-cache --skins all`（15 皮肤/全量 rest/45 钩子程序） | ~2.9–3.5 s |
| 转换器首次填充缓存 | ~2.3 s |
| 转换器增量全命中 | ~1.0 s |
| 转换器 `--check`（black+orange，冷重算，不读写缓存） | ~1.8 s |
| 转换器 `--check --no-cache --skins all`（全量冷重算） | ~3.9 s |

增量全命中与冷转换都明显低于 3 s 软目标（软目标不作为 CI 硬门禁；CI 以 `--check` 与字节确定性为准）。旧导出器仅作参考基线：两者合计 ~3.5 s，且 `export_rest_clips.cjs --check` 在 Windows 上有 CRLF 误报问题，新转换器已通过换行归一化避免。

## 与旧导出器的上游数据一致性验证

转换器的 classic 与全部 rest 配方（shared、black、orange、silver、devon、longhair）已与上游/旧导出器比对通过：旧 `src/rig/rest_clips_gen.h` 常量 `kRestClipCount_shared=10`、black=13、orange=13、silver=28、devon=22、longhair=27、`kRestFrameCount=6787`、`kRestTailCount=3051` 与全量包 `pool`/帧池计数一致（rest 池 7,952 - classic 1,165 = 6,787 帧；`pool.tailRefs=3051`）。旧 header 的尾索引以 `tails.length / 39` 浮点写出，属于旧导出器展示 bug，新转换器输出正确整数尾索引。发现并避免的旧问题写入 `spec/tests/converter.test.cjs`、`spec/tests/pool-budget.test.cjs` 回归。

#26 还修复了 `build-pack.cjs` 的一个既有缺陷：`frameStart`/`tailIndex` 错把 Buffer 数组长度当字节长度，导致旧包内片段帧区间与尾索引整体错误（validator 未检查内容关联故未暴露）；修复后全部包重新生成。`TAILS` 节现按 156 B 内容寻址去重，`spec/tests/pool-budget.test.cjs` 验证 15 皮肤逻辑尾引用合计 3,051、唯一曲线 1,685、每皮肤片段数、体积预算门禁与 `--check` 冷跑。

## #34 数据精度与退役说明（2026-12-30）

- `SPECS` 节新增 `skinSpecs[<skinKey>] = { animalName, coatName, animal, coat }`，按皮肤 key 精确保存规格与渲染缩放；`animals`/`coats` 兼容映射改为先见优先，修复 local `golden` 与 upstream `retriever`（`golden`）同名覆盖导致 retriever 规格串用的问题。
- `extractSkinSpecs` 对 upstream rig 皮肤使用 `upstreamAnim.CatRig`，retriever 恢复为 skull `[26.4,21.6,21.2]`、word `WOOF`、kind `dog`、earMelt 3、head 0.93、scale 1.04；转换器同时把该精确规格中的 `scale` 写回皮肤记录。
- 旧 `export_animals.cjs` / `export_rest_clips.cjs` / `golden_regress.cjs` / `known_hooks.json` / `port-manifest.json` 与生成头 `animals_gen.h` / `rest_clips_gen.h`、`rig_test.cpp` / `build_test.cmd` 已全部删除；生成物只保留 `.ccpack` 与 JSON 清单/覆盖报告。
- 生产包 `animals.ccpack` 与批 4 包已按修复后的转换器重生成；`--check` 为唯一漂移门禁。
