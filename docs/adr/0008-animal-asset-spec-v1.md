# 跨栈动物资产规范 v1.0 与包驱动实现落地

CatCursor 需要让 Windows C++、Rust 与 Mac/JS 共享同一份动物资产，并在新增动物/动作时不回归旧动作、缺动作或能力时自然略过、控制单包与发行物体积。经过 wayfinder 决策、规范编写与 M0 实现（#21–#34），v1.0 将资产固化为单一 `.ccpack` 二进制容器与配套 JSON 清单，引擎以包内 `SKINS`/`SPECS`/`CLIPS`/`CONTRACTS`/`CAPABILITIES`/`HOOK_PROGRAMS` 数据和 CCIR v1 原语程序驱动；Windows 宿主以单一内嵌 `animals.ccpack.deflate` 为唯一默认路径，旧生成头、旧导出器、旧指纹表和迁移开关全部退役。此 ADR 记录对既有 ADR 实现细节的替代关系，不改变旧 ADR 的架构约束。

## 决策

- 资产格式 v1.0：64 字节小端头 + 32 字节类型化 ToC（按类型升序、8 字节对齐、CRC32/contentDigest 校验）；必需节包含字符串表、共享帧/尾池、皮肤、片段、契约、能力引用/注册表、CCIR v1 钩子程序/代码与事件槽位/候选。
- 无损池压缩：仅 `FRAMES`/`TAILS` 支持 ToC `flags` `0x0001`（raw DEFLATE）与 `0x000F`（planar + delta32 + byteplane + raw DEFLATE），不引入有损量化；旧无标志包保持原字节兼容。
- 数据与语义分离：`SPECS.skinSpecs[<skinKey>]` 为皮肤精确规格与缩放真值，修复同名动物/毛色覆盖；片段契约枚举与能力 id 语法由 validator L0 强制；`CAPABILITIES` 登记 7 个可选能力（6 raster + 1 vector），缺能力/缺槽位跳过并告警。
- 验收与锁定：L0 validator、L1 纯求值、L2 600×600 预乘 RGBA 黄金（阈值 `avgMAE≤1.5`、`avgPSNR≥34dB`、`worstMAE≤3.0`）、独立进程适配器协议、3 轮同机同资产中位数性能门禁、体积预算（全量包 raw≤2.8MB / DEFLATE≤0.7MB，发行 zip 目标≤3.5MB / 硬上限3.8MB）与包/清单/内嵌包装/构建清单哈希锁定。
- 跨栈推广：规范正文、schema、validator、转换器、fixtures、runner 与衔接文档构成规范包；Rust M2 与 Mac/JS M3 以独立仓库实现同一适配器协议，不在本仓实现外部栈。

## 与既有 ADR 的关系

- ADR 0001：继续遵守 C++ 实时矢量、可选本地烘焙、单包 <4 MB、不引入预烘焙位图资源的约束；原后果中依赖的 `export_animals.cjs`、生成头与 clip 表由 `.ccpack` 转换器与包驱动引擎替代。
- ADR 0002：新休息周期仍按皮肤能力/片段可用性启用，能力集合现以包内 `CAPABILITY_REFS`/片段显式表达，缺失动作自然略过。
- ADR 0003/0004：安装目录、单包单仓库更新与发布资产命名契约不变；新增 spec 门禁与构建清单不改变更新器协议。
- ADR 0005：契约字段（角色/放置/步态族/过渡策略）成为包内 `CONTRACTS` 数据；宿主状态机、稳定包络与姿态混合门禁继续有效。
- ADR 0006：参考 Windows 宿主保持 D2D 软件光栅边界；跨栈规范不绑定 D2D/平台 API。
- ADR 0007：多线程本地烘焙缓存格式与线程安全边界不变，烘焙输入改为包驱动帧求值。

## Consequences

- 新增动物/动作需要更新上游数据/注册表并重跑转换器；`--check` 是唯一漂移门禁，`git` 中不再提交逐语言生成头。
- 修改包结构/flags/原语/语义必须升格式 major，并同步更新规范、schema、validator 与交接文档。
- 发行 zip 不包含独立 `.ccpack` 或黄金帧文件；单包以内嵌资源形式存在于 exe 中，完整测试包/黄金帧仅用于开发与 CI 门禁。
