# #34 默认路径收敛、退役与硬化验收证据

生成时间：2026-12-30T18:58:38.925Z
复现脚本：`node spec/tools/make-hardening-report.cjs`（需先生成 size/compat/bench/conformance 报告）

## 结论：全部通过

- **唯一默认路径**：`src/catpack_host.h` 仅加载内嵌 `animals.ccpack`（`kMaxPacks=1`），无 `CATCURSOR_NEW_RIG` / `enabledForSkin` 迁移开关；`graphics.h` / `clips.h` / `pet.h` 只走包驱动的 rest/clip/几何/能力路径；`rig_animals.h` 从包内 `SKINS` 与 `SPECS.skinSpecs` 动态构建 15 款规格。
- **退役文件**：9 个旧文件全部删除（`src/rig/animals_gen.h`、`src/rig/rest_clips_gen.h`、`src/rig/port-manifest.json`、`tools/rig/export_animals.cjs`、`tools/rig/export_rest_clips.cjs`、`tools/rig/known_hooks.json`、`tools/rig/golden_regress.cjs`、`tests/rig/rig_test.cpp`、`tests/rig/build_test.cmd`）；生成物仅保留 `.ccpack` + JSON 清单/覆盖报告；`app.rc` 仅嵌入单一 `animals.ccpack.deflate`。
- **数据修复**：`SPECS.skinSpecs` 按皮肤 key 精确解析，修复 local golden 与 retriever golden 同名冲突；upstream retriever 使用 upstreamAnim rig（skull [26.4,21.6,21.2]、scale 1.04）；重生成 `animals.ccpack`（568,496 B，sha256 `ee308dd4f1e6eba4…`）与 `batch4.ccpack`（2,416,008 B）。
- **体积**：animals raw 568,496 B ≤ 2.8 MB、deflate 413,433 B ≤ 0.7 MB；batch4 raw 2,416,008 B、deflate 419,304 B；appcheck exe raw 4,254,208 B / DEFLATE9 3,190,456 B、发行 zip 3,217,280 B（可部署体积即 exe DEFLATE9 与 zip 均 **≤ 3.5 MB 目标且 ≤ 3.8 MB 硬上限**；本地以与 release 相同 MSVC 参数构建 appcheck，未覆盖运行中的 dist exe）。
- **一致性**：冻结夹具 L0/L1 **96/96 通过**（96 向量）；生产包 L2 **1641/1641 通过**（平均 MAE 0.840、平均 PSNR 37.64 dB、最差 MAE 2.040）；批 4 L0/L1/L2 **645 项全过**；能力关闭降级 **7/7 degradedPass**。
- **兼容/回滚**：`verify-compat-gates.cjs` 四项全过——包哈希/格式版本/apiMajor=1 锁定、改造 header 为 major=2 被拒、STRINGS 改为未知能力后跳过并告警且不发 capability 命令、旧 batch1..4 包可读 + 成对回滚（新引擎解码旧包、旧参考结果匹配）。
- **性能**：同机同资产同负载 3 轮中位数——首帧 0.495 ms、单帧 P50 0.500 ms、P95 1.191 ms、切皮肤 1.191 ms、fps 2000.8、内存 22.09 MiB；全部满足相对手写 C++ 基线 ≤2× 延迟 / ≥0.5× fps 门槛。
- **构建记录与 CI**：`tools/write-build-manifest.cjs` 写入引擎 apiMajor=1、pack/manifest/embedded/exe/zip 哈希；PR 工作流 `spec-gates.yml` 跑 `--check` + L0/L1 + 体积 + 单元测试 + 构建；nightly/release 跑 L2 全量 + 兼容回滚 + 3 轮基准 + 体积门禁；`release.yml` 同步接入。
- **宿主探针**：tests/native/build/placement_test.exe: all 15 skins PASS (run 2026-12-30)；tests/native/build/host_pack_probe2.exe: single loaded pack, all 15 skins eval ok; devon nk.doze board=1 height=113; retriever pushWalk ok；tests/native/build/bake_probe.exe isolated LOCALAPPDATA: 7/7 skins written+read, 0 failures。

## 门禁明细

| 门禁 | 结果 |
|---|---|
| 退役文件检查 | PASS |
| 源码唯一默认路径检查 | PASS |
| 生成物/资源检查 | PASS |
| CI/发布工作流检查 | PASS |
| 体积门禁 | PASS |
| 兼容/回滚门禁 | PASS |
| 3 轮性能门禁 | PASS |
| L1 夹具一致性（96） | PASS |
| L2 全量一致性（1641） | PASS |
| 批 4 一致性（645） | PASS |
| 能力降级（7/7） | PASS |
| 构建清单哈希锁定 | PASS |
