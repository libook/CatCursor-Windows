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

# 独立 L0 校验
node spec/tools/validate-pack.cjs spec/generated/black-orange.ccpack --manifest spec/generated/black-orange.manifest.json
```

退出码：

| 退出码 | 含义 |
|---:|---|
| `0` | 转换成功；或 `--check` 确认产物与冷重算一致 |
| `1` | 转换失败（不支持的皮肤/钩子 fail-closed、校验失败）；或 `--check` 发现缺失/包或清单漂移 |
| `2` | 命令行用法错误或文件 I/O 错误 |

`--skins` 支持逗号分隔；`all` 会展开到 `src/rig/skins.json` 的全部 15 款皮肤。当前 15 款皮肤的钩子元数据/程序/能力引用/片段均已可生成并打包为 `spec/generated/all-skins.*`（validator 通过）；`black`/`orange` 含各自的 13 条 rest 片段，其余 13 款皮肤的专属 breed rest 片段（silver/devon/longhair）将于 #26 全量池补齐。未注册皮肤、未登记钩子家族/种类或未被家族声明的上游钩子均 fail-closed 报错并给出 `animal/skin/family/hook/owner/upstreamHash/code` 诊断。

## 输入与输出

输入（相对仓库根）：

- 上游运行时代码与数据：`Resources/upstream/{cat.js,calico.js,golden.js,cat_models.cjs,silver_rest.cjs,breed_rest.cjs}`、`tools/rig/skins.cjs`
- 项目契约/注册表：`src/rig/skins.json`、`src/animation_contract.h`、`src/rig/pose_clips.h`

输出（`--out` 目录，默认 `spec/generated/`）：

- `<name>.ccpack`：规范 v1 二进制包（13 个节，含可选 `SPECS` 节）
- `<name>.manifest.json`：canonical JSON 清单（皮肤/片段/钩子内容哈希、`coat`/`hookFamily`/能力集合、契约引用、上游 commit 与源文件 SHA-256、包 SHA-256/大小/节数）
- `<name>.hook-coverage.json`：钩子覆盖报告（`families` 列出全部 12 个家族/45 个 lowering 函数的入口、helper 列表、lowering 模式 `core`/`core+capability`/`capability:<id>`、能力、哈希、步数、应用皮肤与说明；`capabilities` 列出本包实际使用的能力；`skins` 列出每皮肤钩子程序哈希/源码哈希/上游哈希/步数/指令数）

当前切片产物内容：

- 68 条片段契约（`CONTRACTS` 全量输出，保持 `src/animation_contract.h` 顺序）
- 共享帧池 5,225 帧（仅对**整 clip 内容签名完全相同**的片段做帧区间复用；内容签名含契约、帧姿态/尾曲线与时长/循环等元数据）
- 尾曲线池 604 条（black 302 + orange 302）：共享 rest 的 10 条 + 每皮肤独有 rest 的 13 条全部按上游配方提取；被复用的相同片段仍保留各自尾曲线条目以对齐上游全量池语义
- 每皮肤 39 个片段（16 个 classic + 10 个 shared rest + 13 个皮肤独有 rest），片段 id 命名空间化为 `<skin>.<contractId>`（例如 `black.clip.idle`、`orange.nk.circle`）
- `black`/`orange` 无钩子/能力引用；其余 13 款皮肤覆盖 11 个钩子家族共 45 个唯一 `CCIR` v1 程序（`all-skins.ccpack` 1,787,832 B，15 皮肤、416 片段、5,225 帧、604 尾、45 钩子程序、7 项能力）；`golden`/`rabbit` 仍是轻量样板包（7 个程序）
- 非 `paint` 钩子全部为核心原语程序（`silver.tailPaint` 按注册表使用 `cc.raster.tail-material.v1`）；`dog`/`pug`/`dachshund` 的矢量 `paint` 因上游 helper 栈（旋转路径批次）无法原语化，按规范映射到已登记能力 `cc.vector.canine-paint.v1`，转换器只产出 `cap()` 调用而不嵌入原始 JS；`calico`/`panda`/`maodie`/`retriever` 的 `paint` 同样映射到已登记的栅格能力；`silver`/`devon`/`longhair` 的 `paint` 为 `core+capability`（核心绘制 + `leg-shade`/`ear-lining` 调用）
- 45 个家族降低程序已全部可编译（12 个家族，11 个含钩子），`buildPackModel` 按选中皮肤收集唯一 `HOOK_PROGRAMS`、`HOOK_CODE`、`CAPABILITY_REFS` 与 `CAPABILITIES`，并把 `CALL_CAP` 索引重映射到包内能力顺序
- `SPECS` 可选节（`0x0040`）：`{ animals, coats }` 的 canonical UTF-8 JSON，承载动物尺寸/头部参数与毛色调色板，供后续引擎绘制使用

## 增量缓存

- 缓存默认位于 `spec/.cache/converter/`（已 gitignore），缓存键 schema 版本 `2`（钩子数据入条目）。
- 键由内容哈希依赖图计算：共享项依赖缓存 schema、采样配方、钩子工具链文件哈希与 `cat.js` / `tools/rig/skins.cjs` / `src/animation_contract.h` / `src/rig/pose_clips.h`；每皮肤项再叠加注册表静态字段（`key/rig/animal/coat`）与工具链哈希。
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
| 旧导出器 `node tools/rig/export_animals.cjs --check` | ~1.04 s |
| 旧导出器 `node tools/rig/export_rest_clips.cjs --check` | ~2.43 s |
| 转换器冷跑 `--no-cache`（black+orange） | ~2.09 s |
| 转换器冷跑 `--no-cache --skins golden,rabbit`（含 7 个钩子程序编译） | ~1.0–1.4 s |
| 转换器冷跑 `--no-cache --skins all`（15 皮肤/45 钩子程序） | ~1.6–2.0 s |
| 转换器首次填充缓存 | ~2.34 s |
| 转换器增量全命中 | ~1.01 s |
| 转换器 `--check`（冷重算，不读写缓存） | ~1.79 s |

增量全命中与冷转换都明显低于 3 s 软目标（软目标不作为 CI 硬门禁；CI 以 `--check` 与字节确定性为准）。旧导出器仅作参考基线：两者合计 ~3.5 s，且 `export_rest_clips.cjs --check` 在 Windows 上有 CRLF 误报问题，新转换器已通过换行归一化避免。

## 与旧导出器的上游数据一致性验证

转换器的 classic 与 shared/black/orange rest 配方已与 `src/rig/rest_clips_gen.h` / 旧导出器逐 clip 比对通过：shared 10 条、black 13 条（302 尾覆盖）、orange 13 条（302 尾覆盖）全部在 `1e-5` 数值容差内一致（旧 header 的尾索引以 `tails.length / 39` 浮点写出，属于旧导出器展示 bug，新转换器输出正确整数尾索引）。发现并避免的旧问题写入 `spec/tests/converter.test.cjs` 回归。
