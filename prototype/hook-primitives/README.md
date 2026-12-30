# prototype/hook-primitives

一次性原型分支，回答 wayfinder 工单「钩子原语集：设计覆盖现有 11 个钩子家族的声明式原语」；**不是规范，不是生产实现，不合并回 main**。

## 文件

| 文件 | 内容 |
|---|---|
| `DRAFT.md` | 主草案：执行模型、原语清单、坐标空间与语义、覆盖矩阵、难点（drawImage/离屏画布）、代价评估、v1 最小子集 |
| `golden-paint.prims.md` | 样例 1：金渐层 `paint` 的 JS → 核心原语逐段映射（100% 核心） |
| `rabbit-pose-ears.prims.md` | 样例 2：兔子 `pose` + `ears` 的 JS → 核心原语映射（100% 核心） |
| `silver-tail-paint.capability.md` | 样例 3：银渐层 `tailPaint` 为什么走具名能力 `cc.raster.tail-material.v1` 及缺失降级 |
| `capability-matrix.json` | 11 家族 × 15 皮肤的 `core / core+capability / capability` 机器可读矩阵 |

## 一句话结论

核心原语用「静态类型 + 固定容量数组 + 有界循环 + 无堆分配」的受限程序覆盖数值/姿态/矢量绘制；6 个像素级效果（逐像素毛色/毛流/腿阴影/耳内衬/尾巴贴图）登记为具名可选能力，缺失时跳过并告警。8/15 款皮肤只靠核心即可完整渲染。