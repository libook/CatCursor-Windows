# 批 2（#31）性能与体积报告

生成时间：2026-12-30T15:45:28.935Z
复现脚本：`node spec/tools/make-batch2-report.cjs`

## 结论

- 批 2 资产包 `spec/generated/batch2.ccpack`：**2,269,640 B**（预算 ≤ 2,800,000 B，通过）；deflate 后 **142,224 B**（预算 ≤ 700,000 B，通过）；作为分布资源嵌入时再压缩为 139,002 B。
- 批 2 一致性（L0 + L1 + L2）：**585 项全部通过**；L1 111 向量（四款皮肤 × 26 片段契约 + canine/hamster 钩子 + 4 条事件候选链 + canine-paint 能力降级）；L2 **473** 张黄金（432 张经典 + 40 张新增休息/推球 + 1 能力路径），平均 MAE **0.853**（≤1.5），平均 PSNR **37.15** dB（≥34），最差 MAE **2.041**（≤3.0）。
- 单帧求值（C++ 引擎）：P50 **0.353 ms**，P95 **0.834 ms**，约 **2834 fps** 求值吞吐；适配器工作集峰值/当前 **13.91 MiB**。
- 单帧求值+软件光栅化+适配器冷启动整进程墙钟：P50 **124.9 ms**，P95 **132.9 ms**（30 次样本，含进程启动与包加载）。
- 引擎核心与宿主桥接源码：**8 个文件 / 2,703 行 / 142,686 B**；适配器可执行文件 **1,159,680 B**；App 测试构建 exe **6,924,800 B**（整 exe deflate 3,710,497 B，≤3.8 MB 硬上限）。

## 覆盖范围

| 皮肤 | 片段 | 经典片段 | 共享休息/推球 | 钩子家族 | 能力 |
|---|---:|---:|---:|---|---|
| dog | 26 | 16（动物专属帧） | 10 | canine | cc.vector.canine-paint.v1 |
| pug | 26 | 16（动物专属帧） | 10 | canine | cc.vector.canine-paint.v1 |
| dachshund | 26 | 16（动物专属帧） | 10 | canine | cc.vector.canine-paint.v1 |
| hamster | 26 | 16（动物专属帧） | 10 | hamster | — |

- 四款皮肤共 104 个片段契约均有 L1 求值向量；每款皮肤抽 10 个共享休息/推球片段生成 L2 黄金（共 40 张），覆盖 `nk.pushIdle`、`nk.idle`、`nk.slowWalk`、`nk.lastStep`、`nk.pushLastStep`、`nk.pushSlowWalk`、`nk.pushWalk`、`nk.pushRun`、`nk.roll`、`nk.spinFall`。
- 高板/专属新休息配方只存在于银渐层/三花德文/蓝灰英长（批 4），纯核心四款皮肤在现有资产契约中没有 board/专属休息片段，故本批不新增假片段。

## 说明与边界

- 宿主 `src/catpack_host.h` 改为双包索引（IDR_CATPACK=900 批 1、IDR_CATPACK2=901 批 2），按皮肤查找所属包；默认开关更新为 `black,orange,golden,rabbit,dog,pug,dachshund,hamster`，批 3/4 七款仍走旧引擎。嵌入资源使用分布层 raw deflate（前 4 字节为解压长度），运行时由 miniz 栈式解压后加载，v1 包格式本身保持未压缩规范不变。
- 批 1 + 批 2 双包原始体积合计约 4.41 MB；这是迁移期过渡态，单包预算分别满足 ≤2.8 MB / ≤0.7 MB，发行 zip 仍压入 3.8 MB 硬上限内。全部 15 款迁入新引擎（#33/#34）时必须落地变体经典帧的合并/压缩策略，以同时满足单包 2.8 MB 与 zip 3.5 MB 目标。
- 验证：`spec/reports/batch2-conformance.json` 全绿；`tests/native/placement_test.exe` 15 皮肤 PASS；内嵌 deflate 资源探针验证双包加载与 batch2 片段求值；`spec/tests/batch2.test.cjs` 通过。

