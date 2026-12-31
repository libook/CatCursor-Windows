# CatCursor 跨栈动物资产规范包

这里是 CatCursor 跨技术栈动物资产格式与引擎规范的独立交付目录。

## 目录

- `SPEC.md` — 规范正文 v1.0（容器、数据模型、版本与错误语义、验收分层、交付物与交接）
- `DELIVERABLES.md` — 规范 v1.0 必需交付物逐项清单、审计要点与发布校验命令
- `handoff/` — Rust M2（沿用现有 Direct2D 软件光栅 + Win32/Direct2D 边界；`tiny-skia` 仅缓存 PNG 编解码）与 Mac/JS M3 交接说明、适配器接入与官方 conformance 报告要求
- `HOOK_IR.md` — 钩子原语字节码（`CCIR` v1）完整规范：57 个核心 op、20 个 `DRAW` 子操作、字段表、坐标/取整/渐变语义与受限 JS 编译器契约
- `ADAPTER_PROTOCOL.md` — 跨栈进程级适配器协议 v1（`capabilities`/`eval`/`render`/`bench`、能力降级、L1/L2 比较与报告约定）
- `CONVERTER.md` — 参考转换器用法、退出码、缓存/漂移检查、当前产物与耗时基线
- `TERMS.md` — 格式层术语；行为与外观术语沿用仓库根 `GLOSSARY.md`
- `NOTICE.md`、`LICENSE` — MIT 许可与上游署名；发行包使用根 `NOTICE.md`
- `schemas/pack.schema.json` — `.ccpack` 二进制布局的机器可读描述
- `schemas/manifest.schema.json` — 资产清单 JSON Schema
- `schemas/adapter.schema.json` — 适配器协议请求/响应 Schema
- `schemas/suite.schema.json` — conformance 测试集 Schema
- `schemas/report.schema.json` — 统一 conformance/基准/体积报告 Schema
- `schemas/bench.schema.json` — 基准结果（`bench` 命令 `result`）Schema
- `schemas/size.schema.json` — 体积预算测量报告 Schema
- `tools/lib/catpack.cjs` — 无依赖的容器读写/哈希/CRC 工具库
- `tools/lib/hook-ir.cjs` — `CCIR` v1 字节码编码/解码/静态校验/反汇编
- `tools/lib/hook-compiler.cjs` — 受限 JS → `CCIR` 编译器（类型检查、helper 内联、有界循环展开、fail-closed 诊断）
- `tools/lib/hook-lowerings.cjs` — 11 个钩子家族的 canonical 受限 JS lowering 源码
- `tools/lib/capabilities.cjs` — v1 能力注册表（6 个 `cc.raster.*` + `cc.vector.canine-paint`）
- `tools/convert-assets.cjs` — 参考资产转换器 CLI（JS 上游 → `.ccpack` + 清单 + 钩子覆盖报告，增量缓存与 `--check`）
- `tools/validate-pack.cjs` — 独立 L0 validator CLI
- `tools/conformance-runner.cjs` — L0/L1/L2 conformance runner（支持 `pr`/`release`/`all` 模式、能力降级判定、JSON+Markdown 报告）
- `tools/measure-size.cjs` — 资产包/发布 zip/引擎与能力二进制及源码行数的体积预算测量 CLI
- `tools/audit-v1.cjs` — 规范 v1.0 交付物/许可/NOTICE/ADR/资产哈希/validator/转换器/报告/发行 zip 内容审计 CLI
- `tools/fixture-adapter.cjs` — 仅用于协议自测的确定性夹具适配器（不是生产引擎）
- `tools/make-fixtures.cjs` — 生成确定性正负夹具与清单
- `fixtures/` — 最小合法夹具、未知节/未知能力夹具、各类非法夹具
- `reports/v1.0-audit.json` / `reports/v1.0-audit.md` — 规范 v1.0 定稿审计报告
- `tests/` — validator、适配器/conformance runner、体积报告与 finalization 自动测试

## 使用

```powershell
# 校验一个资产包（可选交叉校验 JSON 清单）
node spec/tools/validate-pack.cjs spec/fixtures/valid/minimal.ccpack
node spec/tools/validate-pack.cjs spec/fixtures/valid/minimal.ccpack --manifest spec/fixtures/valid/minimal.manifest.json

# 重新生成夹具（输出字节确定性）
node spec/tools/make-fixtures.cjs

# 用夹具适配器跑协议/runner 自测（需提供 suite，见 tests/conformance.test.cjs 中的合成 suite）
node spec/tools/conformance-runner.cjs --adapter spec/tools/fixture-adapter.cjs --suite <suite.json> --pack spec/fixtures/valid/minimal.ccpack --mode all --out report.json --markdown report.md

# 测量资产包体积
node spec/tools/measure-size.cjs --pack spec/fixtures/valid/minimal.ccpack --out size.json

# 转换资产（默认 black+orange；golden/rabbit 已支持钩子样板；详见 CONVERTER.md）
node spec/tools/convert-assets.cjs
node spec/tools/convert-assets.cjs --check
node spec/tools/convert-assets.cjs --skins golden,rabbit --out spec/generated --name golden-rabbit
node spec/tools/convert-assets.cjs --skins all --out spec/generated --name all-skins
node spec/tools/convert-assets.cjs --skins black,orange,golden,rabbit --classic-variants rabbit --out spec/generated --name batch1
node spec/tools/convert-assets.cjs --skins dog,pug,dachshund,hamster --classic-variants dog,pug,dachshund,hamster --out spec/generated --name batch2
node spec/tools/make-batch2-fixtures.cjs
node spec/tools/make-embedded-packs.cjs
node spec/tools/validate-pack.cjs spec/generated/black-orange.ccpack --manifest spec/generated/black-orange.manifest.json
node spec/tools/validate-pack.cjs spec/generated/golden-rabbit.ccpack --manifest spec/generated/golden-rabbit.manifest.json
node spec/tools/validate-pack.cjs spec/generated/all-skins.ccpack --manifest spec/generated/all-skins.manifest.json
node spec/tools/make-capability-fixture.cjs

# 构建并验证 C++ 参考引擎核心适配器（不依赖 Node/JS；需要 MSVC + Windows SDK）
cmd /c tests\rig\build_ccpack.cmd
tests\rig\build\ccpack_adapter.exe capabilities
tests\rig\build\ccpack_adapter.exe packinfo --embedded
node spec/tools/conformance-runner.cjs --adapter tests/rig/build/ccpack_adapter.exe --suite spec/fixtures/conformance/all-skins.suite.json --mode pr --stages l1 --out tests/rig/build/l1-report.json

# 运行规范工具测试
node --test --test-concurrency=1 spec/tests/conformance.test.cjs spec/tests/validator.test.cjs spec/tests/converter.test.cjs spec/tests/hook-compiler.test.cjs spec/tests/hook-coverage.test.cjs spec/tests/pool-budget.test.cjs spec/tests/conformance-fixtures.test.cjs spec/tests/cpp-engine.test.cjs spec/tests/batch1.test.cjs spec/tests/capability-raster.test.cjs spec/tests/batch2.test.cjs spec/tests/batch3.test.cjs spec/tests/batch4.test.cjs spec/tests/retirement.test.cjs spec/tests/finalization.test.cjs
node spec/tools/audit-v1.cjs
node spec/tools/make-batch1-report.cjs
node spec/tools/make-batch2-report.cjs
```

C++ 核心实现位于 `src/rig/ccpack_*.h` 与 `src/rig/ccpack_adapter.cpp`：零依赖 JSON 读写、pack 头/节表/对齐/CRC32/contentDigest 校验、纯 C++ 骨架求解与各品种形态（`ccpack_morph.h`）、CCIR v1 全量原语解释器与 DrawSink 命令流。`tests/rig/build_ccpack.cmd` 用 `rc` 把合成夹具包嵌入只读 RCDATA 资源（`packinfo --embedded`），并编译 `ccpack_adapter.exe`。

退出码：`0` 通过（允许未知节/未知能力告警；runner 中缺能力降级成功记 skipped），`1` 校验/对比/预算失败，`2` 用法或 I/O 错误。

## 当前状态

已完成 M0 前七个切片：工单 #21（容器/清单 schema、独立 validator、正负夹具与测试）、工单 #22（跨栈适配器协议、conformance runner、基准/体积报告 schema 与脚本、夹具适配器自测）、工单 #23（参考转换器核心、内容哈希增量缓存、漂移检查、`SPECS` 可选节及 black/orange 资产包与测试）、工单 #24（`CCIR` v1 字节码 IR/受限 JS 编译器/能力注册表/钩子 lowering，golden 与 rabbit 首次将钩子程序写入资产包与清单，并附带 `hook-coverage.json`）、工单 #25（全部 11 个钩子家族/45 个程序覆盖 15 款皮肤，`all-skins` 资产包与含家族/函数级模式的覆盖报告）、工单 #26（可选能力注册表定稿、15 款皮肤全量 rest 帧池/尾曲线池打包：7,952 帧/493 片段/3,051 条逻辑尾引用经内容去重存 1,685 条唯一曲线/45 钩子程序/7 能力，raw 2,767,712 B、DEFLATE 509,285 B（#28 修正 SPECS 按 coat 解析动物并纳入 panda/maodie/calicoCat 后 raw 为 2,769,624 B）；转换器与 `--check` 接入 2.8 MB raw / 0.7 MB DEFLATE 体积门禁及分节构成报告；修复 `frameStart`/`tailIndex` 字节偏移缺陷）与工单 #27（`spec/fixtures/conformance/` 夹具库与生成/校验入口：96 条 L1 向量覆盖 68 契约/6 个 yaw 常见与边界样本/11 钩子家族全部 45 程序/7 能力路径及逐能力缺失降级/4 个事件槽位候选链；L2 1,641 条黄金：15 皮肤 × 108 经典样本 + 8 rest 新动作 + 6 推球步态 + 7 能力代表帧，600×600 预乘 RGBA 以 `.rgba.gz` 存储并附 `imageSha256`/阈值；仅保留合成 `event-props.ccpack`，不复制资产包）。工单 #28（C++ 参考引擎核心竖切片：独立文件与嵌入只读段读包、头/节表/对齐/版本/哈希校验、高主版本拒绝、未知节告警跳过、全量 CCIR v1 原语与 DrawSink 命令流、片段契约/事件槽候选链、能力降级跳过告警、`capabilities`/`eval` 协议适配器；96/96 L1 向量通过，含高主版本/未知节/缺能力/损坏 JSON 负例；构建运行不依赖 Node/JS）。工单 #29（C++ 渲染/宿主集成与批 1 迁移：`batch1.ccpack` 含 black/orange/golden/rabbit，转换器新增 `--classic-variants` 抽取动物/造型专属经典帧，rabbit 专属帧使 439/439 L2 样本通过、平均 MAE 0.807；宿主 `src/catpack_host.h` 通过嵌入 RCDATA 包 id 900 读取资产，`SpriteSupply` 的 decode/gaitPose 与 `pet.h` 的 `nk()`/`nkDur()` 切到包驱动，内部开关 `CATCURSOR_NEW_RIG`/`CATCURSOR_NEW_RIG_SKINS` 默认仅启用批 1 四款；适配器实现 `bench`；批 1 性能/体积报告见 `spec/reports/batch1-report.md`）。工单 #30（C++ 六个可选栅格能力）：新增 `src/rig/ccpack_caps.h` 能力注册表与绘制分发（`coat-calico`/`coat-mask`/`fur-shade` 整钩子绘制，`leg-shade`/`ear-lining` 按调用拆分，`tail-material` 尾部材质；缺失/禁用时跳过对应绘制并保留核心体色与轮廓，返回 `skippedCapabilities`/`capability_skipped` 告警）；适配器 render 依据 eval 能力标记启用/跳过；修复 upstream 皮肤（retriever）经典帧与 `animalScale` 取自动物包；新增 `--only-clips` 作用域包选项与 121,376 B 能力代表夹具 `spec/fixtures/capability/capability.ccpack`；L1 96/96，能力 L2 像素门槛与开启/关闭报告（pass/skipped/degradedPass）由 `spec/tests/capability-raster.test.cjs` 校验。后续工单将在此规范包内继续补齐 C++ 渲染/宿主集成与 v1.0 定稿。工单 #31（批 2 迁移 dog/pug/dachshund/hamster）：生成 `spec/generated/batch2.ccpack`（2,269,640 B、DEFLATE 142,224 B、7,568 帧、104 片段、26 片段/皮肤：16 动物专属经典 + 10 共享休息/推球）；新增 `spec/fixtures/batch2/` 套件（111 条 L1：104 片段契约 + canine/hamster 钩子 + 4 事件候选链 + canine-paint 能力降级；473 条 L2：432 经典 + 40 新休息/推球 + 1 能力路径），全量通过；宿主改为双包索引（RCDATA 900/901，分布层 raw deflate + 长度头，运行时 miniz 解压加载），默认开关纳入批 2 四款，批 3/4 保持旧引擎；适配器 bench 改为按包内皮肤动态选工作负载；全皮肤放置回归 15/15 通过；报告见 `spec/reports/batch2-report.md` 与 `spec/reports/batch2-conformance.json`。
 工单 #32（批 3 迁移 calico/panda/maodie/retriever）：生成 `spec/generated/batch3.ccpack`（2,739,928 B、DEFLATE 183,607 B、9,160 帧、104 片段、26 片段/皮肤：16 经典变体/共享经典 + 10 共享休息/推球；能力为 calico `coat-calico`、panda/maodie `coat-mask`、retriever `fur-shade`）；新增通用批夹具脚本 `spec/tools/make-batch-fixtures.cjs` 与 `spec/fixtures/batch3/` 套件（116 条 L1、476 条 L2：432 经典 + 40 休息/推球 + 4 能力路径），全量通过（L2 平均 MAE 0.806、最差 1.841）；能力关闭降级报告 4/4 skipped/degradedPass；修复 panda/maodie `reaction` 表情标量在适配器像素对照中的恢复以及 upstream retriever 休息/推球真值渲染；宿主扩为三包索引（RCDATA 900/901/902），默认开关纳入批 3 四款（共 12 款），批 4 三款保持旧引擎；全皮肤放置回归 15/15、本地烘焙探针 4/4 通过；报告见 `spec/reports/batch3-report.md`、`spec/reports/batch3-conformance.json`、`spec/reports/batch3-capability-degrade.json`。
 工单 #33（批 4 迁移 silver/devon/longhair 与 15 款单包收敛）：批 4 资产包 `spec/generated/batch4.ccpack` 为 2,412,944 B raw / 424,387 B DEFLATE（7,289 帧、155 片段、2,447 条尾曲线引用/1,395 条唯一曲线、16 钩子、3 能力）；含新休息周期（silver 54/devon 48/longhair 53 片段）、推球四档步态与 devon 高板 geometry/像素（783 帧 `board>0`、745 帧 `height>0`，最大抬升 114.32）。转换器新增可选 ToC 节标志 `0x000F`（planar + delta32 + byteplane + raw DEFLATE，仅用于超过 2.8 MB raw 预算的帧/尾池节；旧无标志包保持原字节），全量 15 款合并包 `spec/generated/animals.ccpack` 由稠密 5,820,200 B 收敛到 553,472 B raw / 413,598 B DEFLATE（≤2.8 MB/≤0.7 MB；18,258 帧、493 片段、1,685 条唯一尾曲线、45 钩子、7 能力），宿主改为单一 RCDATA 900（`embedded/animals.ccpack.deflate`）并默认启用全部 15 款。C++ 核心支持压缩池节解码，适配器补齐高板渲染（board+height 抬升）与长毛猫尾半径曲线（修复 `longhair` classic 地面碰撞），批 4 夹具 `spec/fixtures/batch4/` 覆盖 188 条 L1（155 契约 + 19 高板 geometry + 3 钩子 + 4 事件 + 7 能力）与 456 张 L2（324 经典 + 107 新休息/推球 + 18 高板额外采样 + 7 能力），645/645 通过（L2 平均 MAE 0.918、最差 1.358），能力关闭 7/7 skipped/degradedPass；全量 15 款放置 15/15、隔离本地烘焙探针 7/7、嵌入单包探针 15 款可用；构建改用 `/O1 /GL /Gy` + `/LTCG /OPT:REF /OPT:ICF`，appcheck exe DEFLATE 3,721,953 B、测量 zip 3,756,465 B（≤3.8 MB 硬上限，3.5 MB 目标待 #34 退役旧路径继续收敛）；报告见 `spec/reports/batch4-report.md`、`spec/reports/batch4-conformance.json`、`spec/reports/batch4-capability-degrade.json`，复现命令 `node spec/tools/make-batch4-report.cjs`。

工单 #34（15 款唯一默认路径、退役旧资产路径与硬化门禁）：`src/catpack_host.h` 删除 `CATCURSOR_NEW_RIG`/`CATCURSOR_NEW_RIG_SKINS`/`enabledForSkin` 迁移开关与多包索引，`kMaxPacks=1` 仅加载内嵌 `animals.ccpack.deflate`（RCDATA 900），保留 `CATCURSOR_CATPACK_PATH` 与 `CATCURSOR_DISABLE_CAPABILITIES` 开发/测试覆盖；`src/rig/rig_animals.h` 从包内 `SKINS`/`SPECS.skinSpecs` 动态构建 15 款皮肤规格，`graphics.h`/`clips.h`/`pet.h` 仅保留包驱动默认路径。退役并删除 `src/rig/animals_gen.h`、`rest_clips_gen.h`、`port-manifest.json`、`tools/rig/export_animals.cjs`、`export_rest_clips.cjs`、`known_hooks.json`、`golden_regress.cjs`、`tests/rig/rig_test.cpp`、`build_test.cmd`；生成物只保留 `.ccpack` + JSON 清单/覆盖报告。转换器修复 `SPECS` 同名覆盖缺陷（新增按皮肤 key 精确的 `skinSpecs`，兼容映射先见优先）与 upstream retriever 规格/缩放（用 upstreamAnim rig，scale 1.04）；重生成 `animals.ccpack`（568,496 B raw / 413,433 B DEFLATE9、18,258 帧、493 片段、1,685 条唯一尾曲线、45 钩子、7 能力）与 `batch4.ccpack`（2,416,008 B raw / 419,304 B DEFLATE9），内嵌包装 413,437 B。修正 `make-conformance-fixtures.cjs` 的 rest 真值渲染以包含 board/lift 几何（仅 `rest.devon.nk.doze.f10` 黄金更新），全量 L2 1,641/1,641 通过（平均 MAE 0.840、PSNR 37.64 dB、最差 MAE 2.040），冻结夹具 L0/L1 96/96 通过，批 4 645/645 与降级 7/7 保持通过。新增 `check-size-gate.cjs`、`bench-gate.cjs`（3 轮中位数 vs 手写基线）、`verify-compat-gates.cjs`（包哈希/版本锁定、高主版本拒绝、未知能力跳过、旧包成对回滚）、`write-build-manifest.cjs`、`make-hardening-report.cjs` 与 `retirement.test.cjs`；appcheck exe raw 4,254,208 B / DEFLATE9 3,190,456 B、发行 zip 3,216,210 B，同时满足 ≤3.8 MB 硬上限与 ≤3.5 MB 目标。CI `spec-gates.yml` 在 PR 跑 `--check`/L0/L1/体积/单测/构建，nightly 与 `release.yml` 接入 L2 全量 + 兼容回滚 + 3 轮基准 + 体积；最终验证据 `spec/reports/hardening-report.md/.json`（Node 单测 80/80、放置 15/15、宿主单包探针 15/15、隔离烘焙探针 7/7）。

工单 #35（规范 v1.0 定稿、交付物审计与 Rust/Mac 交接包）：`spec/SPEC.md` 定稿为 v1.0 规范正文（容器/ToC flags `0/1/15`、`SPECS.skinSpecs`、数据模型、契约枚举、CCIR v1 与坐标语义、7 能力矩阵、验收阈值、版本与错误语义、交付物与跨栈交接）；新增 `docs/adr/0008-animal-asset-spec-v1.md` 记录 v1.0 对 ADR 0001–0007 的实现替代关系；`validate-pack.cjs` 与 `pack.schema.json` 对齐压缩 flags 仅允许 FRAMES/TAILS 且取值 `0x0001`/`0x000F`。新增根 `NOTICE.md`（MIT/上游 fork 署名/miniz/派生真值/发行包资产边界），`tools/build.ps1` 发行 zip 纳入 `NOTICE.md`；重打 appcheck zip 为 3,217,280 B（sha256 `481bae1148239eb7e1d5be792f9f5a635e922db03ebe0bad57d0ea8c04ac9a3e`，仅含 `CatCursor.exe`、`LICENSE`、`NOTICE.md`、`README.md`、`README.en.md`，无独立 `.ccpack`/黄金帧），同步 `size-gate.json`、`build-manifest-appcheck.json`、`hardening-report.*`。新增 `spec/DELIVERABLES.md`、`spec/handoff/{README,rust-m2,mac-js-m3}.md`、`spec/tools/audit-v1.cjs`、`spec/tests/finalization.test.cjs` 与 `spec/reports/v1.0-audit.{json,md}`（11/11 项通过：交付物/夹具/schema/规范一致性/许可署名/资产锁定/validator/转换器冷检查/报告一致性/发行包内容/交接包）；CI `spec-gates.yml` 加入 finalization 测试与审计步骤，nightly 触发 `spec-v*` 标签；发布 annotated tag `spec-v1.0`，注解记录 `format=1.0`、`converter=0.2.0`、`hookCompiler=0.2.0`、参考包 sha256 `ee308dd4…` 与清单 sha256 `a7ed028a…`。Node 全量 86/86 通过（标签存在时校验注解），`audit-v1.cjs --check-tag` 可复验标签。
