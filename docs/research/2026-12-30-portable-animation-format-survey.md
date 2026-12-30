# 调研：同类可移植动画格式的先例与本仓引擎结构

- 日期：2026-12-30
- 对应工单：[#14 调研：同类可移植动画格式的先例与各栈引擎结构](https://github.com/libook/CatCursor-Windows/issues/14)
- 分支：`research/portable-formats`（一次性调研分支，不合并）
- 范围：外部一手资料（官方文档、规范、官方仓库）+ 本仓 `src/rig/`、`Resources/upstream/`、`docs/`

> 结论只陈述事实与可借鉴/需回避的机制，决策留给地图上的工单。

## 结论摘要

1. **跨栈一致性与“独立实现多份引擎”天然矛盾。** Rive 和 dotLottie/ThorVG 都选择“一份核心运行时被各平台薄封装”（Rive：Apple/Android/Flutter/Unity/Unreal/Web 全部包 `rive-cpp`，Web 走 WASM/FFI）；Lottie 作为多份独立渲染器的生态，官方附表直接显示了大量特性在 Android / iOS / Windows / Web / dotLottie 之间的支持差异。我们要求 JS / C++ / Rust **各自独立实现**引擎，就必须用**规范 + 一致性套件 + 参考真值**来补一致性，这点必须写进交付物。
2. **二进制 + 带类型目录（ToC）是“旧引擎安全跳过新内容”的成熟做法。** `.riv` 的文件头（魔数 `"RIVE"` + 主/次版本 + 文件 ID + ToC 位数组）让运行时按 backing type 跳过不认识的属性与对象，从而新编辑器文件至少能被旧运行时部分加载。这直接支撑已决议的“未知槽位/角色跳过并告警”。
3. **不要内嵌任意脚本。** Lottie 的 expressions 是小的 JavaScript 片段，ThorVG 官方说明它会显著影响二进制体积和性能（可用 `-Dextra=""` 关闭）。与已决议的“v1 不做通用 JS VM、改为声明式原语 + 具名可选能力”一致。
4. **导出器与运行时版本强绑定是反模式。** Spine 官方文档明确：导出数据用的编辑器版本必须与运行时版本匹配，运行时升级就必须重新从项目导出；且数据导出按“每个骨架一个文件”，不能只导单个动画。我们要的相反：**资产版本独立于引擎版本、按片段/动物分片、增量可追溯**。
5. **glTF 是“规范 + 校验器 + 测试资产”的范本。** JSON 描述结构 + 二进制 buffer（`.glb` 单文件容器），扩展走命名空间（`KHR_*` / 厂商扩展），官方提供 Validator、Sample Assets 与 Asset Generator；2022 年成为 ISO/IEC 12113:2022 国际标准。我们的交付物应包含等价的 `validator` 与跨栈黄金测试向量。
6. **本仓体积结构高度失衡，支持数据直驱 + 二进制编码。** `src/rig/` 共 4,893,893 字节：生成数据占 4,516,917 字节（92.3%，其中 `rest_clips_gen.h` 一项 4,430,762 字节 / 90.5%），手写源码约 366 KB。手写的**物种适配钩子约 160 KB**，比通用运行时内核（`rig_engine.h` + `rig_draw.h` + `rig_renderer.h` + `standard_paint.h` + `animal_hooks.h`，约 121 KB / 2,541 行）还大。
7. **各栈最小内核边界的粗估**：解码/校验 + 姿态求解与曲线求值 + 帧表/尾巴查表 + 钩子原语求值 + 显示列表/光栅化抽象；外层状态机与事件留宿主。C++ 现有通用内核约 121 KB 源码（不含经典曲线 `pose_clips.h` 83.6 KB 与物种适配 160 KB）；JS 数据直驱内核粗估 2–4 千行（光栅化复用 Canvas 2D）；Rust 目前为空，粗估 2–4 千行内核 + 一个矢量光栅后端，主要风险是与 Direct2D 黄金帧 `avgMAE ≤ 1.5` 的容差对齐。

---

## 1. 同类格式对比

| 格式/生态 | 编码与结构 | 跨栈方式 | 一致性/验证 | 体积与性能取向 | 对我们最有用的一课 |
|---|---|---|---|---|---|
| **Lottie** | JSON（`.json` / 官方推荐 `.lot`，MIME `video/lottie+json`）；关键帧、缓动、图层、形状；规范由 Lottie Animation Community（Linux Foundation 项目）维护 | 多份独立渲染器（lottie-web、Airbnb Android/iOS/Windows、dotLottie 等） | LAC 规范仍在“逐步吸纳”历史特性；社区文档补缺；各渲染器特性矩阵差异明显（如 Intersect 遮罩 Windows/Web 不支持，Luma Matte 仅 Web 支持） | JSON 文本；ThorVG 的 Lottie web preset 约 300–700 KB | 特性面铺得太大、多实现就会碎片化；正式规范应只收窄核心并配特性支持矩阵 |
| **dotLottie** | `.lottie`：ZIP 容器，可打包多个 Lottie JSON、图片、字体、主题、状态机；deflate 压缩与共享资源 | 官方态去重：dotLottie Player 统一由 ThorVG 渲染 | 官方宣称同一渲染引擎保证一致 | 压缩容器显著小于原始/内联 JSON | 容器层用 ZIP/deflate、共享资源；状态机可作为包内数据与动画一起分发 |
| **Rive** | `.riv` 二进制：小端；LEB128 varuint、32 位 IEEE float、长度前缀 UTF-8 字符串；头部 = 魔数 `"RIVE"`（4 B）+ 主/次版本 varuint + File ID varuint + ToC 位数组（属性 ID 序列 + 每属性 2 bit backing type） | 单一 C++ 运行时 `rive-cpp`，Apple/Android/Flutter/Unity/Unreal/Web 薄封装；`Renderer`/`Factory` 抽象把内容运行时与 GPU 后端解耦 | 官方 feature support 矩阵标注每个特性所需最低运行时；官方仓库自带 goldens / gms / bench 测试产物 | 明确以加载快、文件小、便于演进为目标；`RiveRenderer` 支持 Metal/Vulkan/D3D11/D3D12/OpenGL-WebGL | **ToC + 带类型属性使旧运行时能安全跳过不认识的内容**；内容层与渲染层接口分离；版本化规则“新运行时通常无需重导出即可读旧资产” |
| **Spine** | 骨架数据可导出 JSON 或二进制（`.skel`）；二进制更小、加载明显更快 | 官方多语言运行时库 | 无公开统一校验器；依赖导出器与运行时版本匹配 | 官方建议对体积/加载速度敏感时选二进制 | **反例**：导出编辑器版本必须与运行时匹配，运行时升级需重新导出；一次只能导出整只骨架，不能只导单个动画 → 我们要资产版本独立、按片段分片 |
| **glTF 2.0** | JSON 核心描述场景/节点/网格/蒙皮/动画；几何与动画采样数据放二进制 buffer，通过 accessor 描述；`.glb` 为单文件二进制容器 | Khronos 标准 + 各引擎各自实现加载器 | **Validator**、Sample Assets、Asset Generator（官方测试资产与测试套件）；2022 年成为 ISO/IEC 12113:2022 | 目标就是“最小化资产体积与运行时解包处理” | **规范 + 校验器 + 测试资产 + 扩展命名空间** 的完整交付形态；扩展分核心/官方/厂商，按需支持 |
| **SVG / SMIL** | XML 元素描述图形与声明式动画（`animate` / `animateTransform` / `animateMotion`） | 主要绑定浏览器/SVG 渲染器 | 浏览器实现自身一致，跨栈引擎生态弱 | 文本标记，体积一般 | SMIL 适合简单属性动画，没有角色绑定、事件状态机与跨栈运行时体系，不适合作为动物资产主格式 |
| **DragonBones** | 骨骼动画；数据有 JSON 与 DBDT 二进制两种 | 官方 TS/JS、C++、C#、Java 等多语言运行时（MIT） | 社区运行时；缺统一 conformance 套件 | JSON 可读、二进制紧凑 | 多语言各自维护运行时的老牌先例，同样没有解决“同一份行为钩子跨栈”的问题 |

### 1.1 Lottie：开放 JSON + 多实现的得与失

- Lottie 是 2015 年起源的开放矢量动画 JSON 格式，现在由 Lottie Animation Community（LAC，Linux Foundation 下的非营利开源项目）推进正式规范；官网明确说明“一些 Lottie 特性还没进入 LAC 规范”，因为格式先被社区和播放器长期演进，LAC 在逐步吸纳。
- 多份独立渲染器的支持矩阵差异很大：LottieFiles 的支持特性表里，Intersect 遮罩只有 Android/iOS/dotLottie 支持（Windows/Web 不支持），Luma / Luma Inverted Matte 只有 Lottie-Web 支持，Merge Paths 的各模式在 Android/iOS/Web 之间互有缺失；Airbnb `lottie` 仓库的 `supported-features.md` 也记录了跨平台差异。
- 规范侧有 JSON Schema 与逐对象定义（如 Lottie Spec 的 helpers / masks / slots）；LottieFiles 提供人类可读的 `lottie-docs`。
- **启示**：如果我们允许各栈独立实现，规范 v1 的特性面必须克制、每个特性都要进测试向量；每个引擎实现应发布“已支持特性矩阵”。

### 1.2 dotLottie 与 ThorVG：打包层与“单一渲染器保一致”

- dotLottie（`.lottie`）是建立在 Lottie 之上的 ZIP 容器，可把多个 Lottie JSON、图片、字体、主题、交互状态机打进一个文件；官网主打的卖点之一就是 “Consistent rendering — One rendering engine draws every animation identically”。
- ThorVG 是 C++ 矢量图形引擎，官方定位“轻量、高性能”，核心库二进制约 155 KB；WebAssembly 预设 sw-lite / gl-lite / wg-lite 约 300 KB（仅基础 Lottie），完整 sw / gl / wg 预设约 700 KB（含 expressions、字体、多图格式）。
- ThorVG 官方说明 Lottie expressions 是小的 JavaScript 片段，会影响二进制体积和性能，小设备可用 `-Dextra=""` 关闭。
- **启示**：
  - 打包层用“分片 + 压缩 + 共享资源”是成熟做法，资产格式本身不必承担压缩。
  - expressions 这类“内嵌脚本”会同时推高引擎体积与运行时开销，v1 不引入任意 JS VM 是对的。
  - 150 KB 级 C++ 矢量内核是现实存在的量级，可以作为我们引擎体积预算的参照。

### 1.3 Rive：为本规范提供的直接机制

- `.riv` 头部带 `"RIVE"` 指纹、主/次版本（varuint）、File ID（varuint）与 ToC（Table of Contents）：ToC 先列出文件里所有属性 ID，再给每个属性 2 bit 的底层类型（Uint/Bool、String、Float、Color）。运行时遇到未知对象/属性时，靠 ToC 知道该怎么读过去，从而“至少能加载并显示自己能理解的部分”。内容主体是对象（varuint 类型键）→ 属性（非零 varuint 键 + 值）+ 0 终止符。
- 官方文档称格式设计目标是“快速加载、小文件体积、对未来增删特性保持灵活”；版本策略是大多数情况下新运行时兼容旧资产、无需重新导出，但特性支持随运行时与所选渲染器而不同。
- 运行时架构上，`rive-cpp` 是唯一底层运行时，加载 `.riv`、推进状态机/动画，通过抽象 `Renderer` 接口绘制；自带 `RiveRenderer` 提供 Metal/Vulkan/D3D11/D3D12/GL 后端。高层运行时只是薄封装，Web/Flutter 用 WASM/FFI。
- **启示**：我们可以借鉴头部结构（魔数 + 版本 + 类型化 ToC）与“内容运行时 ↔ 光栅化后端”接口分层；但 Rive 靠单一 C++ 核心达成跨端一致，我们要独立实现引擎，就必须用一致性套件弥补。

### 1.4 Spine：需要明确回避的耦合

- Spine 官方导出文档：
  - 骨架数据可导出 JSON 或二进制；二进制比 JSON 小得多、运行时解析快得多，对体积和加载速度敏感时推荐二进制。
  - “用于导出的 Spine 编辑器版本必须与 Spine 运行时版本匹配；运行时更新到新版本时，必须再次从项目文件导出数据。”
  - “数据导出会为项目中的每个骨架创建一个数据文件。不能只导出单个骨架、骨架的一部分或单个动画。”
- **启示**：资产格式版本应尽量与引擎实现解耦，引擎升级不触发全量重导；数据粒度必须小到单片段/单动物（呼应 #12“只增不改、分片存储”）。

### 1.5 glTF：交付形态的范本

- Khronos 官网：glTF 是免版税的 3D 资产交付规范，目标是最小化 3D 资产体积与运行时解包处理；核心是描述结构 JSON（scenes/nodes/meshes/buffers/materials/textures/skins/animations），可配 `.bin` 或多个资源文件，也可打为单文件 `.glb`。
- 扩展机制：核心之外的创新通过 `KHR_*` 官方扩展、多厂商/厂商扩展发展；2022 年 glTF 2.0 成为 ISO/IEC 12113:2022。
- 工具链：官方列表包含 `glTF-Validator`、`glTF-Sample-Assets`（含 Testing / Core Only 列表）、`glTF-Asset-Generator`。
- **启示**：我们的规范交付物至少应包含：带版本的 schema、参考资产、可机读校验器、测试向量/黄金帧、引擎支持特性矩阵；扩展用命名空间并可声明“必需/可选”。

### 1.6 SVG / SMIL 与 DragonBones（简评）

- MDN：SMIL 是 SVG 的声明式动画（`animate` / `animateTransform` / `animateMotion` 等），Chrome 曾宣布弃用后中止；但它是标记语言 + 浏览器渲染器生态，没有跨栈骨骼/角色/事件状态机运行时。
- DragonBones 提供 TS/JS、C++、C#、Java、ActionScript 等多语言 MIT 运行时，数据有 JSON 与 DBDT 二进制；属于“每语言各自维护一份运行时”的老牌体系，没有统一 conformance 套件。

---

## 2. 横向提炼：对本项目规范的输入

| 维度 | 成熟做法 | 反模式/风险 | 对应工单或决议 |
|---|---|---|---|
| 头部与兼容 | 魔数 + 版本 + 类型化 ToC；未知对象/属性按类型跳过（Rive） | 严格版本锁、升级即全量重导（Spine） | #11 未知槽位跳过并告警；#9 具名可选能力 |
| 结构 | 结构元数据 + 二进制数据 buffer（glTF）；小端 + 变长整数 + float32（Rive） | 唯一文本大文件（当前 4.43 MB 头文件） | #15 编码与包体预算 |
| 扩展 | 命名空间扩展 + 必需/可选声明 + 支持特性矩阵（glTF / Lottie 生态） | 扩展混入核心、各实现支持度不明 | #9 具名可选能力、#17 一致性验收套件 |
| 验证 | 官方 Validator + 测试资产 + 参考渲染/黄金图（glTF、Rive 自带 goldens） | 只靠手工目测或单一平台自测 | #17 规范交付物与跨栈一致性验收套件 |
| 脚本 | 明确不内嵌任意脚本，表达式是可关闭的扩展且代价明确（ThorVG + Lottie expressions） | 把任意 JS 当资产一部分 | #9 不做通用 JS VM |
| 打包 | 容器层压缩 + 共享资源 + 分片（dotLottie ZIP） | 整包重写、共享平坦数组（当前 `rest_clips_gen.h`） | #12 分片；#15 压缩策略 |
| 一致性 | 单一核心运行时封装（Rive、dotLottie/ThorVG）或清晰特性矩阵（Lottie） | 多实现无矩阵、无统一真值 | 我们只能选“规范 + conformance + 参考真值” |

---

## 3. 本仓现有引擎结构盘点

### 3.1 JS 侧

| 模块 | 体量 | 职责 |
|---|---:|---|
| `Resources/upstream/cat.js` | 138,634 B / 1 行（压缩） | 单一 bundle：`CatRig`（`solve, draw, drawFx, project, addAnimal, ANIMALS, animal, DIM, COLORS, COATS, ELEVATION, coat`）、`CatPose`（`rest, make, merge, lerp, wrap, DEG`）、`CatClips`（经典 16 段动作、`own` 覆盖、工具、`strideLength`、`MEOW/stretchAt`）、`CatController`。渲染走 Canvas 2D；Node 真值端由 `@napi-rs/canvas` 提供 `CatCalicoCanvas`。 |
| `Resources/upstream/animals.js` | 169,870 B / 2 行 | 上游金毛完整 bundle，在独立 `vm` 上下文里执行（运行时与 `cat.js` 重复一份）。 |
| `Resources/upstream/cat_models.cjs` | 23,390 B / 477 行 | 银渐层 / 德文 / 英长的模型与钩子工厂，使用离屏 canvas。 |
| `Resources/upstream/silver_rest.cjs` + `breed_rest.cjs` | 18,793 + 13,972 B | 新休息/推球程序化片段（`motion()` 工厂返回 `pose(t, yaw)` 与额外元数据）；木板绘制在 `breed_rest.cjs::drawBoard`。 |
| 经典动作覆盖 + 其余模型脚本 | — | `CatClips.own` 5 只动物合计 9,380 字符；`calico.js` 7,167 B、`golden.js` 3,710 B、`yarn.js` 3,968 B。 |

JS 侧没有按模块拆分的引擎边界；逻辑集中在压缩 `cat.js` 中。可迁移的“数据/曲线/帧表”可被新引擎直接消费；“钩子/模型代码”详见调研 #13。

### 3.2 C++ 侧（`src/rig/`，20 个文件，4,893,893 字节）

| 类别 | 文件（字节 / 行数） | 小计 |
|---|---|---:|
| 生成数据 | `rest_clips_gen.h` 4,430,762；`port-manifest.json` 51,524；`animals_gen.h` 23,711；`gait_envelope_gen.h` 10,920 | 4,516,917 B（92.3%） |
| 通用运行时内核 | `rig_engine.h` 58,337 / 1,209 行；`rig_draw.h` 28,037 / 630 行；`rig_renderer.h` 22,271 / 422 行；`standard_paint.h` 8,809 / 212 行；`animal_hooks.h` 3,935 / 68 行；`rig_animals.h` 941 | 约 122.3 KB / 2,541 行 |
| 经典 16 段曲线 | `pose_clips.h` 83,638 / 1,948 行 | 83.6 KB |
| 物种钩子适配 | `small_exact.h` 40,732；`retriever_exact.h` 31,920；`dog_exact.h` 31,164；`new_cats.h` 28,458；`panda_hooks.h` 13,222；`species_hooks.h` 10,136；`yarn_draw.h` 4,458 | 160.1 KB |
| 文档与清单 | `PORTING.md` 9,611；`skins.json` 1,307 | 10.9 KB |

- 手写源码合计约 366 KB（122.3 + 83.6 + 160.1 KB），其中**每栈要重写一次的物种适配钩子（160 KB）比通用内核（122 KB）还大**。
- 当前发行包 `dist/CatCursor-Windows-x64.zip` 为 3,342,433 字节（3.34 MB）；`rest_clips_gen.h` 文本 4.43 MB 只在源码树里，编译后的实际二进制数据小于源文本，但这仍说明帧表是体积主导项。
- 渲染后端：Direct2D 软件渲染目标（ADR 0006）；实时矢量默认约 32% 单核 / 60 FPS，本地烘焙约 11% 单核（`docs/windows-native.md`）。

### 3.3 各栈参考引擎的最小内核边界（粗估）

每个技术栈要独立实现的最小部分（从现有 C++ 拆分推得）：

1. **容器/解码**：头部、ToC/版本、片段分片、校验（对齐 #9/#12/#15）。
2. **姿态与曲线求值**：`AnimalSpec` 数值、`pose[70]` 姿态、`CatPose.lerp/merge` 等价、经典 16 段公式或数据曲线、帧表与尾巴曲线查表。
3. **钩子能力**：声明式原语求值器；尚未覆盖的少量具名可选能力。
4. **显示列表与光栅化**：与宿主渲染器解耦的绘制原语 + 各栈本征矢量光栅（C++ Direct2D；JS Canvas 2D；Rust 需自带或接入矢量光栅库）。
5. **宿主层（不属于引擎核心）**：事件/语义槽位状态机、跟随放置、缓存、烘焙。

粗略工程量（仅为量级估计，需在编码预算定案后细化）：

| 栈 | 现有基础 | 粗估新内核规模 | 主要风险 |
|---|---|---|---|
| C++ | 通用内核 122 KB / ≈2.5k 行 + Direct2D 后端 + `pose_clips.h` 84 KB | 接近现有通用内核量级（约 2–3k 行），并摆脱 160 KB 物种适配 | 钩子原语保真与黄金 MAE ≤ 1.5 |
| JS | `cat.js` 138.6 KB 压缩 bundle（引擎+模型+动作混在一起） | 数据直驱内核粗估 2–4k 行（光栅化复用 Canvas 2D，不含钩子） | 与 C++ 浮点/抗锯齿容差一致 |
| Rust | 无 | 2–4k 行内核 + 矢量光栅后端（如软光栅或 GPU） | 光栅质量与 Direct2D 差异；无现成参考实现 |

## 4. 参考来源

- Lottie 官网（LAC 介绍、FAQ、`.lot` / MIME、规范进展）：<https://lottie.github.io/>
- Lottie 规范（对象/遮罩/helpers/slots）：<https://lottie.github.io/lottie-spec/latest/specs/helpers/>
- LottieFiles 格式指南：<https://lottiefiles.github.io/lottie-docs/>
- Lottie 特性支持矩阵：<https://lottiefiles.com/en/supported-features> ；<https://github.com/airbnb/lottie/blob/master/supported-features.md>
- dotLottie 官网与规范：<https://dotlottie.io/> ；<https://dotlottie.io/spec/2.0/>
- ThorVG 仓库（Lottie/expressions、SIMD、性能说明）：<https://github.com/thorvg/thorvg> ；<https://www.thorvg.org/about>（核心二进制约 155 KB）；<https://www.thorvg.org/post/thorvg-v1-0-a-new-generation-released>（web 预设约 300/700 KB）
- Rive `.riv` 文件格式（头部、ToC、类型与对象）：<https://rive.app/docs/runtimes/advanced-topic/format>
- Rive 运行时入门与版本策略、特性支持：<https://rive.app/docs/runtimes/getting-started>
- Rive C++ 运行时架构（`Renderer`/`Factory`、平台后端、薄封装）：<https://rive.app/docs/runtimes/cpp/overview> ；<https://github.com/rive-app/rive-runtime/>
- Rive Flutter 平台考虑（FFI / WASM）：<https://raw.githubusercontent.com/rive-app/rive-flutter/HEAD/platform_considerations.md>
- Spine 导出（JSON/二进制、版本匹配、整骨架导出限制）：<https://esotericsoftware.com/spine-export>
- glTF 官网（JSON + `.glb`、扩展机制、工具链）：<https://www.khronos.org/gltf/> ；规范：<https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html> ；Sample Assets：<https://github.com/KhronosGroup/glTF-Sample-Assets> ；Validator：<https://github.com/KhronosGroup/glTF-Validator>
- MDN SMIL SVG 动画：<https://developer.mozilla.org/zh-CN/docs/Web/SVG/Guides/SVG_animation_with_SMIL>
- DragonBones 组织仓库（TS/JS、C++、C# 等运行时）：<https://github.com/orgs/DragonBones/repositories>
- 本仓：`src/rig/PORTING.md`、`src/rig/port-manifest.json`、`docs/windows-native.md`、`docs/adr/0001`、`0005`、`0006`、`Resources/upstream/*`