# 跨栈接入交接包（规范 v1.0）

适用对象：Rust M2 与 Mac/JS M3 外部实现。本仓库只提供规范、参考资产、夹具与验收工具，不实现外部栈代码。

## 1. 固定版本与资产锁定

- 规范版本：`1.0`，Git 标签 `spec-v1.0`（格式 `1.0`，header `formatMajor=1 / formatMinor=0`，适配器协议 `protocolVersion=1`）。
- 参考转换器/钩子编译器：`0.2.0`。
- 生产参考包：`spec/generated/animals.ccpack`（15 款、18,258 帧、493 片段、45 钩子程序、7 能力；568,496 B，sha256 `ee308dd4f1e6eba407d1772a8059b5c6f21d306ec557a9655b1f90bc3854894f`）。
- 冻结夹具包：`spec/generated/all-skins.ccpack`（L1 96 向量的黄金参考包）；批 4 包：`spec/generated/batch4.ccpack`（645 样本 + 高板几何）。
- 清单锁定：`spec/generated/animals.manifest.json`（sha256 记录在 `spec/SPEC.md` 头部）。外部栈开发初期优先对齐 `animals.ccpack` 全量 L2；L1 冻结套件按夹具声明使用 `all-skins.ccpack`。

## 2. 必读文档与交付物

1. [`../SPEC.md`](../SPEC.md)：容器布局、节 flags（`0` / `0x0001` / `0x000F` 无损池变换）、数据模型、契约枚举、能力矩阵、错误语义。
2. [`../HOOK_IR.md`](../HOOK_IR.md)：CCIR v1 57 核心 op + 20 DRAW sub-op、字段 wire ID、坐标空间与取整/填充规则。
3. [`../ADAPTER_PROTOCOL.md`](../ADAPTER_PROTOCOL.md)：`capabilities` / `eval` / `render` / `bench` 进程协议、退出码、降级测试环境变量 `CC_PROTOCOL_DISABLE_CAPABILITIES`。
4. [`../schemas/`](../schemas/)：`pack`/`manifest`/`adapter`/`suite`/`bench`/`report`/`size` JSON schema。
5. [`../DELIVERABLES.md`](../DELIVERABLES.md) 与 [`../reports/v1.0-audit.md`](../reports/v1.0-audit.md)：交付物清单与审计证据。

## 3. 适配器接入步骤（通用）

1. 实现 pack 解析与校验：64B 头、ToC 32B 项、SHA-256 contentDigest、节 CRC32、对齐/边界/枚举/引用检查；遇到 `flags=0x0001/0x000F` 的 FRAMES/TAILS 先 raw inflate 再做逆向 planar+delta32+byteplane 变换；高主版本拒绝、未知节/未知能力/未知槽位跳过并告警。
2. 实现数据求值：按 `SKINS`→`SPECS.skinSpecs[skinKey]`（缺省回退 animals/coats）取规格与缩放；`CLIPS`/`CONTRACTS` 取帧区间、时长、循环；共享帧/尾池按索引读取；执行 CCIR v1 程序与 7 个可选能力（或声明缺失并走降级）。
3. 提供独立可执行适配器，实现 `capabilities`、`eval`、`render`、`bench`（stdin/stdout JSON，协议版本 1）。`eval` 返回 pose(70)/skeleton/geometry/drawCommands/warnings/skippedCapabilities；`render` 写 600×600 预乘 RGBA8 原始字节并返回 sha256；`bench` 返回 `schemas/bench.schema.json` 形状结果。
4. 在仓库根（或复制出的规范测试环境）运行 L0/L1/L2 与能力降级检查，保存官方报告。

## 4. 夹具运行方式

```powershell
# L0 + L1（冻结夹具，96 向量）
node spec/tools/conformance-runner.cjs --adapter <你的适配器路径> --pack spec/generated/all-skins.ccpack --suite spec/fixtures/conformance/all-skins.suite.json --stages l0,l1 --mode all --out rust-l1.json --markdown rust-l1.md

# L2 全量（生产包，1641 黄金帧）
node spec/tools/conformance-runner.cjs --adapter <你的适配器路径> --pack spec/generated/animals.ccpack --suite spec/fixtures/conformance/all-skins.suite.json --stages l2 --mode all --out rust-l2.json --markdown rust-l2.md --timeout 900000

# 批 4（645 样本：高板几何/能力降级/新休息与推球）
node spec/tools/conformance-runner.cjs --adapter <你的适配器路径> --pack spec/generated/batch4.ccpack --suite spec/fixtures/batch4/batch4.suite.json --stages l0,l1,l2 --mode all --out rust-batch4.json

# 能力降级（7 个 requires 项应全部 skipped + degradedPass）
node spec/tools/conformance-runner.cjs --adapter <你的适配器路径> --pack spec/generated/batch4.ccpack --suite spec/fixtures/batch4/batch4-capability-degrade.suite.json --stages l2 --disable-capabilities cc.raster.leg-shade.v1,cc.raster.ear-lining.v1,cc.raster.tail-material.v1 --out rust-degrade.json
```

也可直接复用协议自测：`node spec/tools/conformance-runner.cjs --adapter spec/tools/fixture-adapter.cjs --suite <suite> ...`。

## 5. 官方 conformance 报告要求

外部栈 PR/交接必须提交 JSON + Markdown 报告（由 `conformance-runner.cjs --out --markdown` 生成）并满足：

- 报告包含 `adapter` 身份/栈名/版本、`environment`、`pack` SHA-256 与 `formatVersion`、suite 名称、schemaVersion；
- L0 通过；L1 **96/96** 通过（浮点容差按协议）；L2 全量 **1,641/1,641** 通过，且报告记录 `avgMae`/`avgPsnr`/`worstMae` 及阈值；批 4 **645/645**；
- `capabilities` 必须如实声明 7 个能力中已实现的集合；未声明能力对应条目必须记为 `skipped` + `degradeOk:true`（`degradedPass`），不得崩溃或漏告警；若 7 个全部实现，则降级测试仍需通过 `CC_PROTOCOL_DISABLE_CAPABILITIES` 验证；
- `bench` 结果遵循 `bench.schema.json`，交付同机同资产同负载 3 轮中位数的性能摘要（参考 C++ 基线见 `spec/tools/bench-baseline.json` 与 `spec/reports/performance-report.md`）；
- 报告 `ok:true`、退出码 0，无未解释的 fail/skipped（能力降级跳过除外）；将报告路径与资产包/适配器 SHA-256 写入交接 PR 说明。

## 6. 分栈指南

- Rust M2：[`rust-m2.md`](rust-m2.md)
- Mac/JS M3：[`mac-js-m3.md`](mac-js-m3.md)
