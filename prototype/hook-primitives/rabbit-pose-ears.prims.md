# 样例 2：兔子 `pose` + `ears` → 核心原语

- 源钩子：`rabbitExact.pose`（约 0.7 KB JS）与 `rabbitExact.ears`（约 36 字符 JS，实际逻辑在 `rabbitEarChain` helper，约 1.1 KB）
- 判定：**100% 核心原语，无能力调用**
- 目的：验证纯数值钩子、姿态扩展字段的跨钩子传值、有界循环与 `HookEar` 数组输出

## 2.1 `pose` 程序骨架

```text
hook pose[rabbit](P: Pose (可读写), spec: AnimalSpec):
  ox = P.head.x - P.chest.x
  oy = P.head.y - P.chest.y
  oz = P.head.z - P.chest.z
  g  = P.chest.y - P.pelvis.y

  np = 3.5 + 0.74 * P.pelvis.y
  set_pose("pelvis.y", np)
  set_pose("chest.y", np - 2.0 + 0.86 * g)
  set_pose("pelvis.z", P.pelvis.z * 0.72)
  set_pose("chest.z",  P.chest.z * 0.74)
  set_pose("head.x", P.chest.x + 0.85 * ox)
  set_pose("head.y", P.chest.y + 0.76 * oy)
  set_pose("head.z", P.chest.z + 0.66 * oz + 2.5)

  # Iq(a,b,x) = smoothstep(x,a,b)，转换器内联
  L = smoothstep(min(P.legFL.y, P.legFR.y), 8, 34) * smoothstep(min(P.legFL.z, P.legFR.z), 28, 38)
  set_pose("chest.y", P.chest.y + 7.0 * L)
  set_pose("chest.z", P.chest.z + 5.0 * L)
  set_pose("head.y",  P.head.y  + 7.0 * L)
  set_pose("head.z",  P.head.z  + 4.0 * L)

  p = P.eyes.open
  if p < 0.42:
      set_pose("eyes.open", 0.1 * p)
  else:
      set_pose("eyes.open", lerp(0.042, max(p, 0.6), smoothstep(p, 0.42, 0.50)))

  tip = clamp(P.tail.wave, -1.6, 2.2)
  set_pose("rabTip", tip)
  set_pose("earL.fold", tip)              # 跨钩子状态：ears/paint 读同一个值
  set_pose("earR.fold", tip)
  set_pose("rabNose", sin(P.tail.phase))

  EA = clamp(atan2(P.chest.y - P.pelvis.y,
                   max(4.0, hypot(P.chest.x - P.pelvis.x, P.chest.z - P.pelvis.z))),
             -0.6, 0.5) * (1.0 - smoothstep(g, 8, 18))
  ground = smoothstep(g, 8, 18)
  set_pose("tail.lift", lerp(180.0, lerp(-42.0 - 22.0 * EA, 12.0, ground), clamp(P.tail.ground)) * DEG)
  set_pose("tail.curlUp", 0.0)
  set_pose("tail.side", 0.0)
  set_pose("tail.curlSide", 0.0)
  set_pose("tail.wave", 0.0)
  set_pose("tail.phase", 0.0)
  set_pose("tail.ground", 0.0)
  return
```

- 用到的原语：`get_input`/`get_spec`、`add/sub/mul/div`、`min/max/clamp/lerp/smoothstep/atan2/hypot/sin`、`if`、`set_pose`。
- 关键点：`rabTip`、`earL.fold`、`earR.fold` 是 `Pose` 的具名扩展字段，必须由 `pose` 写完后对后续骨架求解、`ears`、`paint` 可见；这正是现有 C++ 注释里“ear fold is carried in Pose::Ear::fold … regardless of render order or thread”的约束。

## 2.2 `ears` 程序骨架

```text
hook ears[rabbit](side: f64, ear: EarPose, hi: bool, spec):
  t = select(hi, 12, 7)                  # 采样段数，最大 12 → 13 个点
  V = 35.0 / t
  q = vec3(side * 8.5, 12.0, -3.0)
  out = array.new_ear(cap=13)

  for g in 0..t:                         # repeat，上界静态 ≤ 12
      C = g / t
      w = -(clamp(ear.pitch, -0.6, 2.4) * lerp(0.8, 1.06, C)
            + (0.12 + ear.fold) * C * C)
      L = -(0.2 + clamp(ear.splay, -0.7, 2.2) - 0.16 * C) * side
      P = 0.62 + 0.38 * sin(min(1.0, C / 0.62) * PI / 2.0)
          - 0.5 * pow(clamp((C - 0.62) / 0.38), 2.0)

      emit_ear(out, {x=q.x, y=q.y, z=q.z, a=w, b=L,
                     hw=6.6 * P, hh=2.6 + 0.6 * P, th=4.0 * P})

      cw = cos(w); sw = sin(w)
      q.x += -sin(L) * cw * V
      q.y +=  cos(L) * cw * V
      q.z +=  sw * V

  # JS rabbitEarChain 输出 base→tip，钩子最后 .reverse()：tip first
  emit_ears_reversed(out)                # 或循环 out[12..0] 逐个 emit_ear
  return
```

- 用到的原语：`select`、`vec3`、`clamp/lerp/smoothstep/sin/cos/pow`、`repeat`、定长数组、`emit_ear`（支持逆序写入）。
- **表达力结论**：完整覆盖。没有闭包逃逸、没有动态长度；`t` 只取 7/12 两个静态上界，校验器可计算最坏步数。
- **转换成本：低-中**。`ears` 钩子本身只有一行 `return Tq(...).reverse()`，转换器必须解析并内联同模块 helper `rabbitEarChain`（含 `clamp/lerp/ss` 调用）；这验证了「转换器要处理 helper 依赖图，而不只是函数体」。但 helper 是纯函数、无 Canvas/外部状态，适合自动内联。

## 2.3 同家族的其余钩子

| 钩子 | 原语覆盖 | 说明 |
|---|---|---|
| `skull` | 2 条 `emit_skull` 常量椭球 | `{±12,-8,8, rx=9, ry=8.5, rz=9.5}` |
| `lumps` | 循环两条腿，各 `emit_lump` 2 次 | 点来自 `leg.foot + leg.dir * (-1 / 7)` |
| `paint` | 核心矢量原语 | 用 `geom.basis`/`path.capsule`/`path.head_lump`/`geom.cap_fill`/`decal`，加少量 `depth_at` 判定；有循环但均为静态上界 |
| `face` | 核心矢量原语 | `rig.decal` 采样 6 点 + `depth_at`，画多边形 |

兔子家族没有像素缓冲或离屏画布，全程不需要能力。