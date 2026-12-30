# 样例 3：银渐层 `tailPaint` → 具名可选能力

- 源钩子：`Resources/upstream/cat_models.cjs` 的 `silverTailPaint` / `silverTailPaint` 导出为 `tailPaint`（约 2.3 KB JS）
- 判定：**0% 核心原语，整钩子走 `cc.raster.tail-material.v1`**
- 目的：验证“原语化不了的像素级效果”如何体面地登记为能力、如何声明、缺失时如何自然降级

## 3.1 JS 在做什么

```text
points[i] = project(tail[i]) + radius = tail.radius(i)     # 尾椎投影 + 半径
x0..y1 = 所有点按 (radius + 1) 扩张后的屏幕包围盒
scale = 2; width = w * 2; height = h * 2

for y in 0..height, x in 0..width:                         # 2× 逐像素
    px = x0 + (x + .5) / 2; py = y0 + (y + .5) / 2
    在 12 段尾椎胶囊里找 nearest（加权重 relative + 深度条件），记录 distanceAlong 与 surface 深度
    if 无命中 or depthAt(px, py, 1 << TAIL) > surface + 1.25: continue   # 被遮挡
    dark = min(1, distanceAlong / .93) ^ 1.65
    image[x,y] = (round(192*(1-dark)), round(195*(1-dark)), round(198*(1-dark)),
                  round(255 * smooth(distanceAlong, 0, .20)))
putImageData(image); drawImage(tailMaterial, x0, y0, w, h)
```

## 3.2 为什么不用核心原语表达

- 核心绘制原语没有“写像素缓冲、读回、整图贴回”的语义；要支持就得把 `image.new/set_pixel/get_pixel/draw_image` 变成每栈必实现的核心 op。
- 这个钩子每帧要对尾部包围盒（2× 分辨率）逐像素做 12 段胶囊距离求解 + `depthAt` 遮挡查询；在受限解释器里执行会放大一个数量级，而它只是银渐层的尾巴纹理层。
- 同类问题不止这一处：calico/panda/maodie/retriever 的整张 `paint`，以及三款新猫共享的 `shadeLegs`、`earLining` 都是像素缓冲/深度掩码操作（见主文档第 5 节）。为保持核心最小，统一走能力。

## 3.3 资产里的声明

```json
{
  "hook": "tailPaint",
  "program": [
    { "op": "cap.call", "id": "cc.raster.tail-material.v1", "args": [] }
  ],
  "requires": ["cc.raster.tail-material.v1"]
}
```

- `requires` 由转换器扫描 `cap.call` 自动生成，并去重；`args` 留给能力规范（当前 silver 的渐变常量可固化为能力算法的一部分，或参数化 `shade=[192,195,198]` / `tipFadeStart=0.20`）。
- 能力调用的输入隐含当前上下文：`RigEngine`、`Skeleton`（尾椎与半径）、`Pose`、`DrawSink`、`spec.colors`；输出只允许写入 `DrawSink`。

## 3.4 缺失能力时会发生什么

1. 资产仍正常加载（未知能力 ID 不拒绝加载）。
2. 引擎执行 `cap.call` 时在能力表中找不到 `cc.raster.tail-material.v1`：**跳过该调用**，记一次告警（同一资产 + 同一能力 ID 只报一次）。
3. 渲染流程在调用 `tailPaint` 前已经填充了基础毛色并按尾部轮廓裁剪，因此结果只是**没有渐变尾巴贴图**，尾巴仍以基础毛色显示；不会出现空洞、崩溃或整只动物不显示。
4. `paint` 仍正常执行（`paint` 只依赖 `leg-shade`/`ear-lining` 两个共享能力；如果它们也缺失，只少腿阴影和耳内衬）。

## 3.5 如果未来要把它降为核心原语

需要新增的核心能力至少包括：像素缓冲创建/逐像素写/读回、`drawImage`（带缩放/滤波）、以及接受闭包/循环体的像素遍历。这会把核心原语从“屏幕空间矢量绘制”扩成“软件光栅器接口”，并引入所有后端都要对齐的像素滤波/混合语义；在 #9 已定的 v1 范围内不做。若未来有大量新动物都需要自定义像素着色，可在格式 v2 单独立一个“像素程序能力”提案，而不是现在放大核心。