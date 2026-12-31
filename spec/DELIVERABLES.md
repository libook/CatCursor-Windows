# 规范 v1.0 必需交付物清单与审计

- 规范：`spec/SPEC.md` v1.0（Git 标签 `spec-v1.0`）
- 兼容资产格式：`1.0`（header major 1 / minor 0；适配器协议 v1）
- 参考转换器：`cc-animal-converter 0.2.0`；钩子编译器：`0.2.0`
- 参考资产锁定：`spec/generated/animals.ccpack`（568,496 B，sha256 `ee308dd4f1e6eba407d1772a8059b5c6f21d306ec557a9655b1f90bc3854894f`）+ `animals.manifest.json`（sha256 `a7ed028af34ba1af144cd7e534b052933ee01b6b09b3bf974f8c9af37dd3d14c`）
- 机器可读审计报告：`spec/reports/v1.0-audit.json` / `spec/reports/v1.0-audit.md`（由 `node spec/tools/audit-v1.cjs` 生成）

| 交付物 | 路径 | 审计要点 |
|---|---|---|
| 容器/数据/协议规范正文 | `spec/SPEC.md`、`spec/TERMS.md`、`GLOSSARY.md`、`spec/HOOK_IR.md`、`spec/ADAPTER_PROTOCOL.md`、`spec/CONVERTER.md` | 覆盖二进制布局、数据模型、片段契约/事件槽位、CCIR v1 与坐标语义、能力矩阵、版本/错误语义、转换器/validator/适配器/基准 schema；与实际实现（`0x0001`/`0x000F` 池压缩、`SPECS.skinSpecs`、7 能力、45 钩子）一致 |
| Schema | `spec/schemas/pack.schema.json`、`manifest.schema.json`、`adapter.schema.json`、`suite.schema.json`、`bench.schema.json`、`report.schema.json`、`size.schema.json` | JSON 合法、字段与 validator/适配器实际 wire format 对齐；pack schema 明确节 flags `0/1/15` 与 `SPECS.skinSpecs` |
| 参考转换器及 CLI 文档 | `spec/tools/convert-assets.cjs`、`spec/tools/lib/*`、`spec/CONVERTER.md` | 冷重算 `--check` 通过、字节确定性、内容哈希缓存、fail-closed；版本 `0.2.0` 与清单一致 |
| 独立 validator | `spec/tools/validate-pack.cjs` | 不依赖引擎；L0 容器/语义/引用/哈希/flags 校验；正负夹具通过 |
| 最小样例与正负夹具 | `spec/fixtures/valid/*`、`spec/fixtures/invalid/*`、`spec/fixtures/capability/*` | 最小合法包、清单交叉校验、未知节/能力告警、截断/越界/对齐/引用/主版本/哈希负例齐全 |
| L1 向量 | `spec/fixtures/conformance/all-skins.suite.json`（96 条）、`spec/fixtures/batch2|batch3|batch4/*.suite.json` | 覆盖 68 契约、yaw 边界、11 钩子家族、7 能力与缺能力降级、事件槽位候选链；冻结夹具 L0/L1 96/96 |
| 精选黄金帧 | `spec/fixtures/conformance/images/*.rgba.gz`（1,641 条）、`spec/fixtures/batch2|3|4/images/*.rgba.gz` | 600×600 预乘 RGBA8，附带 `imageSha256`/分类/非空像素；生产包全量 L2 1,641/1,641、批 4 645/645 |
| 能力矩阵 | `spec/SPEC.md` §7、`spec/tools/lib/capabilities.cjs` | 7 个能力（6 raster + 1 vector）的 id/版本/类型/适用皮肤/缺失行为与实现一致；降级 7/7 |
| Conformance runner 与适配器协议 | `spec/tools/conformance-runner.cjs`、`spec/tools/fixture-adapter.cjs`、`spec/ADAPTER_PROTOCOL.md` | 仅进程边界调用；`capabilities/eval/render/bench`；`--mode`/`--stages`/`--disable-capabilities`；报告 schema 校验 |
| 基准脚本与报告 schema | `spec/tools/bench-gate.cjs`、`spec/tools/bench-baseline.json`、`spec/tools/measure-size.cjs`、`spec/tools/check-size-gate.cjs`、`spec/schemas/{bench,report,size}.schema.json` | 同机同资产同负载 3 轮中位数对比手写基线（延迟/内存 ≤2×，fps ≥0.5×）；体积门禁通过 |
| 版本/哈希锁定与回滚 | `spec/tools/verify-compat-gates.cjs`、`tools/write-build-manifest.cjs`、`spec/reports/compatibility-report.json`、`spec/reports/build-manifest-appcheck.json` | 包哈希/格式版本/apiMajor=1 锁定；高主版本拒绝；未知能力跳过告警；旧包可读与成对回滚证据 |
| 发行包边界 | `tools/build.ps1`、`.github/workflows/release.yml`、`.github/workflows/spec-gates.yml` | 发行 zip 仅含 `CatCursor.exe`、`LICENSE`、`NOTICE.md`、`README.md`、`README.en.md`；不包含独立 `.ccpack` 或 `.rgba.gz` 黄金帧；内嵌资源仅位于 exe 内；PR 跑 `--check`/L0/L1/体积/单测/构建，nightly/release 跑 L2/回滚/3 轮基准/体积 |
| 许可与署名 | `LICENSE`、`NOTICE.md`、`spec/LICENSE`、`spec/NOTICE.md`、`src/third_party/miniz-LICENSE.txt` | MIT、上游项目与 fork 署名、音效/模型/miniz 许可、派生真值 NOTICE 完整；发行包携带根 NOTICE |
| 术语与 ADR | `GLOSSARY.md`、`spec/TERMS.md`、`docs/adr/*.md` | 术语一致；既有 ADR 0001–0007 约束保留，格式落地替代关系记录于新 ADR 0008 |
| 跨栈交接包 | `spec/handoff/README.md`、`spec/handoff/rust-m2.md`、`spec/handoff/mac-js-m3.md` | Rust M2（沿用现有 Direct2D 软件光栅 + Win32/Direct2D 呈现边界；`tiny-skia` 仅缓存 PNG 编解码）与 Mac/JS M3 接入步骤、夹具运行方式、官方 conformance 报告要求；不在本仓实现外部栈 |
| 验收证据 | `spec/reports/hardening-report.md`、`v1.0-audit.{json,md}`、`l1-fixture-conformance.json`、`l2-full-conformance.json`、`batch4-conformance.json`、`batch4-capability-degrade.json`、`performance-report.md`、`size-gate.json` | 全部门禁通过；规范 v1.0 审计 11/11；Node 全量 86/86（15 个测试文件，含 `finalization.test.cjs` 标签注解校验）；放置 15/15；烘焙探针 7/7；宿主单包探针 15/15 |

## 发布校验命令

```powershell
node spec/tools/convert-assets.cjs --skins all --classic-variants rabbit,dog,pug,dachshund,hamster,panda,maodie,retriever --out spec/generated --name animals --check
node spec/tools/validate-pack.cjs spec/generated/animals.ccpack --manifest spec/generated/animals.manifest.json
node spec/tools/verify-compat-gates.cjs
node spec/tools/bench-gate.cjs --runs 3
node spec/tools/check-size-gate.cjs --exe tests/native/build/appcheck/CatCursor.exe --zip tests/native/build/appcheck/CatCursor-Windows-x64.zip
node spec/tools/audit-v1.cjs
node --test --test-concurrency=1 spec/tests/conformance.test.cjs spec/tests/validator.test.cjs spec/tests/converter.test.cjs spec/tests/hook-compiler.test.cjs spec/tests/hook-coverage.test.cjs spec/tests/pool-budget.test.cjs spec/tests/conformance-fixtures.test.cjs spec/tests/cpp-engine.test.cjs spec/tests/batch1.test.cjs spec/tests/capability-raster.test.cjs spec/tests/batch2.test.cjs spec/tests/batch3.test.cjs spec/tests/batch4.test.cjs spec/tests/retirement.test.cjs spec/tests/finalization.test.cjs
```
