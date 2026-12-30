# CatCursor 跨栈动物资产规范包

这里是 CatCursor 跨技术栈动物资产格式与引擎规范的独立交付目录。

## 目录

- `SPEC.md` — 规范正文（容器、数据模型、版本与错误语义、验收分层；钩子原语/适配器细节随 M0 工单补全）
- `TERMS.md` — 格式层术语；行为与外观术语沿用仓库根 `GLOSSARY.md`
- `NOTICE.md`、`LICENSE` — MIT 许可与上游署名
- `schemas/pack.schema.json` — `.ccpack` 二进制布局的机器可读描述
- `schemas/manifest.schema.json` — 资产清单 JSON Schema
- `tools/lib/catpack.cjs` — 无依赖的容器读写/哈希/CRC 工具库
- `tools/validate-pack.cjs` — 独立 L0 validator CLI
- `tools/make-fixtures.cjs` — 生成确定性正负夹具与清单
- `fixtures/` — 最小合法夹具、未知节/未知能力夹具、各类非法夹具
- `tests/` — validator 自动测试

## 使用

```powershell
# 校验一个资产包（可选交叉校验 JSON 清单）
node spec/tools/validate-pack.cjs spec/fixtures/valid/minimal.ccpack
node spec/tools/validate-pack.cjs spec/fixtures/valid/minimal.ccpack --manifest spec/fixtures/valid/minimal.manifest.json

# 重新生成夹具（输出字节确定性）
node spec/tools/make-fixtures.cjs

# 运行规范工具测试
node --test spec/tests/validator.test.cjs
```

退出码：`0` 通过（允许未知节/未知能力告警），`1` 校验失败，`2` 用法或 I/O 错误。

## 当前状态

M0 首个切片（工单 #21）：容器/清单 schema、独立 validator、正负夹具与测试。后续工单将在此规范包内继续加入参考转换器、L1/L2 夹具、conformance runner、基准脚本与 v1.0 定稿。
