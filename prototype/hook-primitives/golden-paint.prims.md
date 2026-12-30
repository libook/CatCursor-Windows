# 样例 1：金渐层 `paint` → 核心原语

- 源钩子：`Resources/upstream/golden.js` 的 `paint(ctx, rig, pose, {coat})`（约 2.5 KB）
- 判定：**100% 核心原语，无能力调用**
- 目的：验证渐变、半透明、`depthAt`、表面采样、闭包内联、有限循环能否完整落到核心原语

## 逐段映射（JS → 原语）

| JS（`golden.js`） | 核心原语 |
|---|---|
| `const alpha = ctx.globalAlpha` | `a0 = draw.get_alpha()` |
| `function wash(ctx,p,radius,color,opacity){ const fade=ctx.createRadialGradient(p.x,p.y,radius*.25,p.x,p.y,radius); fade.addColorStop(0,color); fade.addColorStop(1,color+'00'); ctx.globalAlpha=opacity; ctx.fillStyle=fade; ctx.fillRect(...); }` | 局部闭包，转换器内联：`draw.set_fill_radial(fx=p.x, fy=p.y, r0=radius*.25, cx=p.x, cy=p.y, r1=radius, stops=[(0, rgba(color,1)), (1, rgba(color,0))])` → `draw.set_alpha(opacity)` → `draw.fill_rect(p.x-radius, p.y-radius, 2*radius, 2*radius)`（注意：`wash` 不恢复 alpha） |
| `function shade(point,size,radius,color,strength=1){ const p=g.project(point); const gap=p.depth+size-g.depthAt(p.x,p.y,0); const visible=g.smooth(gap,-6,0); if(visible>0) wash(ctx,p,radius,color,alpha*visible*strength); }` | `p=rig.project(point)`；`gap=p.depth+size-rig.depth_at(p.x,p.y,0)`；`visible=math.smoothstep(gap,-6,0)`；`if visible>0`：径向渐变矩形（同上，alpha=`a0*visible*strength`） |
| `const back=g.back(rig), axis=g.project(back), mid=g.project(rig.spine)` | `back=rig.back()`（vec3）；`axis=rig.project(back)`（proj）；`mid=rig.project(rig.spine())`（proj） |
| `const length2=axis.x*axis.x+axis.y*axis.y; if(length2<.001){ fillStyle=axis.depth>0?back:cream } else { start=(20-20*axis.depth)/length2; end=(-20-20*axis.depth)/length2; createLinearGradient(mid+axis*start, mid+axis*end); stops: back / fur(.52) / cream(1) } fillRect(-150,-150,300,300);` | `axis2=axis.x*axis.x+axis.y*axis.y`；`if axis2<.001`：`draw.set_alpha(a0)` + `draw.set_fill(axis.depth>0 ? back : cream)`；`else`：`start=...; end=...; draw.set_fill_linear(x0=mid.x+axis.x*start, y0=mid.y+axis.y*start, x1=mid.x+axis.x*end, y1=mid.y+axis.y*end, stops=[(0,back),(.52,fur),(1,cream)])` + `draw.set_alpha(a0)`；随后 `draw.fill_rect(-150,-150,300,300)` |
| `shade(g.add(g.spine(rig,.8),back,-18), 5, 29, cream)` | `shade(v.add(rig.qbez(pelvis, mid, chest, .8), back, -18), 5, 29, cream, 1)`（`rig.spine(t)` 即 `qbez(pelvis,mid,chest,t)`） |
| `for (const leg of [legFL,legFR,legBL,legBR]) shade(leg.foot,7,15,cream,.75)` | 4 次 `shade(rig.legFL.foot, 7, 15, cream, .75)` 等 |
| `const end=g.DIM.tailN; shade(rig.tail[end-3],7,19,back); shade(rig.tail[end],6,16,tip)` | `end=round(spec.tailN)`；`shade(rig.tail[max(0,end-3)], 7, 19, back, 1)`；`shade(rig.tail[min(12,end)], 6, 16, tip, 1)` |
| `const front=g.smooth(g.project(rig.headAxes.z).depth,-.25,.5); shade(rig.head,25,37,fur); shade(g.hp(rig,0,-16,16),6,24,cream,front)` | `front=math.smoothstep(rig.project(rig.hz).depth,-.25,.5)`；`shade(rig.head, 25, 37, fur, 1)`；`shade(rig.hp(0,-16,16), 6, 24, cream, front)` |
| `ctx.globalAlpha=alpha; for(const side of [-1,0,1]){ const at=g.decal(rig,side*.51,.94); ctx.beginPath(); for(let i=0;i<18;i++){ const a=i*g.TAU/18; const p=at(cos(a)*1.9, sin(a)*(side?5.8:7.3)); if(p.ok) ctx.lineTo(p.u,p.v); } ctx.fillStyle='#9F724D70'; ctx.fill(); }` | `draw.set_alpha(a0)`；`for side in [-1,0,1]`：`sam=rig.sampler(side*.51,.94)`① → `draw.begin_path()` → `repeat 18`：`a=i*TAU/18`；`p=rig.sample(sam, cos(a)*1.9, sin(a)*(side!=0?5.8:7.3))`；`if p.ok: draw.line_to(p.u,p.v)` → 若有效点数 ≥3：`draw.set_fill(argb(0x9F724D70))`、`draw.first_to_move` 等价（C++ 端显式补 `move_to/close_path`）、`draw.fill()` |

① JS 里叫 `g.decal(...)`，但在现有 C++ 移植（`GoldenHooks::paint`）中对应的是 `makeSampler(E, side*.51, .94)`，即 `rig.sampler()`（C++ `FaceSampler`，默认 `margin=.3`），不是 `makeDecal`。原语命名按 C++/Rust 已有实现对齐，避免 JS 命名歧义。

## 转换后的程序骨架（SSA 伪码）

```text
hook paint[golden_shaded](g: DrawSink, rig: Rig, spec: AnimalSpec, hi: bool):
  a0 = draw.get_alpha()
  back = rig.back()                       # vec3
  axis = rig.project(back)                # proj
  mid  = rig.project(rig.spine())

  len2 = axis.x * axis.x + axis.y * axis.y
  if len2 < 0.001:
      draw.set_alpha(a0)
      draw.set_fill(select(axis.depth > 0, spec.back, spec.cream))
  else:
      start = (20.0 - 20.0 * axis.depth) / len2
      end   = (-20.0 - 20.0 * axis.depth) / len2
      draw.set_fill_linear(mid.x + axis.x * start, mid.y + axis.y * start,
                           mid.x + axis.x * end,   mid.y + axis.y * end,
                           [(0, spec.back), (.52, spec.fur), (1, spec.cream)])
      draw.set_alpha(a0)
  draw.fill_rect(-150, -150, 300, 300)

  # 8 次 shade 内联（每次内部按 gap/smoothstep 条件决定是否画）
  inline_shade(v.add(rig.qbez(sk.pelvis, sk.mid, sk.chest, .8), back, -18), 5, 29, spec.cream, 1)
  inline_shade(rig.legFL.foot, 7, 15, spec.cream, .75)   # 其余 3 腿同理
  ...
  inline_shade(rig.tail[max(0, round(spec.tailN) - 3)], 7, 19, spec.back, 1)
  inline_shade(rig.tail[min(12, round(spec.tailN))],     6, 16, spec.tip, 1)
  front = math.smoothstep(rig.project(sk.hz).depth, -.25, .5)
  inline_shade(sk.head, 25, 37, spec.fur, 1)
  inline_shade(rig.hp(0, -16, 16), 6, 24, spec.cream, front)
  draw.set_alpha(a0)                      # 对应 JS 第 60 行恢复 alpha

  for side in [-1, 0, 1]:                 # repeat 3
      sam = rig.sampler(side * .51, .94)  # FaceSampler，margin 默认 .3
      draw.begin_path()
      n = 0
      for i in 0..18:                     # repeat 18，静态上界
          a = i * TAU / 18.0
          p = rig.sample(sam, cos(a) * 1.9, sin(a) * (side != 0 ? 5.8 : 7.3))
          if p.ok:
              draw.line_to(p.u, p.v)      # 转换器等价改写为“首点 move_to、其余 line_to、末尾 close_path”
              n += 1
      if n >= 3:
          draw.set_fill(argb(0x9F724D70)) # 或 rgba(159,114,77,112/255)
          draw.fill()
  return

inline_shade(point, size, radius, color, strength):
  p = rig.project(point)
  gap = p.depth + size - rig.depth_at(p.x, p.y, 0)
  visible = math.smoothstep(gap, -6, 0)
  if visible <= 0: return
  draw.set_fill_radial(p.x, p.y, radius * .25, p.x, p.y, radius,
                       [(0, rgba(color, 1)), (1, rgba(color, 0))])
  draw.set_alpha(clamp(a0 * visible * strength))
  draw.fill_rect(p.x - radius, p.y - radius, radius * 2, radius * 2)
```

## 评估

- **表达力**：完整覆盖，没有发现缺口。
- **用到的原语**：`get_alpha/set_alpha/set_fill/set_fill_linear/set_fill_radial/fill_rect/begin_path/line_to/fill`、`project/depth_at/spine/back/sampler/sample`、`hypot/smoothstep/cos/sin`、`if/repeat`。
- **转换成本：低**。唯一需要小心的 3 个 JS/Canvas 语义细节：
  1. `fill()` 前没有 `moveTo`、只有 `lineTo` 时，Canvas 会在第一个点隐式开子路径（C++ 移植显式写成 `moveTo` + `closePath`，两者填充等价）；
  2. `#RRGGBBAA` 颜色字符串的 alpha 在末尾（`#9F724D70` → RGBA 159,114,77,112）；
  3. `wash` 直接覆盖 `globalAlpha` 且不恢复；所有 `shade` 用的都是钩子开头捕获的 `a0`，最后在花斑循环前恢复成 `a0`。转换器必须按 JS 的捕获/覆盖顺序改写，不能擅自“每次都恢复”。
- **性能**：每帧约 8 次径向渐变 fillRect + 1 次线性渐变 fillRect + 3×18 次表面采样；在原生求值器里约为数百个 op，<0.01 ms 量级，绘制本身与手写相同。