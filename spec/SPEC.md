# CatCursor 跨技术栈动物资产格式与引擎规范

- 规范版本：`1.0`（正式发布；Git 标签 `spec-v1.0`）
- 兼容资产格式版本：`1.0`（文件头 `formatMajor=1`、`formatMinor=0`；适配器协议 `protocolVersion=1`）
- 发布日期：2026-12-30
- 状态：正式定稿（替代此前草案状态；实现与规范已对齐）
- 参考转换器：`cc-animal-converter 0.2.0`；钩子编译器：`0.2.0`
- 参考资产包锁定：`spec/generated/animals.ccpack`，568,496 B，SHA-256 `ee308dd4f1e6eba407d1772a8059b5c6f21d306ec557a9655b1f90bc3854894f`；清单 `animals.manifest.json`，SHA-256 `a7ed028af34ba1af144cd7e534b052933ee01b6b09b3bf974f8c9af37dd3d14c`
- 术语：见 [`TERMS.md`](TERMS.md) 与仓库根 [`GLOSSARY.md`](../GLOSSARY.md)
- 许可证与署名：见 [`spec/LICENSE`](LICENSE)、[`spec/NOTICE.md`](NOTICE.md)、根 [`LICENSE`](../LICENSE) 与根 [`NOTICE.md`](../NOTICE.md)
- 交付物审计与跨栈交接：[`DELIVERABLES.md`](DELIVERABLES.md)、[`handoff/README.md`](handoff/README.md)

## 1. 范围与原则

本规范定义一份可跨 JS、C++、Rust 等引擎共享的动物资产格式与参考工具契约。目标是：

- 核心数值、采样帧、尾曲线、片段契约、能力集合、索引与钩子程序是数据；
- 物种钩子优先编译为受限的核心原语程序（CCIR v1），无法原语化的效果登记为具名可选能力；
- 引擎只读取二进制资产包，运行时不需要 Node/JS 引擎；
- 未知节、未知能力、未知事件槽位跳过并告警，不拒绝加载；高于引擎支持的主版本明确报错拒绝；
- 新增动物、片段或能力不能修改既有旧片段的数据或实现语义；
- 任何技术栈实现本规范后，同一资产包可在不同栈之间共享，并通过统一的 L0/L1/L2 与基准门禁验收。

规范本身不包含任何具体渲染库或平台 API。Windows C++ 实现是首个参考实现；Rust M2（现有 Direct2D 软件光栅 + Win32/Direct2D 呈现边界；`tiny-skia` 仅缓存 PNG 编解码）与 Mac/JS M3 为外部栈交接目标，接入说明见 `handoff/`，本仓库不实现外部栈。

## 2. 术语

规范使用仓库根 `GLOSSARY.md` 的术语：皮肤 (Skin)、休息周期 (Rest Cycle)、高板 (Board)、推球步态 (Push Gait)、紧密跟随 (Tight Follow)、皮肤能力 (Skin Capability)、逻辑锚点 (Logical Anchor)、显示锚点 (Display Anchor)、稳定碰撞包络 (Stable Gait Envelope)、片段契约 (Clip Contract)、步态姿态混合 (Gait Pose Mixing)、本地烘焙 (Local Bake)。格式层术语见 [`TERMS.md`](TERMS.md)：资产包、节、节表、核心原语程序、可选能力、能力集合、事件槽位、候选链、资产清单、内容哈希、缺能力降级、L0/L1/L2 验收、适配器协议。

术语一致性要求：文中「资产包」指 `.ccpack` 文件；「皮肤能力」在行为层沿用 `GLOSSARY.md` 的定义，在格式层由皮肤显式声明的能力集合（`CAPABILITY_REFS`）表达；二者不得混用。

## 3. 版本规则与资产锁定

- 资产格式版本（`formatVersion`）使用 `major.minor`，v1.0 为 `1.0`（文件头 `formatMajor=1`、`formatMinor=0`；当前定义和参考产物 minor 为 0；同一 major 的更高 minor 不因版本号本身拒绝，按下方兼容规则读取）。
- 同一 major 内只允许兼容性新增：新增可选节类型、可选能力、新片段/槽位 id、新可选字段；不得改变既有记录布局或语义。
- 新增核心原语、改变既有语义、改变池压缩标志或删除/改名既有字段必须升 major。
- 引擎声明支持的 major 范围与能力集合（`capabilities` 命令的 `formatVersion.supportedMajors`）。遇到未知节类型、未知能力 id、未知事件槽位/角色时跳过并告警；遇到高于自身支持的 major 时明确报错拒绝加载。
- 能力 id 自带版本后缀，例如 `cc.raster.coat-calico.v1`；破坏性变化发 `.v2`，旧 id 保留到对应 major 结束。
- 规范版本与资产格式版本分别管理：规范 v1.0 对应兼容格式 `1.0`。
- 资产包哈希锁定方式：
  1. `.ccpack` 文件头 `contentDigest` 锁定文件内容；
  2. 配套清单的 `pack.sha256` 与 `pack.sizeBytes` 锁定完整包字节；
  3. `--check` 冷重算并逐字节比较包与清单，忽略纯换行差异；
  4. 构建清单（`build-manifest.json`）记录引擎 `apiMajor`、包 SHA-256、清单 SHA-256、内嵌包装 SHA-256，以及可选 exe/zip SHA-256 与大小；
  5. 兼容门禁验证高主版本拒绝、未知能力跳过与成对回滚（新引擎读旧包、旧参考结果作为回归基线；回滚必须同时锁定引擎与资产版本，不允许单独替换其中之一）。
- 规范标签：发布 `spec-v1.0` 时必须记录规范版本、兼容格式版本 `1.0`、转换器/钩子编译器版本与参考包/清单哈希（见本文件头部与 `spec/reports/v1.0-audit.json`）。

## 4. 二进制容器（`.ccpack`）

### 4.1 字节序与对齐

- 所有多字节整数与浮点数为小端（little-endian）。
- 节表起始与每个节起始按 8 字节对齐；文件总长由写入器补齐到 8 字节边界（参考产物均满足）。写入器在节间填充 0；L0 validator 强制节表/节对齐、边界与不重叠，不强制未使用间隙字节内容。
- 主文件头固定 64 字节；类型化节表（ToC）每项固定 32 字节；ToC 按节类型严格升序排列。

### 4.2 文件头（64 字节）

| 偏移 | 宽度 | 类型 | 字段 | 说明 |
|---:|---:|---|---|---|
| 0 | 8 | `u8[8]` | `magic` | ASCII `CCPACK\0\0` |
| 8 | 2 | `u16` | `formatMajor` | v1 为 1；高于读取方支持范围必须拒绝 |
| 10 | 2 | `u16` | `formatMinor` | v1.0 为 0；更高 minor 按兼容规则读取 |
| 12 | 4 | `u32` | `flags` | v1.0 必须为 0 |
| 16 | 4 | `u32` | `sectionCount` | 节表项数 |
| 20 | 4 | `u32` | `tocOffset` | 节表文件偏移，8 字节对齐 |
| 24 | 8 | `u64` | `fileSize` | 文件总字节数，必须等于实际长度 |
| 32 | 32 | `u8[32]` | `contentDigest` | SHA-256（文件头前 32 字节 + 文件偏移 64 起至 EOF） |

### 4.3 节表（ToC）项（32 字节）

| 偏移 | 宽度 | 字段 | 说明 |
|---:|---:|---|---|
| 0 | 4 | `type` | 稳定节类型 id，严格升序 |
| 4 | 2 | `version` | 已知节布局版本，v1 为 1；未知版本按不兼容处理 |
| 6 | 2 | `flags` | 节存储标志：`0x0000` 未压缩；FRAMES/TAILS 支持 `0x0001`（仅 raw DEFLATE）与 `0x000F`（无损池变换 + raw DEFLATE）；其它节或其它组合在 v1.0 拒绝 |
| 8 | 4 | `offset` | 节数据绝对偏移，8 字节对齐，不得与头/节表或其他节重叠 |
| 12 | 4 | `byteLength` | 存储字节长度（压缩时为压缩后长度） |
| 16 | 4 | `itemCount` | 记录数或原始字节数；压缩固定记录节中 `itemCount * elementStride` 为解压后长度 |
| 20 | 4 | `elementStride` | 固定逻辑记录步长；可变节或原始字节节为 0 |
| 24 | 4 | `crc32` | **存储字节**的 IEEE CRC-32（压缩节为压缩字节的 CRC） |
| 28 | 4 | `reserved` | 必须为 0 |

节标志语义：

- `0x0000`：按 `elementStride` 直接存储逻辑记录。
- `0x0001` (`DEFLATE`)：仅 FRAMES/TAILS；节数据为逻辑记录字节的 RFC 1951 raw DEFLATE（无 zlib/gzip 头）。
- `0x000F` (`DEFLATE | PLANAR | DELTA32 | BYTEPLANE`)：仅 FRAMES/TAILS；先对逻辑记录做无损池变换，再做 RFC 1951 raw DEFLATE（参考转换器 level 9）。解码顺序为 inflate → 逆向池变换：
  1. 将每条记录视为 `stride/4` 个 `u32` 字段；按字段 `c=0..fields-1` 遍历所有记录，对第 `c` 字段做模 `2^32` 前缀差分 `d[i]=(v[i]-v[i-1]) mod 2^32`（`v[-1]=0`）；
  2. 对每个字段，将每个差分字的 4 个字节拆分到 4 个字节平面，按 `[field][byte-plane][record]` 顺序写出（小端字节序）；
  3. 解码反向累加恢复字段值并写回记录。
  该变换是无损、逐字节确定的；不接受有损量化或曲线拟合。
- 压缩固定记录节解压后原始长度限制为 64 MiB；未知或不支持的节 flags 直接校验失败。

### 4.4 必需节类型

| 类型 | 名称 | `elementStride` | 说明 |
|---:|---|---:|---|
| `0x0001` | `STRINGS` | 0（可变） | UTF-8 字符串表，每项 `u16 len + bytes`；偏移 0 必须为空字符串；引用方使用该项起始字节偏移 |
| `0x0010` | `FRAMES` | 296 | 共享帧池：73 个 `f32`（70 个姿态通道 + `board/height/fold`）+ 1 个 `i32` 尾曲线索引（`-1` 表示无） |
| `0x0011` | `TAILS` | 156 | 共享尾曲线池：39 个 `f32`（13 点 × xyz） |
| `0x0020` | `SKINS` | 64 | 每皮肤描述：8 个字符串偏移、`animalScale`(f64)、片段/能力切片、flags/reserved=0 |
| `0x0021` | `CLIPS` | 32 | 片段：id、契约下标、帧起点/帧数、时长(f64)、loop(u8)、flags=0 |
| `0x0022` | `CONTRACTS` | 32 | 片段契约：id、角色、放置类别、步态族、过渡策略、版本(u16)、flags=0 |
| `0x0023` | `CAPABILITY_REFS` | 4 | `u32` 字符串偏移数组；皮肤按 `capabilityStart/capabilityCount` 切片 |
| `0x0024` | `CAPABILITIES` | 16 | 能力注册表条目：id 字符串偏移、version(u16)、flags(u16)、reserved(u32) |
| `0x0030` | `HOOK_PROGRAMS` | 24 | 钩子程序描述符：名称、钩子种类、代码偏移/长度、步数上限 |
| `0x0031` | `HOOK_CODE` | 0（可变） | 核心原语程序字节码；`itemCount == byteLength` |
| `0x0050` | `EVENT_SLOTS` | 24 | 事件语义槽位及其候选链范围 |
| `0x0051` | `EVENT_CANDIDATES` | 16 | 事件候选：片段字符串偏移、角色字符串偏移、优先级(u32)、flags=0 |

各固定记录的精确字段偏移由 [`schemas/pack.schema.json`](schemas/pack.schema.json) 机器可读描述，并由独立 validator 强制校验。参考实现中 `EVENT_SLOTS`/`EVENT_CANDIDATES` 允许为空（当前 15 款生产包为 0 个槽位，事件槽位机制由 `event-props` 合成夹具覆盖）；读取方在任何皮肤缺少对应槽位/候选或能力时都必须自然略过并保持其它动作可用。

### 4.5 可选节与未知节

- 已知可选节 `0x0040`（`SPECS`）：canonical UTF-8 JSON 对象，`elementStride=0`、`itemCount==byteLength`。v1.0 结构包含：
  - `animals`：`{ <animalName>: <动物规格对象> }`（骨骼/身体尺寸、头身比等）；
  - `coats`：`{ <coatName>: <毛色调色板/风格对象> }`；
  - `skinSpecs`：`{ <skinKey>: { animalName, coatName, animal, coat } }`，按皮肤 key 精确保存解析后的规格与渲染缩放，避免同名动物/毛色（例如 local `golden` 与 upstream `retriever` 的 `golden`）互相覆盖。读取方应优先使用 `skinSpecs[skinKey]`，缺失时再按 `animals[skin.animal]`/`coats[skin.coat]` 回退。
  - validator 校验 UTF-8、JSON object 与 `skinSpecs`（存在时）结构；不了解该节的读取方按未知节跳过并告警即可。
- 未知节类型必须被 v1 读取方跳过并告警；不得因其存在而拒绝加载或失败校验。
- 未知能力 id 必须匹配语法 `<namespace>.<name>.v<N>`；引擎执行到未实现能力调用时跳过并告警，不阻止加载。
- 节内允许 4.3 定义的 FRAMES/TAILS 无损压缩；整个资产包分发层（zip/内嵌包装）可在外层再 deflate。池压缩与分发层压缩不改变逻辑记录语义。

### 4.6 数据不变量（validator L0）

- 必需节齐全；节 metadata（版本/步长/flags/crc/对齐/边界/不重叠）一致；文件头/flags/摘要/文件长度正确。
- 字符串偏移只能指向字符串表项起始；字符串表首项为空字符串；UTF-8 合法。
- 所有帧/尾曲线浮点值有限；帧尾曲线索引在 `-1` 或 `[0, TAILS.itemCount)`。
- 皮肤 id、片段 id、契约 id、能力 id 分别唯一；所有范围引用（skin→clip、skin→capability、clip→contract/frames、event→candidate/clip、hook→code）均在界内。
- 契约的角色必须属于 `idle/locomotion/push/rest/sleep/wake/recovery/gesture/action/prop`；放置类别属于 `stable_envelope/exact_silhouette/interactive/ground/board/anchor/screen`；步态族属于 `none/follow_gait/walk/run/push/rest`；过渡策略属于 `cut/blend/hold/return`；契约版本 ≥1，保留字段为 0。
- 能力 id 必须匹配 `^[a-z][a-z0-9]*(\.[a-z0-9-]+)+\.v([0-9]+)$` 且与版本字段一致；能力 flags/records reserved 为 0；未知能力仅告警不失败。
- 钩子步数上限在 `[1, 100000]`；钩子程序代码切片在界内；程序字节码须通过 CCIR v1 静态校验。
- 事件候选引用的片段必须存在；事件槽位/候选 flags 与保留字段为 0。

## 5. 数据模型

- **皮肤 (Skin)**：稳定 key、标题、rig、动物名、coat/owner、类别/钩子家族、缩放、片段切片与能力引用切片。能力集合是类别默认加个体增删后的显式列表，以 `CAPABILITY_REFS` 写入资产。
- **片段契约 (Clip Contract)**：每个片段必须声明角色、放置方式、步态族与过渡策略，缺失或不合法视为 L0 错误；片段修改必须改变内容哈希/版本。时序状态机留在宿主（如休息周期、推球步态、紧密跟随），不写进资产格式。
- **片段 (Clip)**：由 `CLIPS` 引用契约与连续帧范围；`duration` 为秒，`loop` 为 0/1。帧池共享并按内容去重；尾曲线池按内容去重，帧通过 `tailIndex` 引用。
- **事件槽位 (Event Slot)**：事件按语义槽位寻址，每槽位挂有序候选链（首选 → 同角色回退 → 无候选则自然略过）；缺失槽位/候选/动作时宿主不报错，继续其它事件与渲染。
- **能力 (Capability)**：具名、带版本的可选能力；可先登记后由引擎实现，转换器可产出仅引用已登记能力的资产；缺失时跳过并告警，返回 `skippedCapabilities` 与非空 `warnings`，并保持核心渲染结果有效。
- **共享池**：帧池与尾曲线池在单个包内全量共享，不按皮肤拆文件；v1.0 允许 4.3 定义的无损池压缩，不做有损量化或曲线拟合。
- **数据与实现分离**：所有动物/片段/能力/钩子选择来自包内数据；宿主与引擎不得在源码中硬编码逐皮肤帧数据或旧资产表。

## 6. 钩子原语程序与能力

钩子分为两层：

1. **受限核心原语程序 (CCIR v1)**：57 个核心 op（10 const/io、15 标量、12 比较/控制、12 向量、6 几何桥、`DRAW`、`CALL_CAP`）与 20 个 `DRAW` 子操作；固定 16 字节指令（`opcode u16 / flags u16 / operand u32 / imm f64`），头部 8 字节。静态栈类型校验、前向跳转、有界循环编译期展开（≤4096 次）、无堆分配/字符串/闭包/递归、最坏步数 ≤100,000。完整指令表、字段 wire ID 与字节码编码见 [`HOOK_IR.md`](HOOK_IR.md)。参考转换器/编译器 `0.2.0` 已将 15 款皮肤的全部 11 个钩子家族编译为 45 个程序（核心程序或已登记可选能力的 `CALL_CAP`）；未登记/无法翻译的钩子在转换期 fail-closed。
2. **具名可选能力**：v1.0 登记 7 个能力（6 个 `cc.raster.*.v1` + `cc.vector.canine-paint.v1`），矩阵见第 7 节；未声明/被禁用的能力调用跳过并告警。

引擎语义：

- 钩子求值只接收包内数据与当前请求上下文（片段帧姿态、方向、表情等），不依赖平台 API；未知钩子种类或未登记能力不得导致崩溃。
- 坐标空间：屏幕逻辑空间 `S`、骨架世界空间 `W`、头部空间 `H`、表面/采样参数空间 `D`；所有几何与字段变换约定见 `HOOK_IR.md` §6。
- 数值为 f64；绘制命令取整 `floor(x + 0.5)`；颜色 RGBA8 直通 alpha（`alpha=255` 为不透明）；填充为非零环绕，`fill` 隐式闭合开放子路径；`save/restore` 包含裁剪、alpha 与线型。
- v1 核心不包含：`drawImage`/像素缓冲/读回、钩子主上下文变换、渐变描边、虚线、阴影、文字、even-odd 填充规则。
- `CALL_CAP` 的 operand 指向包内 `CAPABILITIES` 节索引，打包时按实际引用重映射；引擎以自身声明能力集合决定执行或跳过。

## 7. 能力注册表（v1.0）

| 能力 id | 版本 | 类型/钩子 | 适用皮肤 | 缺失行为 |
|---|---:|---|---|---|
| `cc.raster.coat-calico.v1` | 1 | whole-hook (`paint`) | calico | 跳过 paint 调用，保留基础毛色填充与轮廓 |
| `cc.raster.coat-mask.v1` | 1 | whole-hook (`paint`, params `theme=panda\|maodie`) | panda, maodie | 跳过 paint 调用，保留基础毛色填充与轮廓 |
| `cc.raster.fur-shade.v1` | 1 | whole-hook (`paint`) | retriever | 跳过 paint 调用，保留基础毛色填充与轮廓 |
| `cc.raster.leg-shade.v1` | 1 | in-paint-call (`paint`) | silver, devon, longhair | 跳过调用，无腿深度阴影，其余 paint 继续 |
| `cc.raster.ear-lining.v1` | 1 | in-paint-call (`paint`) | silver, devon, longhair | 跳过调用，无耳内衬色，其余 paint 继续 |
| `cc.raster.tail-material.v1` | 1 | whole-hook (`tailPaint`) | silver | 跳过 tailPaint，尾巴保持基础毛色 |
| `cc.vector.canine-paint.v1` | 1 | whole-hook (`paint`) | dog, pug, dachshund | 跳过 paint 调用，保留基础毛色填充与轮廓 |

能力矩阵由 `spec/tools/lib/capabilities.cjs` 定义，顺序即 `CAPABILITIES` 节与 `CALL_CAP` operand 的规范顺序。新增能力需登记到该注册表、更新能力矩阵与夹具，不能修改既有能力 id 的语义；破坏性变化发布 `.v2` id。

## 8. 转换器、validator、适配器与验收协议

- **参考转换器**（`spec/tools/convert-assets.cjs` + `spec/tools/lib/*`，Node 开发/构建期唯一实现）：从上游 JS/注册表提取规格、帧、尾曲线、钩子并输出确定性 `.ccpack` + JSON 清单/覆盖报告；支持 `--skins`、`--classic-variants`、`--no-cache`、`--only-clips`、`--out`、`--name`、`--check`（冷重算并逐字节比较包与清单，忽略 CRLF/LF，失败退出 1）。未登记/无法翻译钩子 fail-closed 退出 1。CLI 与配方详见 [`CONVERTER.md`](CONVERTER.md)。
- **validator**（`spec/tools/validate-pack.cjs`）：独立 L0 校验器，检查容器结构/语义/引用/版本/flags/哈希；支持 `--manifest <manifest.json>` 交叉校验；退出码 0 通过（未知节/未知能力告警不失败）、1 校验失败、2 用法或 I/O 错误。
- **跨栈适配器协议**（[`ADAPTER_PROTOCOL.md`](ADAPTER_PROTOCOL.md)、`schemas/adapter.schema.json`）：各栈实现独立进程 CLI，通过 stdin/stdout JSON 暴露 `capabilities`、`eval`、`render`、`bench`（C++ 参考适配器另有 `packinfo` 诊断命令）；协议 `protocolVersion=1`；`CC_PROTOCOL_DISABLE_CAPABILITIES` 环境变量用于缺能力降级验收；失败响应区分 `ok:false` 与退出码 0/1/2/3。
- **conformance runner**（`spec/tools/conformance-runner.cjs`）：不导入引擎内部代码，只调用独立进程适配器与 validator。支持 `--adapter`、`--suite`、`--pack`、`--mode pr|release|all`、`--stages l0,l1,l2,bench,size`、`--disable-capabilities`、`--out`、`--markdown`、`--timeout`；退出码 0 全通过、1 失败、2 用法/I/O/协议启动错误。报告 JSON 遵循 `schemas/report.schema.json`，记录适配器身份、环境、各阶段 pass/fail/skipped、capability 计数、L1/L2 指标与错误。
- **验收分层**：
  - L0：validator + runner 的 L0 阶段；结构/语义/引用/版本/哈希/flags 全部通过。
  - L1：平台无关纯求值（`eval`）；姿态/骨架/几何浮点容差 ≤1e-4，Draw command `op` 顺序、整数、颜色精确，浮点参数容差 ≤1e-3；覆盖全部契约、yaw 边界、钩子家族、能力与事件槽位候选链。
  - L2：600×600 预乘 RGBA8 像素黄金（`render`）；黄金以 `.rgba.gz` 存储并附 `imageSha256`/大小；指标为 union（任一图 alpha>0）上的 4 通道平均绝对误差，聚合门槛 `avgMAE ≤ 1.5`、`avgPSNR ≥ 34 dB`、`worstMAE ≤ 3.0`。能力项按 pass/fail/skipped/degradedPass 记账；缺能力请求必须成功降级并返回非空警告。
- **基准与报告 schema**：
  - `bench` 响应遵循 `schemas/bench.schema.json`（engine、packBytes、workloads、summary；含 `firstFrameMs`、`singleFrameMsP50/P95`、`skinSwitchMs`、`fps`、`memoryMiB`）；
  - conformance/benchmark 报告遵循 `schemas/report.schema.json`；体积报告遵循 `schemas/size.schema.json`，suite 遵循 `schemas/suite.schema.json`，清单遵循 `schemas/manifest.schema.json`；
  - 发布/夜间性能门禁（`spec/tools/bench-gate.cjs`）要求同机、同资产、同负载连续 3 轮取中位数，延迟/内存相对手写 C++ 基线 `bench-baseline.json` 不超过 2×，fps 不低于 0.5×（当前基线/实测见 `spec/reports/performance-report.md`）。
- **体积预算**：全量 15 款资产包未压缩 ≤2.8 MB、单独 DEFLATE ≤0.7 MB；发行 zip 目标 ≤3.5 MB、硬上限 3.8 MB；`check-size-gate.cjs` 校验包/清单/内嵌包装与发行物；本地烘焙缓存不计入。参考 C++ 引擎核心源文件规模当前约 74.6 KB / 1,199 行（`ccpack_core.h` 30.5 KB / 528 行、`ccpack_eval.h` 35.1 KB / 491 行、`ccpack_caps.h` 9.0 KB / 180 行），其中约束为可维护性目标而非硬门禁。
- **错误语义**：

| 条件 | 行为 |
|---|---|
| 文件短于 64 字节、magic 错误、节表/节越界、未对齐、CRC/摘要不符、必需节缺失、重复必需节、非法记录/枚举、坏引用、文件大小不符、非法节 flags | 校验失败，非 0 退出码并输出 code/section/offset 诊断 |
| 主版本高于读取方支持范围 | 明确报错拒绝加载（`unsupported_major` / 适配器 error） |
| 未知节类型、未知能力 id、未知事件槽位/角色 | 跳过并告警，继续加载/校验 |
| 未声明/被禁用能力被调用 | 跳过该次调用并告警（`skippedCapabilities` + 非空 `warnings`），返回有效降级结果，不崩溃 |
| 同一 major 的更高 minor | 按未知节/未知能力/未知槽位规则兼容读取 |
| 转换器遇到未登记钩子/无法翻译输入 | fail-closed，非 0 退出并给诊断 |
| 适配器协议非法 JSON/缺参数 | 退出码 2，结构化错误或 stderr 诊断 |

## 9. 清单格式

资产包旁的 JSON 清单 schema 见 [`schemas/manifest.schema.json`](schemas/manifest.schema.json)。清单记录：

- `schemaVersion`、`formatVersion {major,minor}`；
- `converter {name,version}`、`hookCompiler {version}`；
- `upstream {commit, files[{path,sha256}]}`（上游真值来源与哈希）；
- `pack {file,sha256,sizeBytes,sectionCount}`（与 `.ccpack` 字节锁定）；
- `pool {frames,clips,tailRefs,uniqueTailCurves,hookPrograms,capabilities}`；
- `skins[]`：key/title/rig/animal/coat/owner/family/hookFamily/scale/内容哈希/片段与能力引用/钩子条目等。

清单是 canonical 可 diff 产物；完整 JSON 转储只作可选诊断。`--check` 同时比较包与清单；构建清单（`dist/native/build-manifest.json`，由 `tools/write-build-manifest.cjs` 生成）记录引擎 `apiMajor=1`、资产包/清单/内嵌包装哈希及 exe/zip 哈希，用于发布溯源与成对回滚锁定。

## 10. 交付物与跨栈交接

必需交付物清单逐项审计见 [`DELIVERABLES.md`](DELIVERABLES.md) 与 `spec/reports/v1.0-audit.md/.json`：

- schema：`spec/schemas/{pack,manifest,adapter,suite,bench,report,size}.schema.json`；
- 参考转换器及 CLI 文档：`spec/tools/convert-assets.cjs`、`spec/CONVERTER.md`；
- 独立 validator：`spec/tools/validate-pack.cjs`；
- 最小样例与正负夹具：`spec/fixtures/valid/*`、`spec/fixtures/invalid/*`、`spec/fixtures/capability/*`；
- L1 向量：`spec/fixtures/conformance/all-skins.suite.json`（96 条）及各批次套件；
- 精选黄金帧：`spec/fixtures/conformance/` 与 `spec/fixtures/batch4/` 的 `.rgba.gz`（600×600 预乘 RGBA8，附带 sha256/分类）；
- 能力矩阵：第 7 节与 `spec/tools/lib/capabilities.cjs`；
- conformance runner 与适配器协议：`spec/tools/conformance-runner.cjs`、`spec/ADAPTER_PROTOCOL.md`；
- 基准脚本及报告 schema：`spec/tools/bench-gate.cjs`、`spec/tools/bench-baseline.json`、`spec/tools/measure-size.cjs`、`schemas/{bench,report,size}.schema.json`；
- 发行包边界：`tools/build.ps1`/release workflow 只打包 `CatCursor.exe`、`LICENSE`、`NOTICE.md`、`README.md`、`README.en.md`（及运行所需内嵌资源在 exe 内、构建清单作为构建产物）；完整 15 款包文件（`.ccpack`）与黄金帧（`.rgba.gz`）不进入发行 zip。

跨栈交接包（本仓库不实现外部栈）：

- [`handoff/README.md`](handoff/README.md)：公共接入清单、夹具运行方式与官方 conformance 报告要求；
- [`handoff/rust-m2.md`](handoff/rust-m2.md)：Rust M2（沿用现有 Direct2D 软件光栅 + Win32/Direct2D 呈现边界；`tiny-skia` 仅缓存 PNG 编解码）；
- [`handoff/mac-js-m3.md`](handoff/mac-js-m3.md)：Mac/JS M3（Node/Canvas 或等价 JS 渲染栈）。

## 11. ADR 引用关系

本规范实现既有 ADR 约束，不修改旧 ADR 的决策；实现替换/格式落地记录在新 ADR [`docs/adr/0008-animal-asset-spec-v1.md`](../docs/adr/0008-animal-asset-spec-v1.md)：

- ADR 0001（新动画移植进 C++ 矢量渲染器）：继续遵守「C++ 实时矢量 + 可选本地烘焙、单包 <4 MB、不引入预烘焙位图资源」；其后果中提到的 `export_animals.cjs`、clip 表与生成头实现已由 `.ccpack` 转换器与包驱动引擎替代（见 ADR 0008）。
- ADR 0002（休息行为按皮肤能力启用）：行为按皮肤显式能力集合/片段可用性驱动；缺片段/能力时自然略过，由 `EVENT_SLOTS`/`CAPABILITY_REFS` 与宿主状态机共同保证。
- ADR 0003/0004（安装目录与原地更新）：发布包资产命名、`checksums.txt` 与单包单仓库契约不变；本规范只增加发布前 spec 门禁与构建清单，不改变更新器协议。
- ADR 0005（契约驱动动画与放置）：片段契约字段（角色/放置类别/步态族/过渡策略）成为包内 `CONTRACTS` 数据并由 validator 强制；放置包络生成与宿主 `presentCat()`/`gaitPose()` 门禁保持有效。
- ADR 0006（D2D 软件渲染目标）：参考 C++ 适配器与 Windows 宿主保持软件光栅边界；跨栈引擎不绑定 D2D。
- ADR 0007（多线程本地烘焙）：本地烘焙缓存格式与线程安全边界不变；烘焙输入来自包驱动帧数据。

## 12. 实现状态与参考数据（v1.0）

- 参考 C++ 引擎（`src/rig/ccpack_core.h`、`ccpack_eval.h`、`ccpack_caps.h` 与适配器 `tests/rig/ccpack_adapter.cpp`）：完整实现容器解析、校验、骨架求解、CCIR v1 解释器、可选能力绘制分发、`capabilities/eval/render/bench` 协议。
- 生产包 `spec/generated/animals.ccpack`：15 款皮肤、18,258 帧、493 片段、1,685 条唯一尾曲线（3,051 逻辑尾引用）、45 个钩子程序（11 家族）、7 个可选能力、13 节；FRAMES/TAILS 使用 `0x000F` 无损池压缩，568,496 B raw / 413,433 B DEFLATE9；内嵌包装 413,437 B（4 字节 rawSize + raw DEFLATE level 9）。
- 验收证据：冻结夹具 L0/L1 96/96；全量 L2 1,641/1,641（平均 MAE 0.840、PSNR 37.64 dB、最差 MAE 2.040）；批 4 645/645；能力降级 7/7；兼容/回滚 4 项；Node 测试 86/86；15 款放置回归 15/15；本地烘焙探针 7/7；3 轮性能中位数见 `spec/reports/performance-report.md`。完整证据索引 `spec/reports/hardening-report.md` 与 `spec/reports/v1.0-audit.md`。

## 13. 许可证、署名与派生真值

- 规范、schema、转换器、validator、runner、夹具生成脚本与参考实现采用 MIT 许可（见 `spec/LICENSE` 与根 `LICENSE`）。
- 上游来源与署名：原项目 [SpaceX-Vision/CatCursor](https://github.com/SpaceX-Vision/CatCursor)（MIT）；v1.8.0 新猫/新休息周期/推球步态等来自 [ICLiuLi/CatCursor4Win](https://github.com/ICLiuLi/CatCursor4Win)（MIT）；金毛/动物音效来自上游 v1.3.0（MIT）；miniz `tinfl`（MIT，`src/third_party/miniz-LICENSE.txt`）。
- 派生真值 NOTICE：`spec/NOTICE.md` 与根 `NOTICE.md` 记录测试向量/黄金帧由上游 JS 真值渲染或从转换器数据派生，其来源与上游许可继续适用；完整 15 款包或黄金帧不得脱离上游许可单独再分发，且不进入发行 zip。
