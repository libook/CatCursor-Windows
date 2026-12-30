# 批 3（#32）性能与体积报告

生成时间：2026-12-30T16:05:03.100Z
复现脚本：`node spec/tools/make-batch3-report.cjs`

## 结论

- 批 3 资产包 `spec/generated/batch3.ccpack`：**2,739,928 B**（预算 ≤ 2,800,000 B，通过）；deflate 后 **183,607 B**（预算 ≤ 700,000 B，通过）；作为分布资源嵌入时再压缩为 179,720 B。
- 批 3 一致性（L0 + L1 + L2）：**593 项全部通过**；L1 **116** 向量（四款皮肤 × 26 片段契约 + 4 个钩子家族 + 4 条事件候选链 + 4 条能力降级向量）；L2 **476** 张黄金（432 张经典 + 40 张新增休息/推球 + 4 张能力路径），平均 MAE **0.806**（≤1.5），平均 PSNR **37.65** dB（≥34），最差 MAE **1.841**（≤3.0）。
- 单帧求值（C++ 引擎，workload `eval-pack`）：P50 **0.298 ms**，P95 **0.427 ms**，约 **3352 fps**；适配器工作集峰值/当前 **14.82 MiB**。
- 单帧求值+软件光栅化+适配器冷启动整进程墙钟：P50 **133.8 ms**，P95 **143.6 ms**（30 次样本，含进程启动与包加载）。
- 引擎核心与宿主桥接源码：**8 个文件 / 2,729 行 / 144,312 B**；适配器可执行文件 **1,284,608 B**；App 测试构建 exe **7,105,536 B**（整 exe deflate 3,862,819 B）。

## 覆盖范围

| 皮肤 | 片段 | 经典片段 | 共享休息/推球 | 钩子家族 | 能力 |
|---|---:|---:|---:|---|---|
| calico | 26 | 16 | 10 | calico | cc.raster.coat-calico.v1 |
| panda | 26 | 16（造型专属帧） | 10 | panda | cc.raster.coat-mask.v1 |
| maodie | 26 | 16（造型专属帧） | 10 | maodie | cc.raster.coat-mask.v1 |
| retriever | 26 | 16（动物专属帧） | 10 | canine_upstream | cc.raster.fur-shade.v1 |

## 能力矩阵（开启 / 关闭）

| 能力 | 皮肤 | 开启 L2 | 开启通过 | 关闭 skipped | 关闭 degradedPass | 关闭告警/其余图层 |
|---|---|---:|---:|---:|---:|---|
| cc.raster.coat-calico.v1 | calico | 2 | 2 | 1 | 1 | 通过（capability_skipped + 非空剩余像素） |
| cc.raster.coat-mask.v1 | panda/maodie | 4 | 4 | 2 | 2 | 通过（capability_skipped + 非空剩余像素） |
| cc.raster.fur-shade.v1 | retriever | 2 | 2 | 1 | 1 | 通过（capability_skipped + 非空剩余像素） |

- 能力开启路径：L1 求值在 `drawCommands` 发出 `capability` 标记；L2 像素黄金与旧引擎真值图（同一 600×600 预乘 RGBA 渲染真值）在阈值内一致，含 panda/maodie `paw*/sit` 造型 `reaction` 表情阶段。
- 能力关闭路径：`spec/reports/batch3-capability-degrade.json` 4/4 项均 `status=skipped, capabilityMode=degrade, degradeOk=true`；适配器 render 返回 `skippedCapabilities` 与 `capability_skipped` 告警，不崩溃且保留体色/核心钩子图层。
- 关闭能力后的逐像素差异测试（`spec/tests/batch3.test.cjs`）确认每款皮肤开启/关闭图层差异显著且降级帧非空。

## 验证与门禁

- L0/L1/L2：`spec/reports/batch3-conformance.json` 全绿（593 项通过，0 失败）。
- 全皮肤放置回归：`tests/native/placement_test.exe` 15/15 PASS（含三包嵌入与默认开关）。
- 本地烘焙：隔离的 `LOCALAPPDATA` 烘焙探针为 calico/panda/maodie/retriever 写入 4 条 PNG 缓存记录（0 写入失败），烘焙模式读取精灵有效。
- 宿主默认开关：`black,orange,golden,rabbit,dog,pug,dachshund,hamster,calico,panda,maodie,retriever` 12 款启用；`silver/devon/longhair` 保持旧引擎。
- 嵌入资源：RCDATA 900/901/902 对应 batch1/2/3 分布层 raw deflate；宿主按皮肤查包。
- 体积：批 3 单包 raw/DEFLATE 双预算通过。过渡态三包 appcheck exe 的压缩体积会超过 3.8 MB 硬限，按 #31 报告既定计划由 #33 全量单包/变体经典帧压缩策略收敛。
- Node 测试：`spec/tests/batch3.test.cjs`（5 项）+ 全量 `spec/tests` 通过。

