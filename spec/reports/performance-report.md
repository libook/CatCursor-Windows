# 性能门禁报告

- 资产包：`spec/generated/animals.ccpack`；工作负载：eval-pack 60 次 × 3 轮同机同资产；取中位数对比手写 C++ 基线（延迟允许 ≤ 基线 × 2，fps ≥ 基线 × 0.5）。
- 中位数：首帧 **0.495 ms**、单帧 P50 **0.500 ms**、P95 **1.191 ms**、切皮肤 **1.191 ms**、fps **2000.800**、内存 **22.086 MiB**。
- 基线：首帧 0.6 ms、P50 0.5 ms、P95 1.5 ms、切皮肤 1.5 ms、fps 1800、内存 24 MiB。
- 结果：**通过**（firstFrameMs=OK, singleFrameMsP50=OK, singleFrameMsP95=OK, skinSwitchMs=OK, memoryMiB=OK, fps=OK）。
