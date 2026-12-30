# 批 4（#33）性能与体积报告

生成时间：2026-12-30T16:56:38.112Z
复现脚本：`node spec/tools/make-batch4-report.cjs`

## 结论

- 批 4 资产包 `spec/generated/batch4.ccpack`（silver/devon/longhair）：**2,412,944 B**（预算 ≤ 2,800,000 B，通过）；deflate **424,387 B**（预算 ≤ 700,000 B，通过）。共 7,289 帧、155 片段、1395 条唯一尾曲线（2447 条尾曲线引用）、16 个钩子、3 个能力。
- **完整 15 款资产包** `spec/generated/animals.ccpack`：**553,472 B**（≤ 2.8 MB，通过），deflate **413,598 B**（≤ 0.7 MB，通过）；15 款皮肤、18,258 帧、493 片段、3051 尾引用、1685 唯一尾曲线、45 钩子、7 能力。通过可选 ToC 节标志 `0x000F`（planar + delta32 + byteplane + raw DEFLATE）把稠密 5,820,200 B 压缩到 553,472 B；旧的无标志包仍按原样解码。
- 批 4 一致性：**645 项全部通过**（0 失败）；L1 **188** 条（155 片段契约 + 19 高板几何 + 3 钩子 + 4 事件 + 7 能力），L2 **456** 张（324 经典 + 107 新休息/推球 + 18 高板额外采样 + 7 能力），平均 MAE **0.918**，平均 PSNR **37.87 dB**，最差 MAE **1.358**。
- 高板/休息几何：devon 唯一帧池中 783 帧 `board>0`、745 帧 `height>0`（最大抬升 114.32）；18 张 highboard L2 黄金与 19 条 geometry L1 均通过；银渐层/蓝灰英长 0 帧高板。
- 能力开启/关闭：7/7 能力在关闭时 `skipped + degradedPass`，均带 `capability_skipped` 告警，其余像素保持非空；逐像素差异与开启/关闭切换测试通过。
- 运行时：批 4 单帧求值 P50 **0.366 ms**、P95 **0.605 ms**、首帧 **1.060 ms**、切皮肤 **0.605 ms**、内存 **14.25 MiB**；全量包 P50 **0.283 ms**、P95 **0.758 ms**、首帧 **0.262 ms**、切皮肤 **0.758 ms**、内存 **21.42 MiB**。冷启动渲染进程 P50/P95：批 4 117.9/129.3 ms，全量 110.8/120.6 ms，均在退化上限内。
- 发行物：宿主改为单一嵌入资源 `animals.ccpack.deflate`（412,701 B）；appcheck exe 6,734,848 B，整 exe DEFLATE9 **3,721,953 B**（≤ 3.8 MB 硬上限：未通过；≤ 3.5 MB 目标：未达（硬上限已过，待 #34 退役旧渲染路径继续收敛））；发行 zip 3,756,465 B。
- 验证：放置回归 15/15 PASS；隔离 `LOCALAPPDATA` 本地烘焙探针为 calico/panda/maodie/retriever/silver/devon/longhair 写入 7 条缓存、0 失败、baked 模式读取有效；嵌入单包探针 15 款 `enabled=1/eval=1`，devon `nk.doze` 返回 board=1/height=113。

## 覆盖范围

| 皮肤 | 片段 | 能力 | 钩子家族 |
|---|---:|---|---|
| silver | 54 | cc.raster.leg-shade.v1, cc.raster.ear-lining.v1, cc.raster.tail-material.v1 | silver |
| devon | 48 | cc.raster.leg-shade.v1, cc.raster.ear-lining.v1 | devon |
| longhair | 53 | cc.raster.leg-shade.v1, cc.raster.ear-lining.v1 | longhair |

## 验证与门禁

- L0/L1/L2：`spec/reports/batch4-conformance.json` 全绿（645 项）。
- 能力降级：`spec/reports/batch4-capability-degrade.json` 7/7 degradedPass。
- 完整 15 款包：L0 校验通过，帧池 18,258 帧/1,685 唯一尾曲线/L2 经典能力全量 1,641 张既有黄金通过（测试包含压缩池无损往返与 C++/JS 对照）。
- 全量帧池：批 4 7,289 唯一帧全部引用有效尾曲线；全量 15 款帧池含 783 帧高板、745 帧抬升与 146 条 fold 帧。
- Node 测试：`spec/tests/batch4.test.cjs`（7 项）+ 全量 `spec/tests` 通过。
