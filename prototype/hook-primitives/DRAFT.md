# 钩子原语集草案 v0（#19 原型）

- 日期：2026-12-30
- 状态：**一次性原型，不是规范定稿，不包含生产实现**
- 回答的问题：钩子原语集的最小集合是什么？能不能覆盖现有 11 个钩子家族？坐标空间与参数语义怎么定？像素级 `drawImage`/离屏画布怎么处理？每栈要付多少体积与性能代价？
- 配套样例：`golden-paint.prims.md`、`rabbit-pose-ears.prims.md`、`silver-tail-paint.capability.md`、`capability-matrix.json`

## 0. 结论速览

1. **钩子分两层：核心受限原语程序 + 具名可选能力（`cap.call`）**。核心原语覆盖数值/姿态/矢量几何/路径绘制；无法用核心绘制原语低成本表达的像素级毛色效果登记为具名可选能力，缺失时跳过该次调用并告警，不阻止加载。
2. **15 款皮肤的保真度分级**：8 款只靠核心原语即可完整渲染（black、orange、golden、dog、pug、dachshund、hamster、rabbit）；4 款需要 1 个整绘制能力（calico、panda、maodie、retriever）；3 款需要共享的像素叠加能力（silver 需 3 个，devon/longhair 各需 2 个）。
3. **能力共 6 个**：`cc.raster.coat-calico.v1`、`cc.raster.coat-mask.v1`、`cc.raster.fur-shade.v1`、`cc.raster.leg-shade.v1`、`cc.raster.ear-lining.v1`、`cc.raster.tail-material.v1`。其中两个被 silver、devon、longhair 共用，其余各服务 1 个家族。
4. **核心原语约 50 余个 op，归为 5 组**：标量/向量/控制、Rig 查询与几何内置、姿态/骨架输出、路径与绘制、`cap.call`。其中绘制操作基本是现有 DrawSink 20 op 的子集（C++/Rust 都已实现），新增成本主要在一个**无堆分配、有界循环、静态类型**的受限求值器。
5. **不是无循环的纯节点图，也不是通用 JS VM**：11 个家族的钩子包含定长循环、条件、固定长度数组和少量排序；要覆盖它们必须允许受限控制流。另一方面，无动态类型、无字符串、无闭包、无递归、无堆分配、循环上限与步数上限在转换期静态可算。
6. **像素级效果不放进核心**：它们需要逐像素写缓冲、读回、卷积或引擎内部椭球深度表面列表，并且性能占比高（例如 panda/maodie 每帧约 880×840 采样面），交给解释器不现实。核心只保留屏幕坐标系里的路径/填充/描边/渐变/clip。
7. **代价粗估**：每栈新增求值器 + 绑定约 1–1.5k 行（不含已有 DrawSink/Canvas 适配）；典型矢量钩子每帧求值增量 <0.05ms 量级（相对 16.6ms 帧预算）；6 个能力如全部原生实现约 600–700 行 C++ 量级，且一次实现复用到所有皮肤；未实现的能力调用退化为跳过。

---

## 1. 范围与判定标准

要覆盖的钩子位（与 `animal_hooks.h` / `animal_hooks.rs` 的 10 个 `HK_*` 一致）：

| 钩子 | 输入 | 输出 | 现状 |
|---|---|---|---|
| `pose` | 原始 `Pose`、`AnimalSpec` | 修改后的 `Pose`（含扩展字段） | 纯数值 |
| `ears` | `side`、`ear` 姿态、`hi`、`spec` | `HookEar[]`（头空间） | 纯数值/几何 |
| `skull` | `Pose`、`spec` | 头空间椭球列表 | 纯数值/几何 |
| `lumps` | `Skeleton`、`Pose`、`spec` | 世界空间毛团列表 | 纯数值/几何 |
| `tailShape` | 可写 `Skeleton.tail`、`Pose`、`spec` | 修改尾椎点 | 纯数值/几何 |
| `tailRadius` | `u`、`spec` | `f64` | 纯数值 |
| `paint` | `RigEngine`、`DrawSink`、`Pose`、`hi` | 绘制命令 | 矢量 / 像素混合 |
| `tailPaint` | 同上 | 绘制命令 | 像素（当前仅 silver） |
| `face` | 同上 + 脸部采样参数 `F` | 绘制命令 | 矢量 |
| `faceUnder` | 同 `face` | 绘制命令 | 当前 15 款未使用 |

判定标准（来自 #8–#12 已有决议）：

- 同一份钩子程序能被 JS、C++、Rust 的独立引擎执行并得到同一结果；
- 不引入任意 JS 或通用字节码 VM；
- 新动物只要用已有原语/能力组合，就不改引擎；
- 缺原语/能力时自然跳过，不阻止加载。

## 2. 执行模型

不是直接解释 JS 函数，也不是把绘制拆成静态场景节点。钩子被转换成一个**受限原语程序**：

- 值类型只有：`f64`、`bool`、`vec3`、`color`（RGBA8）、`proj{x,y,depth}`、`surfel{u,v,f,ok}`，以及固定容量数组（标量/向量/输出记录）。
- 常量池只存 `f64`；所有算术用 IEEE-754 binary64，逐项对齐现有 C++/Rust 的 JS 语义。
- 无堆分配、无字符串、无对象字典、无闭包、无递归、无动态派发；局部数组容量在转换期确定。
- 控制流只有 `if/else`、`repeat`（上限由常量或数组容量静态确定）、`break/continue` 和 `sort_small`（≤32 项稳定排序）。
- 程序有最大步数上限（建议初始 100,000 步/钩子/帧，由校验器检查），避免死循环或病态资产拖垮引擎。
- 校验器在转换期计算：类型、数组边界、循环上限、最坏步数、引用的能力 ID 列表；资产加载时**不因未知能力 ID 拒绝加载**（沿 #11 决议：旧引擎跳过并告警）。
- 钩子执行顺序沿用现有 `RigEngine`：`pose` → 骨架求解 → `tailShape` → `ears`/`skull`/`lumps` → 绘制（`paint` → `tailPaint` → `face`/`faceUnder`）。跨钩子传值只能通过 `Pose` 的具名扩展字段（如兔子的 `earL.fold`/`rabTip`、德文的 `devonTailRelaxed`）或规范的姿态/骨架输出，不得依赖未声明内部状态。

程序编码（op 宽度、常量池、校验段）留给 #15 定；本草案用可读 SSA 伪码表示。

## 3. 原语清单

### 3.1 标量、向量与控制

| 组 | 原语 | 语义/备注 |
|---|---|---|
| 常量/取数 | `const.f64`、`get_input(field)`、`get_spec(field)` | 输入/规格字段用稳定字段 ID 寻址 |
| 算术 | `add`、`sub`、`mul`、`div`、`neg`、`abs`、`floor`、`ceil`、`round`、`sqrt`、`pow`、`min`、`max`、`clamp`、`lerp`、`smoothstep`、`hypot` | `round(x)=floor(x+0.5)`（JS `Math.round` 语义）；`smoothstep(x,a,b)` 对应 `rig.smooth`/`ss` |
| 三角 | `sin`、`cos`、`atan2`、常量 `PI`/`TAU`/`DEG` | 弧度；`DEG=PI/180` |
| 比较/选择 | `lt/le/gt/ge/eq/ne`、`and/or/not`、`select(c,a,b)` | 无短路副作用；条件编译成跳转 |
| 向量 | `vec3`、`v.add/sub/scale`、`v.dot/cross/norm/lerp`、`vec3.get(axis)` | 轴分量访问；`norm` 的零向量回退与现有实现一致 |
| 存储 | `local`（SSA 绑定）、`array.new(cap)`、`array.get/set`、`array.len` | 容量静态 |
| 控制 | `if/else`、`repeat(bound)`、`sort_small(records,key)` | 全部有界；`sort_small` 稳定排序，≤32 项 |

### 3.2 Rig 查询与几何内置

这些不是物种专属逻辑，而是三端引擎已有的通用几何；转换器只调用它们，不内联算法。

| 原语 | 返回值 | 说明 | 现有来源 |
|---|---|---|---|
| `rig.project(p:vec3)` | `proj` | 世界坐标 → 屏幕坐标 + 深度 | 三端已有 |
| `rig.depth_at(x,y,mask)` | `f64` | 查询该屏幕点的前表面深度；`mask` 为部件掩码（0=全部，`1<<part` 为部件 ID：0 身体、1–4 四腿、5 尾、6 头骨、7/8 耳） | `E.hq`，三端已有 |
| `rig.hp(x,y,z)` | `vec3` | 头空间 → 世界坐标 | `sk.hp`，三端已有 |
| `rig.qbez(a,b,c,t)` / `rig.spine(t)` | `vec3` | 二次贝塞尔 / 躯干脊柱曲线 | 三端已有 |
| `rig.tail(i)`、`rig.tail_n`、`rig.tr(i)`、`rig.back()` | `vec3`/`f64`/`i32` | 尾椎、尾长、默认尾半径、背向 | 三端已有 |
| `rig.sampler(az,el,margin=0.3)` | `sampler` | 表面/脸部采样器（JS `rig.decal`/`g.decal` 在现有 C++ 移植中即此物；眼睛/鼻/嘴/金渐层花斑/新猫额纹都用它） | `FaceSampler`/`makeSampler`，三端已有 |
| `rig.decal(az,el,margin=0.4)` | `sampler` | 头部椭球表面贴花采样器（小动物 `face` 钩子用） | `makeDecal`，C++/Rust 已有 |
| `rig.sample(sampler,u,v)` | `surfel{u,v,f,ok}` | `f` 为朝向因子，`ok` 为未被遮挡且朝前 | 三端已有 |
| `geom.basis(center,a0,a1,a2)` | `basis` | 椭球投影基；带 `basis.at(x,y,z)`、`basis.rim(ang)`、`basis.q`、`basis.depth` | C++ `makeBasis` / JS `iq` |
| `path.capsule(p0,r0,p1,r1)` | 追加路径 | 两圆胶囊轮廓（`moveTo/arc/closePath` 组合） | C++ `capsulePath` / JS `HA` |
| `path.head_lump(cx,cy,cz,rx,ry,rz,n=40)` | 追加路径 | 头空间椭球轮廓多边形 | C++ `headLumpPath` / JS `lump` |
| `geom.cap_fill(basis,dir,cut,color,y=24)` | 绘制 | 椭球被平面切割后的可见帽面填充 | C++ `capFill` / JS `tA` |
| `cap.call(id, args...)` | 无 | 调用具名可选能力；缺失时跳过 | 本草案新增 |

### 3.3 姿态与骨架输出

| 原语 | 说明 |
|---|---|
| `set_pose(channel, f64)` | 写 `Pose` 字段（70 个通道 + 具名扩展：`rabTip`、`rabNose`、`earL.fold/floor/g`、`devonTailRelaxed`、`hamster.cheek` 等；字段 ID 稳定编号） |
| `emit_ear(side, x,y,z, a,b, hw,hh,th)` | 追加 `HookEar`；顺序即资产声明顺序（兔子需要 tip-first 时由程序倒序发射或 `emit_ear` 支持逆序写） |
| `emit_skull(group, x,y,z, rx,ry,rz)` | 追加头空间颅骨椭球；`group` 0..3 |
| `emit_lump(group, px,py,pz, r, free)` | 追加世界空间毛团；`free` 为当前 `HookLump.free` |
| `set_tail_point(i, vec3)` | 仅 `tailShape` 钩子可用，写 `Skeleton.tail[i]` |
| `return_f64(x)` | 仅 `tailRadius` 钩子；由程序返回 |

### 3.4 路径与绘制

核心绘制操作基本是现有 `DrawSink` 的子集，三端渲染层已有对应语义：

| 组 | 原语 | 说明 |
|---|---|---|
| 状态 | `save`、`restore` | 保存/恢复 paint、stroke、alpha、lineWidth、lineCap/Join、clip、当前路径状态；与 Canvas `save/restore` 一致 |
| 状态 | `set_fill(color)`、`set_stroke(color)`、`set_alpha(f64)`、`get_alpha()`、`set_line_width(f64)`、`set_line_cap(butt\|round)`、`set_line_join(miter\|round)` | 默认值：fill/stroke 不透明黑、alpha=1、lw=1、butt、miter |
| 渐变 | `set_fill_linear(x0,y0,x1,y1,stops)`、`set_fill_radial(fx,fy,r0,cx,cy,r1,stops)` | `stops=[(t:0..1,color)]`；径向支持焦点与圆心分离（longhair 使用）；渐变坐标在屏幕逻辑空间，颜色带 alpha |
| 路径 | `begin_path`、`move_to`、`line_to`、`quad_to`、`cubic_to`、`arc(cx,cy,r,a0,a1,ccw)`、`close_path` | 一条路径可含多个子路径；与 Canvas 2D 同语义：首个 `lineTo` 无 `moveTo` 时等价于在该点开子路径；`fill` 隐式闭合开放子路径，非零环绕规则 |
| 路径/绘制 | `fill()`、`stroke()`、`clip()`、`fill_rect(x,y,w,h)` | `clip()` 与当前 clip 求交，随 `save/restore` 栈恢复；`fillRect` 使用当前填充（纯色或渐变）与 alpha |
| 能力 | `cap.call(id, args...)` | 见第 5 节；核心不暴露 `drawImage`/像素缓冲/`getImageData` |

**不在 v1 核心内**：`drawImage`、离屏画布、`createImageData`/`getImageData`/`putImageData`、`globalCompositeOperation`、阴影、文字、`lineDash`、变换矩阵（当前 48 个钩子均未对 ctx 使用 `translate/rotate/scale/transform`；引擎 DrawSink 的变换 op 保留给宿主使用）、`evenodd` 填充规则。

### 3.5 原语数量汇总

- 标量/向量/存储/控制：约 35 个 op（含比较与跳转）
- Rig 查询与几何内置：13 个
- 姿态/骨架输出：6 个
- 路径/绘制：约 20 个（其中 16 个直接对应 DrawSink 已有 op）
- 能力调用：1 个

合计约 55–60 个原语；其中真正新增的机制只有**有界求值器**与**`cap.call`**，其余绝大多数语义在三端已有实现。

## 4. 坐标空间与参数语义

### 4.1 四个空间

| 空间 | 定义 | 使用者 |
|---|---|---|
| 屏幕逻辑空间 S | 原点在逻辑画布左上，x 向右、y 向下，单位逻辑像素；宿主缩放/平移在钩子之外施加 | 所有路径命令、`fillRect`、`sampler` 输出的 `u,v`、渐变坐标 |
| 骨架世界空间 W | 与 `solveSkeleton` 一致；`project(x,y,z) = { x, z*SE - y*CE, depth = z*CE + y*SE }`，`SE=sin(elevation)`、`CE=cos(elevation)`；`depth` 越大越靠前 | `Skeleton` 字段、`hp`、`project`、`depth_at`、`emit_lump`、`emit_ear` 的世界位置 |
| 头部空间 H | 原点 `sk.head`，三轴 `sk.hx/sk.hy/sk.hz`；`hp(x,y,z) = head + hx*x + hy*y + hz*z` | skull/ears 输出、`hp`、头空间毛色/斑纹 |
| 表面/采样参数空间 D | `rig.sampler(az,el,margin)`（C++ `makeSampler`/`FaceSampler`）与 `rig.decal(az,el,margin)`（C++ `makeDecal`）的输入 `(a,b)` 为贴花/表面局部偏移；输出 `u,v` 是屏幕逻辑坐标，`f` 为朝向因子，`ok=false` 表示背面或被遮挡 | `paint`/`face` 的贴花、鼻子、眼睛、斑纹 |

### 4.2 语义约定

- 浮点：所有中间计算用 binary64；以 JS 行为为准的细节明确固定：`round=floor(x+0.5)`、`smoothstep` 在 `a>b` 时也按 JS 的线性归一化（`t=clamp((x-a)/(b-a))`），`pow` 按 `Math.pow` 语义处理负数底数（只在整数指数时有效）。转换器与校验器必须拒绝或显式改写依赖 JS 隐式转换/`NaN` 产生分支的程序。
- 颜色：`color` 为 RGBA8（直通 alpha）；`#RRGGBBAA` 解码为 `r,g,b,a`；`globalAlpha` 在填充/描边时乘到颜色 alpha 上；渐变停靠点的 alpha 参与插值。
- 路径：与 HTML Canvas 2D 路径模型对齐；`arc` 参数同 Canvas（弧度、`ccw` 布尔）；`stroke` 使用 `lineWidth`、`cap`、`join`；当前钩子只用到 `butt/round` cap 与默认 miter/round join，规范保留这两个 cap 与 `miter/round` join。
- 裁剪：`clip()` 使用当前路径非零环绕区域，与已有 clip 求交；`save/restore` 恢复 clip，`begin_path` 后路径清空但 clip 不变（与 Canvas 一致）。
- 渐变：`set_fill_radial` 的 `f=(fx,fy)` 是渐变焦点圆 `r0`，`c=(cx,cy)` 是外圆圆心 `r1`；`r0<r1`，停靠点按 `t` 线性插值；渐变坐标不作当前变换（钩子不使用 ctx 变换）。
- 质量参数：`hi` 是布尔值，仅用于资产内部选择采样密度（如兔子耳朵 12 段/7 段、calico 步长 .65/1.05）；不得依赖宿主分辨率或平台。
- 采样器：`az/el` 为头部方位角/仰角（弧度）；`margin` 为遮挡容差，默认值与现有 `makeSampler` 0.3、`makeDecal` 0.4 一致；`ok` 规则与现有实现完全一致，不重新定义。

### 4.3 钩子参数表

| 参数 | 类型 | 出现处 | 说明 |
|---|---|---|---|
| `side` | `f64` (+1/-1) | `ears` | 左右耳 |
| `ear` | 记录 | `ears` | `pitch/splay/fold/floor/g` 等，读取当前 `Pose::Ear` |
| `hi` | `bool` | `ears`/`paint` 等 | 与现有 `RigEngine::hi` 同义 |
| `F` | `f64` | `face` | 现有脸部采样缩放因子，语义沿用 `FaceSampler` |
| `pose` | 结构 | 所有钩子 | 只读；`pose` 钩子对自身字段可读写（与现有 `Pose&` 参数顺序一致） |
| `spec` | 结构 | 所有钩子 | 尺寸、颜色、`headScale` 等 `AnimalSpec` 字段 |
| `quality` | `{hi}` | 所有绘制钩子 | 当前仅包含 `hi` |

## 5. 难点覆盖：`drawImage` 与离屏画布

### 5.1 盘点结果

当前 15 款皮肤里，像素缓冲/离屏画布/`drawImage` 的实际使用点如下（含被钩子调用的共享 helper，不只是钩子函数体）：

| 皮肤/家族 | 位置 | 机制 | 处理 |
|---|---|---|---|
| calico | `calico.js` `paint` | 按 `step=.65/1.05` 对包围盒逐像素调 `depthAt`，用头部/身体/尾 3D 函数算三花颜色，写 `ImageData` 后 `drawImage` 放大贴回 | `cc.raster.coat-calico.v1`（整 `paint`） |
| panda、maodie | `panda`/`maodie` `paint` | 遍历引擎椭球表面列表 `api.surfaces(...)`，在 `S=4`、`W=880,H=840` 的深度/部件缓冲上做深度测试，再逐像素按头/肩/腿局部坐标算熊猫/猫蝶毛色，最后 `drawImage` | `cc.raster.coat-mask.v1`（整 `paint`，参数 `theme=panda\|maodie`） |
| retriever（canine_upstream） | `animals.js` `paint` | 15.6 KB 压缩 JS：离屏 `OffscreenCanvas` + `ImageData` + 方向卷积模糊 + 硬光合成 `drawImage`，叠加矢量毛色层 | `cc.raster.fur-shade.v1`（整 `paint`） |
| silver、devon、longhair | `cat_models.cjs` `shadeLegs`（三款 `paint` 内调用） | 生成 2× 腿阴影 alpha 图：每像素对多组 `depthAt` 掩码比较，平滑后写 `ImageData` → `drawImage` | `cc.raster.leg-shade.v1`（`paint` 中一次 `cap.call`） |
| silver、devon、longhair | `cat_models.cjs` `earLining`（三款 `paint` 内调用） | 先在 2× 离屏画布画耳内衬渐变路径，再 `getImageData` 逐像素乘遮挡 alpha，写回并 `drawImage` | `cc.raster.ear-lining.v1`（`paint` 中每侧耳一次 `cap.call`） |
| silver | `cat_models.cjs` `silverTailPaint`（`tailPaint`） | 2× 尾部包围盒逐像素求最近尾段距离/半径/深度，检查 `depthAt(..., 1<<TAIL)` 遮挡，生成沿线渐变图并 `drawImage` | `cc.raster.tail-material.v1`（整 `tailPaint`） |

`golden_shaded`、`canine`（dog/pug/dachshund）、`hamster`、`rabbit` 的绘制钩子没有像素缓冲使用，全部是纯矢量绘制。

### 5.2 为什么这些不放进核心原语

1. **引擎内部数据**：panda/maodie 直接依赖引擎的椭球表面投影参数列表（`part,cx,cy,xx,yy,a,b,c,dx,dy,dd`）和部件 ID 栅格；`leg-shade`/`ear-lining`/`tail-material` 也直接依赖 `depthAt` 的部件掩码。这些是渲染器内部布局，不是稳定图形原语。
2. **逐像素控制流与读回**：calico、panda/maodie、tail-material 是逐像素循环；ear-lining 需要从离屏画布读回像素再改 alpha；retriever 还要离屏卷积与 `hard-light` 合成。把它们抽象进核心，等于把像素缓冲、读回、混合模式、卷积全部变成跨栈必实现原语。
3. **性能**：panda/maodie 每帧在约 74 万采样点上做深度/毛色计算；calico/retriever 也是几十万像素量级。原生代码已是重头，若在受限解释器里逐像素执行会放大一个数量级以上，违反“接近手写引擎”的目标。
4. **最小性**：这些效果只服务 7 款皮肤中的部分绘制层；核心保持“屏幕空间路径 + 填充/描边/渐变”可让没有能力的引擎仍然正确渲染其余全部钩子。

### 5.3 能力机制与缺失行为

- 资产可在任意钩子程序里写 `cap.call(id, args...)`；转换期扫描出 `requires` 列表随资产发布。
- 引擎维护能力表 `{id -> 原生处理函数}`；**未知 ID 不导致加载失败**；执行到缺失能力时跳过该次调用并每秒最多告警一次（同一资产+ID 只提示一次）。
- 能力处理函数只向当前 `DrawSink` 绘制，遵守当前 clip/alpha/状态；不得改写解释器寄存器、姿态或骨架。调用参数由资产给出（数值/颜色/枚举/耳朵配置记录），具体签名在能力规范里单独定版。
- 缺失影响（均在现有渲染流程内验证：基础毛色在调用 `paint` 前已填充并有轮廓裁剪，`tailPaint` 也在尾部裁剪内调用，因此跳过是安全的）：
  - 整 `paint` 被跳过：该皮肤显示基础毛色 + 轮廓 + 核心钩子画出的耳朵形状/脸/颅骨/毛团；
  - `paint` 里的 `leg-shade`/`ear-lining` 被跳过：仅缺腿阴影/耳内衬，其余渐变、脸颊光、额纹、肩斑、卷毛、颈毛、尾纹仍正常；
  - `tail-material` 被跳过：尾巴回到基础毛色。

### 5.4 能力清单（6 个）

| ID（draft） | 粒度 | 服务皮肤 | 缺失表现 | 现有原生实现量参考（C++） |
|---|---|---|---|---|
| `cc.raster.coat-calico.v1` | 整 `paint` | calico | 无三花斑块，保留基础毛色 | `CalicoHooks::paint` + 颜色函数约 80 行 |
| `cc.raster.coat-mask.v1` | 整 `paint`，`theme` 参数化 | panda、maodie | 无熊猫/猫蝶毛色块 | `PandaHooks::paint` 约 110 行（两主题共用） |
| `cc.raster.fur-shade.v1` | 整 `paint` | retriever | 无金毛像素毛流/阴影层 | `RetrieverExactHooks::paint` 约 270 行（含其矢量层） |
| `cc.raster.leg-shade.v1` | `paint` 内调用 | silver、devon、longhair | 无腿部深度阴影 | `ncShadeLegs` 约 57 行 |
| `cc.raster.ear-lining.v1` | `paint` 内每侧调用 | silver、devon、longhair | 无耳内衬渐变与遮挡衰减 | `ncEarLining` 约 91 行 |
| `cc.raster.tail-material.v1` | 整 `tailPaint` | silver | 跳过 tailPaint，尾巴为基础毛色 | `ncTailPaint` 约 45 行 |

## 6. 覆盖矩阵（11 个钩子家族 + standard 默认路径 / 15 款皮肤）

| 家族（皮肤） | 钩子 → 判定 | 说明 |
|---|---|---|
| `standard`（black、orange） | 默认核心渲染，无钩子 | 不依赖任何条件 |
| `golden_shaded`（golden） | `paint` → 核心 | 线性渐变 + 径向渐变 + 深度可见性 + decal 多边形 |
| `canine`（dog、pug、dachshund） | `pose`、`ears`、`skull`、`paint` → 核心 | `paint` 是 3.4 KB JS / 约 360 行 C++ 的矢量 blob 绘制；原语可表达，转换器工作量最大的一档 |
| `hamster`（hamster） | `pose`、`ears`、`skull`、`paint`、`face` → 核心 | 几何内置（basis/capsule/head_lump/cap_fill）覆盖 |
| `rabbit`（rabbit） | `pose`、`ears`、`skull`、`lumps`、`paint`、`face` → 核心 | 同上；耳朵链需循环/数组/倒序 |
| `calico`（calico） | `paint` → `cc.raster.coat-calico.v1` | — |
| `panda`（panda） | `ears`、`skull`、`face` → 核心；`paint` → `cc.raster.coat-mask.v1` | 脸部 3.6 KB JS 走核心矢量原语（含循环与 FaceSampler） |
| `maodie`（maodie） | `ears`、`face` → 核心；`paint` → `cc.raster.coat-mask.v1` | 与 panda 共用能力，`theme` 参数区分 |
| `canine_upstream`（retriever） | `pose`、`ears`、`skull`、`lumps` → 核心；`paint` → `cc.raster.fur-shade.v1` | 上游金毛 15.6 KB 像素毛色管线走能力 |
| `silver`（silver） | `pose`、`ears`、`face` → 核心；`paint` → 核心 + `leg-shade`、`ear-lining`；`tailPaint` → `tail-material` | `paint` 的 shading/cheekLight 走核心 |
| `devon`（devon） | `pose`、`ears`、`face`、`tailShape` → 核心；`paint` → 核心 + `leg-shade`、`ear-lining` | `tailShape` 写尾椎点（703 字符 JS） |
| `longhair`（longhair） | `pose`、`ears`、`face`、`lumps`、`tailRadius` → 核心；`paint` → 核心 + `leg-shade`、`ear-lining` | `tailRadius` 为单表达式；`tailShape` 无 |

汇总：

- **只靠核心原语完整渲染**：8 / 15 款皮肤（black、orange、golden、dog、pug、dachshund、hamster、rabbit）。
- **需 1 个能力**：4 / 15（calico、panda、maodie、retriever）。
- **需共享叠加能力**：3 / 15（silver、devon、longhair）；silver 额外需 `tail-material`。
- **全部 15 款保真所需能力**：6 个，其中 2 个被 3 款皮肤共用。

## 7. 样例验证（摘要，全文见配套文件）

### 7.1 金渐层 `paint` → 核心原语（`golden-paint.prims.md`）

- 覆盖的 JS 特性：局部闭包 `shade/wash`（转换器内联）、`project`、`depthAt`、`smooth`、`fillRect`、`createLinearGradient`、`createRadialGradient`、`globalAlpha` 读写、`sampler` 采样器、18 点循环多边形 `fill`。
- 结论：**100% 核心原语**，不需要能力；证明渐变、alpha、表面采样、闭包内联、有界循环都能自然落到原语上。注意 `wash` 覆盖 `globalAlpha` 且不逐次恢复，转换器必须保留 JS 的捕获/覆盖顺序。
- 转换成本：低。函数体 2.5 KB，依赖 2 个局部 helper 与 `coat/g` 字段；唯一要注意的是保持“无 `moveTo` 的首次 `lineTo`”与 `globalAlpha` 恢复语义。

### 7.2 兔子 `pose` + `ears` → 核心原语（`rabbit-pose-ears.prims.md`）

- `pose`：约 20 个 `set_pose`，依赖算术、`smoothstep`、`clamp`、`atan2`、`hypot`、`min/max`；写出 `rabTip`、`earL.fold`/`earR.fold` 供后续求解与 `ears` 读取。
- `ears`：`repeat` 循环 13 次（`hi ? 12 : 7` 决定步数），维护 `vec3 q` 与 `HookEar` 数组，最后倒序发射（tip first）。
- 结论：**100% 核心原语**；证明姿态修改、扩展字段传值、有界循环与输出数组可覆盖纯数值钩子，无需能力。
- 说明：兔子 `paint`/`face` 同样只用矢量路径 + 几何内置（`basis`/`cap_fill`/`capsule`/`head_lump`/`sampler`），未单独展开全文。

### 7.3 银渐层 `tailPaint` → 具名能力（`silver-tail-paint.capability.md`）

- JS 为 2× 尾部包围盒逐像素循环（最近尾段距离/半径/深度 + `depthAt` 掩码 + 沿线渐变），写 `ImageData` 后 `drawImage`。
- 结论：**0% 核心原语，整钩子走 `cc.raster.tail-material.v1`**；缺失时跳过 `tailPaint`。给出 `cap.call` 声明示例与缺失降级说明。

### 7.4 其余硬茬

- **dog/canine `paint`**：纯矢量，无像素缓冲，原语集合可覆盖；转换器需要内联 `cat.js` 的 blob/椭圆 helper（`HA/eq/cq` 等），属于“表达力够、转换器工程量大”，列入 v1 之后的第一优先降级对象；在转换器就绪前可登记一个备用可选能力（暂名 `cc.vector.canine-paint.v1`，不计入上面的 6 个）先保真。
- **retriever `paint`**：已确认为像素毛色管线（不是矢量），直接归 `cc.raster.fur-shade.v1`，不强迫转换器解析 15.6 KB 压缩像素代码。

## 8. 代价评估

> 以下为基于现有 C++ 实现与 DrawSink 结构的粗估，量级供决策用；具体数值待参考引擎实现后实测（#15/#17/#18）。

### 8.1 每栈新增实现量（在现有 rig 内核之上）

| 组 | 新增内容 | 粗估行数/栈 | 每帧开销粗估 |
|---|---|---|---|
| 解码/校验/帧分配 | op 流解码、常量池、类型/边界/步数校验、固定 scratch | 300–500 | 仅加载期一次；帧内无分配 |
| 标量/向量/控制求值 | switch/AST 循环、跳转、有界循环、`sort_small` | 300–500 | 每简单 op 约 3–10 ns（原生）；典型钩子 200–5,000 ops → 约 0.001–0.05 ms/帧 |
| Rig 查询/几何绑定 | `project`/`depth_at`/`hp`/`qbez`/`sampler`/`basis`/`capsule`/`head_lump`/`cap_fill` | 200–400 | `project` 纳秒级；`depth_at`/采样器数十纳秒，每帧调用 10–100 次 → 微秒级；几何填充与手写相同 |
| 输出/状态绑定 | `set_pose`、`emit_*`、`set_tail_point` | 100–200 | 与直接写结构体同量级 |
| 绘制绑定 | 复用 DrawSink 20 op / Canvas 2D；补状态与渐变设置 | 100–200 | 与现有手写钩子发射相同命令，无额外光栅化开销 |
| **合计** |  | **约 1.0–1.5k 行/栈**（不含既有 DrawSink/Canvas 适配与光栅器） | 典型矢量钩子求值增量 **<0.05 ms/帧** 量级；相对 16.6 ms 帧预算 <0.3% |

### 8.2 能力实现量与开销（仅实现完整 15 款保真时需要）

| 能力 | 行数（C++ 现状参考） | 每帧开销 |
|---|---|---|
| `coat-calico` | 约 80 行 | 逐像素（`step .65/1.05`），原生实现；相对现有无新增 |
| `coat-mask`（panda/maodie） | 约 110 行 | 约 880×840 深度/部件缓冲，现有最重绘制之一；原生实现 |
| `fur-shade`（retriever） | 约 270 行 | 离屏像素毛色 + 卷积模糊，重；原生实现 |
| `leg-shade` | 约 57 行 | 2× 腿区像素，原生实现 |
| `ear-lining` | 约 91 行 | 2× 耳区离屏读回，原生实现 |
| `tail-material` | 约 45 行 | 2× 尾区像素，原生实现 |
| **合计** | **约 650 行** | 一次实现，所有对应皮肤复用；缺失时 0 开销（跳过调用） |

对比现状：C++ 物种钩子适配共约 160 KB 源码、Rust 侧约 111 KB 钩子文件 + 2.48 MB 数据，每栈各写一遍；新模型下三端只需各自实现同一组原语与（可选的）6 个固定能力，新动物/新动作不再改引擎。

### 8.3 v1 最小子集与可延后项

**v1 核心必须实现**：3.1 全部；3.2 的 `project`、`depth_at`、`hp`、`qbez/spine`、`tail`/`tr`/`back`、`sampler`、`decal`、`sample`、`basis`、`path.capsule`、`path.head_lump`、`geom.cap_fill`、`cap.call`；3.3 全部；3.4 全部。

**可延后 / 不做进核心**：

- 变换类绘制 op（`translate/rotate/scale/transform`）：当前 48 个钩子未使用；DrawSink 已有，留给宿主；
- `drawImage` 与像素缓冲：只存在于能力实现内部，不作为钩子原语；
- 虚线、阴影、混合模式、文字、`evenodd` 填充/裁剪、渐变描边：当前钩子未使用，v1 不支持；未来若出现可加能力或新版本原语；
- 用户自定义函数/闭包：转换器内联；若未来出现递归或动态调用，按新能力登记，不扩核心；
- dog/canine `paint` 的自动转换：原语已可表达，但需转换器内联 `cat.js` 的 blob helper；作为 `#16` 转换器的第二阶段目标，初期可以可选能力 `cc.vector.canine-paint.v1` 承接；
- 把像素效果降为原语：已评估但否决（见 5.2）；v1 不做。

## 9. 留给后续工单的问题

- **#15 编码与包体预算**：op 流二进制布局、常量池编码、固定 scratch 上限、`requires` 能力清单的存储；本草案假定资产内 op/常量体积为几 KB 到几十 KB 量级（不含曲线片段数据）。
- **#16 转换器**：JS AST 解析与闭包/helper 内联策略（golden 的 `wash`、rabbit 的 `ss`、dog 的 `HA/eq/cq` 等）；能力调用的识别与替换规则；`Math.round`/负数 `pow` 语义改写。
- **#17 验收套件**：命令级对照扩展为“核心原语程序求值结果 + 能力调用序列”的命令流对照；数值容差沿用 `avgMAE≤1.5 / avgPSNR≥34 / worstMAE≤3.0`；为每个能力增加“存在/缺失”两套降级快照。
- **#18 落地路径**：Rust 侧现有 `DrawSink` 与几何 helper 可直接复用；首期可先在 C++/Rust 上实现同一原语求值器，用 golden/rabbit/dog 三个核心家族验证，再补能力。