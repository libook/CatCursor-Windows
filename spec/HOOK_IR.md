# CCIR v1 — 受限钩子原语字节码

本文件是 `SPEC.md §6` 的完整附录，定义 `.ccpack` 中 `HOOK_PROGRAMS` / `HOOK_CODE` 所引用的钩子程序字节码（`CCIR` v1）。参考实现位于 `spec/tools/lib/hook-ir.cjs`（编码/解码/静态校验）与 `hook-compiler.cjs`（受限 JS → CCIR 编译器）；C++/Rust 引擎应各自实现一个等价解释器，而不依赖本 JS 实现。

## 1. 编程模型

- **栈式虚拟机**：操作数栈，值类型只有五种：`N`（f64 标量）、`V`（三维向量 `[x,y,z]`，f64）、`B`（布尔）、`C`（RGBA8，按 `0xRRGGBBAA` 存在 u32，直通 alpha 不预乘）、`G`（渐变句柄，指向本次求值中创建的渐变对象，不是可持久化堆对象）。
- **静态类型与固定局部槽**：局部变量映射到 0..255 的槽位（`LOAD_LOCAL`/`STORE_LOCAL`），同一槽位不得在程序内改变类型。没有数组、堆、字符串、闭包、对象、全局可变状态。
- **有界控制流**：仅允许前向跳转（`JMP`/`JZ`/`JNZ` 目标 `> pc` 且 `< N`），循环由编译器在编译期展开，最大展开 4096 次，程序指令数 ≤ 100,000。`JMP`/`JZ`/`JNZ` 与 `RETURN_*` 执行时操作数栈必须为空；程序最后一条指令必须是 `RETURN_*` 或 `JMP`。
- **确定性步数**：`HOOK_PROGRAMS.stepLimit` 是前向 CFG 上的最坏动态执行步数（普通指令计 1，`JZ`/`JNZ` 取跳转/不跳转两者最大，`RETURN_*` 计 1，`JMP` 计 `1 + steps[target]`）。上限 100,000，且必须 ≥1。
- **确定性**：同一份受限 JS 源码、入口函数与能力注册表编译出的字节码、stepLimit、programHash 必须逐字节一致。helper 函数按调用点内联展开，禁止递归。

### 1.1 受限 JS 子集（参考编译器接受的输入）

- 顶层只能是一个或多个 `function name(params) { ... }`，入口由编译器 `entry` 指定；不接受箭头函数、嵌套函数、`class`、`new`、`while`/`do`/`switch`/`try`/`var`、`===`/`!==`。
- 语句：`const`/`let`、`if`/`else`、`for (let i = <const>; i < <const>; i++|i += <const>)`（循环边界必须编译期常量可求值）、`return`、表达式语句、块。数组字面量、字符串字面量（颜色 `#RRGGBB[AA]` 除外）、对象字面量、闭包均拒绝。
- 参数/全局别名：`ctx`（绘图上下文）、`rig`（骨架向量）、`pose`（姿态字段）、`g`（几何/数学桥与维度常量）、`api`（别名同 `g`）、`coat`（毛色调色板向量），以及数值/向量/颜色/渐变/布尔类型的局部值。helper 函数可带这些值类型的参数并有返回值。
- 表达式：`+ - * / %`、一元 `- !`、比较 `== != < <= > >=`、`&& ||`（两侧均有副作用风险时按短路语义编译）、三元、`++/--`、复合赋值 `+= -=`、成员访问、函数调用。`Math.*` 映射到标量/向量/几何原语；`g.project/smooth/depthAt/back/spine/hp/add/sub/dot/cross/len/nrm/lerp` 映射到几何/向量原语；`ctx` 的绘图表现映射到 `DRAW` 子操作；`ctx.createLinearGradient/createRadialGradient` 与 `addColorStop`、`fillStyle = gradient` 映射到渐变子操作；`cap('capability.id')` 映射到 `CALL_CAP`；`out('pose.xxx', value)` 映射到 `OUTPUT`。
- 编译器不支持的输入、未登记的钩子种类/家族、无法求值的循环边界、类型错误、递归、超步数上限都会 fail-closed 抛出带 `code` 与 `line:col` 的 `HookCompileError`（或转换器诊断），不得静默降级。

## 2. 二进制编码

每个程序是 `HOOK_CODE` 节中的一段连续字节：

```
偏移 0   "CCIR"（4 字节 ASCII）
偏移 4   version u16 = 1
偏移 6   flags   u16 = 0（必须为 0）
偏移 8   instruction[0] … instruction[N-1]
```

末尾不能有多余字节；总长度必须为 `8 + 16*N` 且 `N >= 1`。每条指令固定 16 字节，小端序：

| 偏移 | 类型 | 字段 | 说明 |
|---|---|---|---|
| 0 | u16 | `opcode` | 见 §3 操作码表 |
| 2 | u16 | `flags` | 必须为 0（解码器拒绝非零） |
| 4 | u32 | `operand` | 立即数索引/目标/颜色/输入输出或绘制子操作；未使用时必须为 0 |
| 8 | f64 | `imm` | IEEE-754 双精度标量立即数（`PUSH_NUM` 使用）；未使用时必须为 0 |

`PUSH_RGBA` 把 RGBA8 颜色打包在 `operand`（`R<<24 | G<<16 | B<<8 | A`），`PUSH_BOOL` 使用 `operand` 低 8 位（0/1）。`operand` 的「zero」约束由参考编码器保证；解码器遇到非法操作码/非零 flags/非法 operand 范围时拒绝。

## 3. 核心操作码（57 个）

栈效果写作 `栈顶弹出（自栈顶到栈底） → 压栈`；表中「弹出（自底向顶）」列出语义参数顺序（第一个参数先入栈、位于较深位置）。未列 `imm` 的操作码其 `imm` 必须为 0，未列 `operand` 的必须为 0。

### 3.1 常量 / I/O（10）

| 码 | 名称 | operand | imm | 栈效果 |
|---|---|---|---|---|
| 0x01 | `PUSH_NUM` | 0 | f64 | `→ N` |
| 0x02 | `PUSH_RGBA` | RGBA8 | 0 | `→ C` |
| 0x03 | `PUSH_BOOL` | 0/1 | 0 | `→ B` |
| 0x04 | `LOAD_INPUT` | 输入字段 ID | 0 | `→ 字段类型` |
| 0x05 | `LOAD_LOCAL` | 局部槽 0..255 | 0 | `→ 槽类型`（必须先 STORE） |
| 0x06 | `STORE_LOCAL` | 局部槽 0..255 | 0 | `任意 →`（首次写入确定槽类型，后续不可改变） |
| 0x07 | `RETURN_NUM` | 0 | 0 | `N →`（栈必须为空） |
| 0x08 | `RETURN_VEC` | 0 | 0 | `V →`（栈必须为空） |
| 0x09 | `RETURN_VOID` | 0 | 0 | `→`（栈必须为空） |
| 0x0a | `OUTPUT` | 输出字段 ID | 0 | `N →` 写入 animator 输出槽 |

### 3.2 标量（15）

所有标量运算使用 f64 IEEE-754；除零遵循宿主 IEEE 语义（`x/0` 产生 Inf/NaN，宿主渲染前应做有限性检查，参考解释器保持 IEEE 结果）。

| 码 | 名称 | 栈（自底向顶弹出） | 结果 | 语义 |
|---|---|---|---|---|
| 0x10 | `ADD` | N, N | N | a+b |
| 0x11 | `SUB` | N, N | N | a-b |
| 0x12 | `MUL` | N, N | N | a*b |
| 0x13 | `DIV` | N, N | N | a/b |
| 0x14 | `MOD` | N, N | N | fmod(a,b) |
| 0x15 | `NEG` | N | N | -a |
| 0x16 | `ABS` | N | N | abs(a) |
| 0x17 | `SQRT` | N | N | sqrt(a) |
| 0x18 | `SIN` | N | N | sin(a) |
| 0x19 | `COS` | N | N | cos(a) |
| 0x1a | `ATAN2` | N(y), N(x) | N | atan2(y,x) |
| 0x1b | `FLOOR` | N | N | floor(a) |
| 0x1c | `ROUND` | N | N | **floor(a + 0.5)**（规范统一取整；不用 banker's rounding） |
| 0x1d | `MIN` | N, N | N | min(a,b)（NaN 传播按宿主 min 语义；参考实现 `std::min` 一致） |
| 0x1e | `MAX` | N, N | N | max(a,b) |

### 3.3 比较 / 布尔 / 控制（12）

| 码 | 名称 | 栈（自底向顶） | 结果 | 语义 |
|---|---|---|---|---|
| 0x20 | `LT` | N,N | B | a<b |
| 0x21 | `LE` | N,N | B | a<=b |
| 0x22 | `GT` | N,N | B | a>b |
| 0x23 | `GE` | N,N | B | a>=b |
| 0x24 | `EQ` | N,N | B | a==b |
| 0x25 | `NE` | N,N | B | a!=b |
| 0x26 | `AND` | B,B | B | a&&b（两操作数已求值） |
| 0x27 | `OR` | B,B | B | a||b（两操作数已求值） |
| 0x28 | `NOT` | B | B | !a |
| 0x29 | `JMP` | — | — | pc = operand（前向，栈空） |
| 0x2a | `JZ` | B | — | 弹出 B；为假则 pc = operand，否则 pc+1（栈空） |
| 0x2b | `JNZ` | B | — | 弹出 B；为真则 pc = operand，否则 pc+1（栈空） |

### 3.4 向量（12）

`V` 为三个 f64 分量 `(x,y,z)`；运算逐分量、不归一化输入（除非显式 `VEC_NRM`）。零向量归一化结果约定为 `(0,0,0)`（避免 NaN）。

| 码 | 名称 | 栈（自底向顶） | 结果 | 语义 |
|---|---|---|---|---|
| 0x30 | `MAKE_VEC` | N(x),N(y),N(z) | V | 构造 V |
| 0x31 | `VEC_X` | V | N | x |
| 0x32 | `VEC_Y` | V | N | y |
| 0x33 | `VEC_Z` | V | N | z |
| 0x34 | `VEC_ADD` | V,V | V | a+b 逐分量 |
| 0x35 | `VEC_SUB` | V,V | V | a-b |
| 0x36 | `VEC_MUL` | V,N | V | a*s |
| 0x37 | `VEC_DOT` | V,V | N | 点积 |
| 0x38 | `VEC_CROSS` | V,V | V | 叉积 |
| 0x39 | `VEC_LEN` | V | N | 欧几里得长度 |
| 0x3a | `VEC_NRM` | V | V | 单位化（零向量→0） |
| 0x3b | `VEC_LERP` | V(a),V(b),N(t) | V | a+(b-a)t |

### 3.5 几何 / 骨架桥（6）

| 码 | 名称 | 栈（自底向顶） | 结果 | 语义 |
|---|---|---|---|---|
| 0x40 | `GEO_PROJECT` | V(W 世界空间点) | V(S 屏幕逻辑空间点) | 按当前相机/皮肤缩放与骨架投影到屏幕逻辑空间；同一 `g.project` |
| 0x41 | `GEO_SMOOTH` | N(a),N(b),N(x) | N | 几何/平滑桥 `g.smooth(a,b,x)`；具体公式由参考引擎锁定，引擎间以 L1 对齐 |
| 0x42 | `GEO_DEPTH_AT` | N(x),N(y/z),N(u/v) | N | 深度采样桥 `g.depthAt(a,b,c)`；参考引擎定义并 L1 锁定 |
| 0x43 | `GEO_BACK` | — | V | rig 背向向量（单位） |
| 0x44 | `GEO_SPINE` | N(t) | V | 沿脊柱参数 t∈[0,1] 的世界点 |
| 0x45 | `GEO_HP` | N(a),N(b),N(c) | V | 头部空间点桥 `g.hp(a,b,c)`；参考引擎定义并 L1 锁定 |

几何桥的精确数值定义由参考引擎 `g.*` 实现与 L1 向量固定；引擎间以 L1 容差 ≤1e-4 对齐。

### 3.6 绘制与能力（2）

| 码 | 名称 | operand | 栈效果 | 语义 |
|---|---|---|---|---|
| 0x50 | `DRAW` | 低 8 位为子操作码 | 取决于子操作 | 见表 §4 |
| 0x5f | `CALL_CAP` | 包内 `CAPABILITIES` 节索引（u32，必须 <65535） | `→`（不改变操作数栈） | 调用具名可选能力；参数由当前能力注册表与皮肤参数上下文确定（能力自身不消耗字节码栈） |

`CALL_CAP` 索引在打包时重映射：编译器按全局规范能力注册表（顺序见 `capabilities.cjs`）编号，`build-pack.cjs` 仅保留本次包实际引用的能力并按该顺序压缩，再把每条 `CALL_CAP` 的 operand 改写为包内 `CAPABILITIES` 索引。引擎遇到未在本引擎实现/未在皮肤能力集合中激活的能力调用时必须跳过该次调用并告警，不崩溃；这正是「动物缺动作/缺效果时自然略过」的机制。

## 4. DRAW 子操作（20 个，operand = 子码）

`DRAW` 的 `operand` 低 8 位是下表的 `code`，高位保留必须为 0。路径与状态归属当前绘制上下文；`SAVE`/`RESTORE` 保存并恢复完整状态栈：当前坐标空间（由宿主/原型矩阵提供）、裁剪区、alpha、填充/描边颜色、线宽、渐变填充引用。当前路径不随 save/restore 保存（与 Canvas 2D 一致）。`RESTORE` 栈下溢为宿主错误（参考校验器保证配对，运行时仍应报错或结束时丢弃）。

| 子码 | 名称 | 栈（自底向顶弹出） | 压栈 | 语义 |
|---|---|---|---|---|
| 0 | `SAVE` | — | — | 压入绘图状态 |
| 1 | `RESTORE` | — | — | 弹出绘图状态（含 clip/alpha/线型/填充样式） |
| 2 | `BEGIN_PATH` | — | — | 清空当前路径 |
| 3 | `CLOSE_PATH` | — | — | 闭合当前子路径 |
| 4 | `MOVE_TO` | N(x),N(y) | — | 移动到 |
| 5 | `LINE_TO` | N(x),N(y) | — | 连线到 |
| 6 | `QUAD_TO` | N(cx),N(cy),N(x),N(y) | — | 二次贝塞尔 |
| 7 | `ARC` | N(cx),N(cy),N(r),N(a0),N(a1) | — | 圆弧（弧度，顺时针按正角方向；宿主按 Canvas 语义） |
| 8 | `FILL` | — | — | 以当前填充样式填充当前路径；**非零环绕**规则；对开放子路径**隐式闭合**（与 Canvas `fill()` 一致） |
| 9 | `STROKE` | — | — | 以当前线宽/描边颜色描边 |
| 10 | `FILL_RECT` | N(x),N(y),N(w),N(h) | — | 等价 beginPath+rect+fill（使用当前填充样式） |
| 11 | `CLIP` | — | — | 用当前路径与当前填充规则求交更新裁剪区 |
| 12 | `SET_FILL_RGBA` | C | — | 设置纯色填充（覆盖渐变填充） |
| 13 | `SET_STROKE_RGBA` | C | — | 设置描边颜色 |
| 14 | `SET_LINE_WIDTH` | N | — | 设置线宽（S 空间坐标） |
| 15 | `SET_ALPHA` | N | — | 设置全局 alpha 乘子（钳制到 [0,1]；与当前颜色 alpha 相乘） |
| 16 | `GRAD_LINEAR` | N(x0),N(y0),N(x1),N(y1) | G | 创建线性渐变（当前坐标空间） |
| 17 | `GRAD_RADIAL` | N(x0),N(y0),N(r0),N(x1),N(y1),N(r1) | G | 创建径向渐变（焦点圆→外圆；r 必须 ≥0，退化时按 Canvas 语义） |
| 18 | `GRAD_ADD_STOP` | G,N(t),C | — | 追加渐变色标，offset t 钳制到 [0,1] 并保持追加顺序；重复 offset 保持插入顺序 |
| 19 | `SET_FILL_GRAD` | G | — | 设置填充为渐变句柄（覆盖纯色填充） |

渐变句柄 `G` 生命周期仅限当前程序调用；`GRAD_ADD_STOP` 与 `SET_FILL_GRAD` 之间不得跨程序保存。渐变求值遵循 Canvas 2D 线性/径向公式与 RGBA8 色标、直通 alpha 插值后与当前 alpha 相乘；不同引擎的通道插值取整必须遵循 §6.2 统一取整。

## 5. 字段表

### 5.1 输入字段（`LOAD_INPUT` 的稳定 wire ID）

- **上下文/毛色**：`ctx.globalAlpha` (N)；`coat.{fur,rim,light,pink,nose,cream,back,tip,ear,stripe,eye,lid,pupil,mouth}` (C)。颜色由包的 `SPECS.coats` 与皮肤调色板提供，不是硬编码。
- **rig 向量** (V)：`rig.head/pelvis/chest/spine/headAxisX/headAxisY/headAxisZ`；`rig.leg{FL,FR,BL,BR}.{foot,knee,paw}`；`rig.ear{L,R}.{tip,base}`；`rig.tail{0,3,6,12}`。
- **维度/常量** (N)：`g.DIM_{skullX,skullY,skullZ,tailN,tailLen,tailR0,tailR1}`、`g.SE`、`g.CE`、`g.TAU`、`rig.scale`。
- **姿态数值字段** (N)：`pose.root.{x,y,z,yaw,pitch,roll}`、`pose.head.{x,y,z,yaw,pitch,roll}`、`pose.pelvis.y`、`pose.chest.y`、`pose.ear{L,R}.{pitch,splay}`、`pose.tail.{lift,side,curlUp,curlSide,wave,phase,ground}`、`pose.eyes.open`、`pose.leg{FL,FR,BL,BR}.{x,y,z,curl}`。这些输入是**当前姿态的原始/前序值**（钩子执行前的快照），钩子通过 `OUTPUT` 写回结果，禁止原地依赖执行顺序的未定义读写。

完整 ID 数值是规范的 wire 标识，见 `hook-ir.cjs` `INPUT_FIELDS` 中按插入顺序分配的 1..N ID；本文件随实现补全数值表后由测试锁定，改变顺序即破坏兼容性。

### 5.2 输出字段（`OUTPUT` 的稳定 wire ID）

`pose.{root.{x,y,z,yaw,pitch,roll},head.{x,y,z,yaw,pitch,roll},chest.y,pelvis.y,ear{L,R}.{pitch,splay},tail.{lift,side,curlUp,curlSide,wave,phase,ground},eyes.open,rab.tip,rab.nose}`，均为 N。`pose.rab.{tip,nose}` 是兔子类专属输出，其他动物不读取（即使程序写入也被忽略）。

## 6. 坐标、取整与数值约定

1. **空间**：S 为屏幕逻辑空间（像素单位，原点左上，y 向下）；W 为骨架世界空间；H 为头部局部空间；D 为表面/纹理/采样参数空间。`ctx.*` 绘制参数与路径点一律在 **S 空间**；`g.project(W)→S` 用于把骨架点投到屏幕；`g.hp(...)` 在 H 空间构造点，再由投影/宿主绘制使用。`rig.*` 向量在 W 空间。`g.*` 维度常量是皮肤级 f64。
2. **取整**：规范统一采用 `floor(x + 0.5)`（`ROUND` 与写到 RGBA8/栅格像素时的量化）；不得使用银行家舍入或依赖语言的 `round` 实现差异。颜色通道插值后先 clamp 到 [0,1]，再 `floor(v*255 + 0.5)`。
3. **颜色**：`C` 在字节码与状态中为 RGBA8 非预乘（straight alpha）；`SET_ALPHA` 与颜色自带 alpha 以及 `ctx.globalAlpha` 的合成规则为乘法，最终覆盖绘制时再按 Canvas 语义预乘到渲染缓冲（L2 黄金以预乘 RGBA8 比较）。
4. **填充**：非零环绕；`FILL` 对开放子路径隐式闭合。`FILL_RECT` 与 `BEGIN_PATH`+矩形路径+`FILL` 等价。
5. **描边**：`STROKE` 使用当前线宽、描边颜色、全局 alpha；线帽/连接为默认 `butt`/`miter`（v1 不支持修改）。
6. **裁剪**：`CLIP` 与当前裁剪区取交；`SAVE`/`RESTORE` 恢复裁剪、alpha、填充/描边样式、线宽。
7. **渐变**：线性/径向均按 Canvas 2D 语义，色标 offset 钳制 [0,1]，重复 offset 保持插入顺序；v1 不支持渐变描边。
8. **错误**：非法字节码/栈失衡/越界操作数在加载或校验阶段 fail-closed；运行时栈下溢、`RESTORE` 空栈、零除等按 IEEE/宿主错误处理，不得静默产生非确定结果。
9. **不包含**：`drawImage`/像素缓冲/读回、钩子主上下文变换、渐变描边、虚线、阴影、文字、even-odd 填充规则。

## 7. 验证与参考资产

- `spec/tests/hook-compiler.test.cjs` 覆盖：57/20 操作码表与二进制确定性、非法流/类型/跳转/栈校验、golden_shaded.paint 与 rabbit.pose/ears 编译与内联、径向渐变、未支持语法/递归/类型/无界循环/超步数 fail-closed、转换器 golden+rabbit 包与清单哈希校验。
- `spec/tools/lib/hook-lowerings.cjs` 为 11 个钩子家族提供 canonical 受限 JS 源码（当前共 45 个程序），每个程序编译后写入包的 `HOOK_CODE`；`spec/generated/golden-rabbit.hook-coverage.json` 记录本切片 2 款皮肤/7 个钩子的模式、能力、哈希与步数。
- 所有程序必须满足 `HOOK_PROGRAMS.stepLimit` 与 `validateProgramBuffer` 约束；validator 校验 `HOOK_CODE` 的 `CCIR` v1 头、`8+16N` 对齐与清单中的 `programHash` 一致性。
