# 调研：上游 JS 动物资产的可数据化程度

- 日期：2026-12-30
- 对应工单：[#13 盘点：上游 JS 动物资产的可数据化程度](https://github.com/libook/CatCursor-Windows/issues/13)
- 分支：`research/upstream-datafication`（一次性调研分支，不合并）
- 范围：`Resources/upstream/` 全部动物脚本、`tools/rig/export_animals.cjs`、`tools/rig/export_rest_clips.cjs`、已生成数据与 `src/rig/PORTING.md`

> 结论只陈述事实与量级，决策留给地图上的工单。

## 结论摘要

1. **数据部分极小，钩子逻辑极大。** 本地 13 只动物对象的纯数据字段合计 9,284 字符（每只约 0.5–0.8 KB）；而它们携带的 48 个钩子函数源码合计 61,699 字符。加上通过 VM 加载的上游金毛（retriever）5 个钩子 18,028 字符，共 53 个钩子、约 79.7 KB 源码，字符数约为动物数据字段的 **8.6 倍**。
2. **纯数据只能覆盖 2 / 15 款皮肤。** 只有黑猫、橘猫（`standard` 家族）零钩子；其余 13 款分属 11 个钩子家族，全部依赖至少一个钩子。纯数据格式如果不带钩子能力，13/15 的皮肤无法渲染。
3. **钩子是任意 JS，不是参数。** 48 个本地钩子中有 16 个直接调用 Canvas 2D 绘制 API（`beginPath`/`fill`/`stroke`/`moveTo`/`lineTo`/渐变/`clip`/`drawImage` 等），1 个直接创建离屏画布（`CatCalicoCanvas`，Node 侧由 `@napi-rs/canvas` 提供）；最大的单个钩子是上游金毛的 `paint`（15,619 字符）。但它们都限定在 7+3 个接口位内（`pose / ears / skull / lumps / paint / faceUnder / face` + 新猫的 `tailPaint / tailShape / tailRadius`），可以按接口位归类，而不是只能“整个跑 JS”。
4. **动作片段已经有一条“采样成纯数据”的成熟路线。** 新休息/推球 50 个片段（`NewClipKind` 18..67）由 `export_rest_clips.cjs` 逐帧采样成 6,787 个 `RestFrame`（70 个 float 姿态 + board/height/fold + tail 索引）和 3,051 条尾巴曲线（39 个 float/条），C++ 侧纯查表，不需要 JS。经典 16 个动作仍是 `CatClips` 里的程序化姿态函数，由 C++ 手写成 `pose_clips.h`（83,638 字节）。
5. **体积证据。** 文本形式的 `src/rig/rest_clips_gen.h` 为 4,430,762 字节；按结构体大小估算，同样内容存成紧凑 float32 二进制约 2.49 MB（帧表约 2.01 MB + 尾巴曲线约 0.48 MB），文本编码占约 1.8 倍。其余生成物：`pose_clips.h` 83,638、`animals_gen.h` 23,711、`gait_envelope_gen.h` 10,920、`port-manifest.json` 51,524 字节。
6. **对“钩子原语集”的直接输入。** 几何/姿态类钩子（`pose / ears / skull / lumps / tailShape / tailRadius`）输出的是数值与形状参数，最容易原语化；绘制类钩子（`paint / face / tailPaint`）使用 Canvas 2D 立即模式指令，且 `drawImage` / 离屏画布占 4 个钩子、是原语集里最难统一的部分。panda/maodie/上游金毛三者的 `paint` 合计 24,797 字符，占全部钩子源码约 31%。

---

## 1. 资产文件清单

| 文件 | 字节 | 行数 | 角色与形态 |
|---|---:|---:|---|
| `Resources/upstream/cat.js` | 138,634 | 1 | 压缩为一行的核心 bundle，非模块；依赖 `globalThis` 与 Canvas 2D。暴露 `CatRig`、`CatPose`、`CatClips`、`CatController`，含标准动物、经典 16 段动作函数和大部分动物定义。 |
| `Resources/upstream/animals.js` | 169,870 | 2 | 上游金毛（retriever）的完整 bundle；由 `export_animals.cjs` 放进 `vm` 上下文单独执行，与本地 `cat.js` 不共享运行时。 |
| `Resources/upstream/cat_models.cjs` | 23,390 | 477 | 银渐层 / 三花德文 / 蓝灰英长的模型与钩子工厂；用 `require('@napi-rs/canvas')` 的 `createCanvas` 生成离屏纹理与图案。 |
| `Resources/upstream/silver_rest.cjs` | 18,793 | 417 | 银渐层的程序化动作片段（`motion()` 工厂，返回 `pose(t, yaw)` 及尾巴/高度/道具钩子）。 |
| `Resources/upstream/breed_rest.cjs` | 13,972 | 313 | 三花德文、蓝灰英长的程序化动作片段；含木板绘制 `drawBoard`（Canvas 路径与描边）。 |
| `Resources/upstream/calico.js` | 7,167 | 132 | 三花猫毛色绘制（`calicoCat.paint` 的来源）。 |
| `Resources/upstream/golden.js` | 3,710 | 78 | 金渐层毛色绘制（`golden.paint` 的来源）。 |
| `Resources/upstream/yarn.js` | 3,968 | 5 | 毛线球道具，压缩为 5 行。 |

辅助脚本：`tools/rig/export_animals.cjs`（13,939 B / 224 行）、`tools/rig/export_rest_clips.cjs`（33,751 B / 628 行）、`tools/rig/golden_regress.cjs`（9,099 B / 162 行）、`tools/rig/skins.cjs`（11,975 B / 248 行）、`tools/rig/known_hooks.json`（2,372 B / 20 行）。

`CatRig` 的公开面很小：`solve, draw, drawFx, project, addAnimal, ANIMALS, animal, DIM, COLORS, COATS, ELEVATION, coat`；`CatPose` 只有 `rest, make, merge, lerp, wrap, DEG`；`CatClips` 为 `own, animal, tools, clips, scream, meowAt, MEOW, stretchAt, names, strideLength`。本地 `CatRig.COATS` 14 款 + 上游金毛 1 款 = 15 款皮肤。

## 2. 动物数据字段 vs 钩子源码（本地 13 只动物）

| 动物（owner） | 数据字段字符数 | 钩子数 | 钩子源码字符数 | 钩子明细（字符数） |
|---|---:|---:|---:|---|
| `cat`（黑/橘共用） | 497 | 0 | 0 | — |
| `dog` | 798 | 4 | 5,815 | ears 1,519 / skull 150 / paint 3,440 / pose 706 |
| `pug` | 788 | 4 | 5,815 | 与 `dog` 同一份源码（指纹家族 `canine`） |
| `dachshund` | 801 | 4 | 5,815 | 与 `dog` 同一份源码 |
| `hamster` | 763 | 5 | 4,002 | skull 88 / ears 210 / pose 783 / paint 2,203 / face 718 |
| `rabbit` | 798 | 6 | 4,049 | skull 30 / ears 36 / lumps 122 / pose 717 / paint 2,786 / face 358 |
| `calicoCat` | 674 | 1 | 4,740 | paint 4,740 |
| `golden` | 723 | 1 | 2,468 | paint 2,468 |
| `panda` | 594 | 4 | 8,444 | ears 172 / skull 110 / paint 4,589 / face 3,573 |
| `maodie` | 631 | 3 | 8,359 | ears 197 / paint 4,589 / face 3,573 |
| `silver` | 745 | 5 | 3,997 | ears 870 / pose 119 / paint 315 / tailPaint 2,288 / face 405 |
| `devon` | 760 | 5 | 3,143 | ears 870 / pose 723 / tailShape 703 / paint 442 / face 405 |
| `longhair` | 712 | 6 | 5,052 | ears 870 / pose 902 / lumps 877 / tailRadius 38 / paint 1,960 / face 405 |
| **合计** | **9,284** | **48** | **61,699** | 另：上游金毛 5 个钩子 18,028 字符 |

上游金毛（`animals.js` 的 `CatRig.ANIMALS.golden`）数据字段 14 个（`dim, head, headPull, scale, body, earMelt, word, eyes, mouth, kind, earLoose, badge, room, coats`），钩子为 `pose 684 / ears 1,474 / skull 163 / lumps 88 / paint 15,619`，合计 18,028 字符。

### 15 款皮肤 → 钩子家族

| 家族 | 皮肤 | 钩子源码字符数 | 用到的钩子 |
|---|---|---:|---|
| `standard` | black, orange | 0 | — |
| `calico` | calico | 4,740 | paint |
| `golden_shaded` | golden | 2,468 | paint |
| `panda` | panda | 8,444 | ears, skull, paint, face |
| `maodie` | maodie | 8,359 | ears, paint, face |
| `canine` | dog, pug, dachshund | 5,815 | ears, skull, paint, pose |
| `canine_upstream` | retriever | 18,028 | pose, ears, skull, lumps, paint |
| `hamster` | hamster | 4,002 | skull, ears, pose, paint, face |
| `rabbit` | rabbit | 4,049 | skull, ears, lumps, pose, paint, face |
| `silver` | silver | 3,997 | ears, pose, paint, tailPaint, face |
| `devon` | devon | 3,143 | ears, pose, tailShape, paint, face |
| `longhair` | longhair | 5,052 | ears, pose, lumps, tailRadius, paint, face |

家族合并规则见 `src/rig/PORTING.md` 与 `known_hooks.json`：按核心钩子源码 SHA1 签名（不含可选 `lumps`）归族，因此三个犬种自动共用同一个适配器家族；上游金毛因在独立 bundle 中、钩子不同，单独成族。

### 钩子接口位与实现形态

| 接口 | 含义（见 `PORTING.md`） | 观测到的实现形态 |
|---|---|---|
| `pose` | 骨架求解前修改姿态（比例、耳朵姿态等） | 数值与参数运算 |
| `ears` | 返回 `HookEar` 列表替换标准耳形循环 | 几何参数列表（含曲线控制点） |
| `skull` | 在 `spec.skull` 之外追加头骨/额头椭圆 | 数值椭圆列表 |
| `lumps` | 追加身体椭圆体（兔尾等） | 数值椭圆列表 |
| `paint` | 毛色绘制（渐变 / 像素图案 / 贴花） | Canvas 2D 立即模式指令 |
| `faceUnder` | 标准眼睛前的脸部贴花 | 当前 15 款皮肤均未使用该位 |
| `face` | 标准眼睛之后、嘴巴之前的自定义脸 | Canvas 2D 立即模式指令 |
| `tailPaint` | 新猫尾巴绘制 | Canvas 2D（`drawImage` 等） |
| `tailShape` | 新猫尾形参数 | 数值/几何 |
| `tailRadius` | 新猫尾巴半径参数 | 单值参数 |

对 48 个本地钩子做源码关键词扫描（命中该标识符的钩子个数）：`fill` 13、`beginPath` 11、`fillStyle` 11、`moveTo` 7、`lineTo` 6、`closePath` 6、`clip` 4、`drawImage` 4、`globalAlpha` 3、`save`/`restore`/`strokeStyle` 各 3、`arc`/`quadraticCurveTo`/`fillRect`/`addColorStop` 各 2、`createLinearGradient`/`createRadialGradient`/`CatCalicoCanvas`/`scale`/`lineWidth` 各 1。**16 / 48** 个钩子包含上述绘制操作，其余是返回数值或几何列表的函数。

## 3. 动作片段现状

### 3.1 经典 16 段（`CatClips.clips`）

`CatClips.names`：`idle, walk, run, sit, loading, lieDown, sleep, wake, pawLeft, pawRight, pawBoth, spinFall, purr360, stretch, meow, roll`。实现为 `CatClips.clips[key].pose` 程序化函数（压缩在 `cat.js` 内），并带按方向/帧数参数。

5 只动物有 `CatClips.own` 覆盖函数：`dog` 13 个片段 2,786 字符、`pug` 16 个 620 字符、`dachshund` 16 个 620 字符、`hamster` 11 个 1,939 字符、`rabbit` 16 个 3,415 字符；本地覆盖合计 9,380 字符。其余动物复用共享函数。上游 bundle 另有 `golden` 覆盖（`own` 键为 `dog, pug, dachshund, golden, hamster, rabbit`）。

C++ 侧对应：`src/rig/pose_clips.h`（83,638 字节、1,948 行），用 16 行 `clipTable()` 加手写曲线公式复刻这 16 段，非自动导出。

### 3.2 新休息周期 / 推球 50 个片段（`NK 18..67`）

来源分三类：

1. **逐皮肤休息配方**：`export_rest_clips.cjs`（注释写明 “Copies the per-coat rest recipe from fork bake.cjs: every frame samples…”）为黑、橘、银渐层、德文、英长五只猫按帧数表（例如 `sleepFrames = 10, lieDownFrames = 32, turnFrames = 52`、`Wake / WakeFromBack` 各 76 帧）直接计算姿态并写入帧表。
2. **JS 程序化片段**：`silver_rest.cjs` 与 `breed_rest.cjs` 的 `motion(duration, poseAt, extra)` 工厂返回带 `pose(t, yaw)` 的对象，内部用 `CatPose.lerp/merge`、缓动函数与三角计算；部分片段附带 `tail / shape / board / height / fold` 钩子。`export_rest_clips.cjs` 的 `recordRest`（约第 442 行）按 `dirs × count` 逐帧调用并采样。
3. **经典动作扫描**：推球四档步态与慢走/最后一步等由 `addClip(owner, kind, 16, count, ...)` 对 16 个方向逐帧调用 `CatClips` 的姿态函数（`slowWalk`、`lastStep` 及四档步态）。

导出结果（`src/rig/rest_clips_gen.h`，4,430,762 字节）：

- `RestFrame { float pose[70]; float board; float height; float fold; int tail; }` = 296 字节/帧。
- 唯一帧条目 **6,787** 个 → 原始 float32 约 2.01 MB（`docs/windows-native.md` 亦记录“共 6787 帧、3051 条尾巴曲线”）。
- `kRestTails` 共 **3,051** 条曲线 × 39 个 float = 118,989 float → 约 0.48 MB。
- 文本编码占约 **1.78×**（4.43 MB 文本 vs 约 2.49 MB 原始二进制；尚未计入结构体对齐与索引）。
- 按皮肤展开的有向帧槽（`kRestClips_*` 的 `dirs × count`）：shared 2,928、black 3,494、orange 3,494、silver 4,988、devon 5,893、longhair 6,787。帧是离散整数采样，运行时按帧索引查表，不再调用原始连续函数。

## 4. 分层可数据化评估

| 层 | 现状载体 | 可数据化程度 | 说明 |
|---|---|---|---|
| 动物数值规格（尺寸、头身、眼嘴、毛色号、kind 等） | JS 对象字段（`CatRig.ANIMALS[*]`） | 100% 数据 | 本地合计 9.3 KB 字符；`export_animals.cjs` 已自动导出到 `animals_gen.h`，无需手抄 |
| 毛色表（`CatRig.COATS` / `COLORS` / `DIM`） | JS 数值表 | 100% 数据 | 已随 `animals_gen.h` 导出；本地 14 款 + 上游 1 款 |
| 经典 16 段动作 | `CatClips` 程序化函数 + 5 只动物覆盖 | 中：需重写成曲线/公式数据或保留为可移植求值 | 现由 `pose_clips.h` 手工移植 |
| 新 50 个片段 | 采样后的帧表 + 尾巴曲线 | 100% 数据（已完成） | 6,787 帧 + 3,051 尾巴曲线；文本 4.43 MB，原始二进制约 2.49 MB |
| 片段契约（角色/放置/步态族/过渡） | `src/animation_contract.h` 手工 68 项 | 100% 数据 | 应随片段携带（见 #12 决议） |
| 钩子：几何/姿态类（`pose/ears/skull/lumps/tailShape/tailRadius`） | JS 函数，返回数值或几何参数列表 | 中高：可由受限声明式原语表达 | 无 Canvas 调用，便于原语化 |
| 钩子：绘制类（`paint/face/tailPaint` + 上游 `paint`） | JS 函数，Canvas 2D 指令 + 离屏画布 | 低到中：需绘制原语/小型求值器，或保留为具名可选能力 | 16/48 本地钩子含 Canvas 指令；`drawImage`/`CatCalicoCanvas` 最棘手 |
| 道具（毛线球、木板） | `yarn.js`（3,968 B，压缩）；`breed_rest.cjs::drawBoard` | 独立于动物数据 | 木板随德文片段出现；毛线球由宿主共享绘制 |
| 音频/音效 | `Resources/Sounds/` | 不在上游 JS 资产内 | 与当前 `资产边界` 决议一致 |

## 5. 对未决问题的事实输入

- **资产边界（#9，已定分层混合）**：实测支持“核心数据 + 声明式原语 + 具名可选能力”的分层；纯数据能覆盖 2/15 皮肤，必须给 13/15 皮肤一条不靠逐栈手写钩子的路径。绘制类钩子集中在 `paint/face/tailPaint`（panda 8,162、maodie 8,162、上游金毛 paint 15,619、calico 4,740、golden 2,468、silver tailPaint 2,288、longhair paint 1,960、dog paint 3,440、hamster paint 2,203、rabbit paint 2,786 字符），是原语集设计的主战场。
- **性能路线（#10，已定数据直驱）**：新 50 段全部是查表数据，经典 16 段是公式/曲线；通用内核需要覆盖“公式求值 + 帧表读取 + 图元光栅化”，不需要 JS 解释器。
- **编码与包体预算（#15）**：帧表占绝对大头（原始 2.01 MB / 6,787 帧 ≈ 296 B/帧，70 维姿态 float 为主）；若只改编码（float32→量化/压缩），需同时满足黄金回归 `avgMAE ≤ 1.5` 的阈值。尾巴曲线 476 KB。当前 C++ 文本头 4.43 MB 若原样进入发行包会挤占 3.34 MB 的 zip 预算，说明二进制/压缩/分片是必须项而非可选项。
- **转换器（#16）**：上游脚本需在 Node 里执行（`globalThis.window`、`CatCalicoCanvas` 画布 shim、`@napi-rs/canvas` 依赖；上游金毛需独立 `vm` 上下文）。动作数据的导出已由 `export_rest_clips.cjs` 证明可自动化并采样；钩子无法自动跨语言，只能靠指纹家族（`port-manifest.json` / `known_hooks.json`）登记或翻译成原语。
- **钩子原语集（地图 Not yet specified）**：观察到的绘制指令面不算大（路径构造、椭圆/圆弧、二次贝塞尔、填充/描边、线性/径向渐变、`clip`、`save/restore/translate/rotate/scale`、`globalAlpha`）；难点是 4 个钩子用到 `drawImage`、1 个用 `CatCalicoCanvas` 生成离屏像素图案（panda/maodie 的西瓜帽与像素毛色、三花猫花纹等）。原语集能否覆盖它们，需要单独做一次原型验证。

## 6. 方法与复现

- 用 Node v22 加载 `cat.js`、`calico.js`、`golden.js`、`skins.cjs`、`cat_models.cjs`、`breed_rest.cjs`，`globalThis.window = globalThis` 且 `globalThis.CatCalicoCanvas = require('@napi-rs/canvas').createCanvas`（与 `export_animals.cjs` 相同做法）；`animals.js` 放进独立 `vm` 上下文执行。
- 统计口径：动物“数据字段字符数”= 对非函数字段逐个 `JSON.stringify({key:value}).length` 求和；“钩子源码字符数”= `Function.prototype.toString().length`；API 关键词扫描为对钩子源码做标识符子串匹配（1 个钩子可能命中多个关键词，故合计大于 16）。
- `rest_clips_gen.h` 统计：解析 `kRestClips_*` 表项、`kRestFrames` 行数与 `kRestTails` 数值个数，并与 `RestFrame` 结构体大小相乘估算原始字节数。