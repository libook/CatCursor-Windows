# Rust M2 交接说明

目标：在 `snowmanwa/CatCursor-Windows-rust` 中实现规范 v1.0 的独立 Rust 引擎与适配器，达到 L0/L1/L2 全通过、能力降级自然略过、同机基准可测；本仓不写入任何 Rust 代码。

## 定位与边界

- **首期渲染**：Rust 引擎使用 `tiny-skia` 做 600×600 软件光栅（RGBA8 预乘输出），像素结果与参考 C++ 适配器同口径验收；不追求复用 C++/D2D 代码，也不做 FFI 绑定。
- **Windows 呈现边界**：Win32 窗口/透明层/输入托盘等宿主壳层沿用 Rust 侧现有实现；位图最终通过 Direct2D 软件呈现路径显示（建议 `ID2D1DCRenderTarget` 或与现状一致的 software target，把 Windows 相关代码锁在 `platform/windows` 模块）。引擎层只接受请求、返回骨架/几何/绘制命令或 RGBA8，不感知 HWND。
- **不复制实现文件**：按数据结构/原语/坐标约定独立实现，不把 `src/rig/*` 的 C++ 代码逐行翻译成 Rust；`SPEC.md` 与 `HOOK_IR.md` 是唯一真值源。

## 建议模块划分

```
src/
  ccpack/
    mod.rs        # 头/ToC/校验/句柄
    section.rs    # 节解码、flags 0x0001/0x000F 池变换
    strings.rs
    frame.rs
    clip.rs
    contract.rs
    hook.rs       # CCIR v1 解码与执行
    capability.rs
  engine/
    eval.rs       # 求值入口（皮肤/片段/帧 -> pose/skeleton/geometry）
    draw.rs       # 57 核心 op + 20 DRAW sub-op 执行与绘制命令输出
    raster.rs     # tiny-skia 光栅器（按请求 width/height 输出；夹具为 600×600）
  bin/
    ccpack-adapter.rs  # 独立进程适配器
```

## 实施顺序

1. **解析与校验**：解析 64B 头、32B ToC；校验 magic/format major/endianness/headerSize、ToC 排序与不重叠、8 字节对齐、section CRC32、contentDigest（规则见 `spec/SPEC.md` §4）、引用边界、枚举合法值。`flags` 只接受 `0`、`0x0001`、`0x000F`，且非 0 仅限 FRAMES/TAILS；`0x000F` 解码顺序：raw inflate → 逆向 byteplane → 逆向 ±u32 delta（初始 0，按记录字段回加）得到密集记录。
2. **数据模型**：`SKINS`/`CLIPS`/`CONTRACTS`/`CAPABILITY_REFS`/`CAPABILITIES`/`HOOK_PROGRAMS`/`HOOK_CODE`/`EVENT_SLOTS`/`EVENT_CANDIDATES`；`SPECS` 可选，优先 `skinSpecs[skinKey]`，缺省回退 `animals`/`coats`（同名 first-wins）。字符串表偏移按字节 UTF-8、无终止符。
3. **求值**：帧间插值、尾段曲线复用、外观/姿态骨骼、`yawIndex 0..4`、`direction`（0..31 映射至角度）、几何/稳定包络/事件槽位候选；输出字段严格照 `eval` 响应与 `schemas/adapter.schema.json`（pose 70 个浮点值、skeleton、geometry、drawCommands、warnings、skippedCapabilities）。
4. **钩子执行**：按 `HOOK_PROGRAMS` 顺序调用 code offset；只实现声明支持的能力；未实现/被禁用的能力对应程序跳过并返回 `warnings` + `skippedCapabilities`，绘制流程不得中断。程序使用 f32/f64 的边界以 `HOOK_IR.md` 数值表为准；中间运算建议 f64，写回 pose 时按规范收窄。
5. **光栅**：tiny-skia 画布 600×600，先清零；按 drawCommands 顺序应用填充/描边/裁剪；最终输出**预乘 RGBA8**（straight→premul 使用 `(c*a+127)/255` 整数等价或 `floor(c*a/255+0.5)`；alpha 0 像素 RGB 必须为 0），并以小写 hex SHA-256 返回。
6. **适配器 CLI**：可执行文件按 `<adapter> capabilities|eval|render|bench` 调用；`capabilities` 不读 stdin，其余命令从 stdin 读取一个 UTF-8 JSON envelope（含 `protocolVersion`、`command`、`packPath`、`request`、`render` 的 `outPath`），向 stdout 打印一个 JSON 对象。响应统一为 `{protocolVersion:1, command, ok:true, result, skippedCapabilities?, warnings?}`；结构化失败用 `ok:false, error`。退出码：`0` 已处理（`ok:true` 或结构化 `ok:false`）、`1` 已处理但失败、`2` 用法/协议错误（非法 JSON/缺参数）、`3` 不支持的命令/特性；`capabilities` 必须退出 `0`。收到 `CC_PROTOCOL_DISABLE_CAPABILITIES` 时从 `capabilities` 省略这些 id，相关请求按跳过可选效果处理：返回 `ok:true`、列出 `skippedCapabilities`、带非空 `warnings`，并产出不崩溃的降级结果/渲染。stderr 仅写诊断日志。
7. **基准**：`bench` 的 `result` 遵循 `schemas/bench.schema.json`（`engine`、`packBytes`、`workloads[]`、`summary`，指标字段含 `singleFrameMsP50`、`singleFrameMsP95`、`firstFrameMs`、`skinSwitchMs`、`fps`、`memoryMiB` 等）；官方报告在同机执行 3 轮取中位数，并显式记录 Rust toolchain、CPU、OS 与是否 release 构建。不要为追基准数字引入 unsafe 未定义行为或跳校验。

## 常见坑与验收要点

- **CRC 是对存储字节（压缩后的 data）计算**，不是解压后；ToC 的 `offset/length/itemCount/stride/crc32/flags` 与实际不一致是最常见失败原因。
- **`contentDigest`** 的覆盖范围是文件头前 32 字节 + 偏移 64 起至 EOF 的原始字节（摘要字段 32..63 本身不参与），按 `SPEC.md` §4 计算；不要直接对整文件做 hash。
- **`stride` 是记录步长**（FRAMES 296、TAILS 156、SKINS 64 等），不是结构体对齐大小；所有多字节为 little-endian。
- **浮点与颜色取整**：`ROUND` 与颜色量化用 `floor(x+0.5)`，禁止依赖银行家舍入；颜色通道先 clamp [0,1] 再 `floor(v*255+0.5)`。最终输出预乘 RGBA8 时 alpha 为 0 的像素 RGB 必须为 0；细粒度的 Canvas 合成/裁剪顺序以 `HOOK_IR.md` §6 和 L2 黄金为准。
- **L1 浮点容差**：精确一致不现实，按 adapter 协议容差比较；L2 门槛是 `avgMAE ≤ 1.5`、`avgPSNR ≥ 34 dB`、`worstMAE ≤ 3.0`（600×600 预乘 RGBA，4 通道并集像素）。
- **高板/高分辨率**：不要自行缩放或修正裁剪框；完全按 pose/placement 参数执行（如 `rest.devon.nk.doze` 带 `board=1`/`height=113`）。
- **能力缺失**：能力 id 以 `spec/tools/lib/capabilities.cjs` 为准；未知能力/未知事件槽位解析时告警并跳过，不能拒绝整个包。

## 夹具与运行命令

```powershell
# 从规范合入提交处取得夹具后，在规范仓库根运行：
node spec/tools/conformance-runner.cjs --adapter target/release/ccpack-adapter.exe --pack spec/generated/all-skins.ccpack --suite spec/fixtures/conformance/all-skins.suite.json --stages l0,l1 --mode all --out rust-l1.json --markdown rust-l1.md

node spec/tools/conformance-runner.cjs --adapter target/release/ccpack-adapter.exe --pack spec/generated/animals.ccpack --suite spec/fixtures/conformance/all-skins.suite.json --stages l2 --mode all --out rust-l2.json --markdown rust-l2.md --timeout 900000

node spec/tools/conformance-runner.cjs --adapter target/release/ccpack-adapter.exe --pack spec/generated/batch4.ccpack --suite spec/fixtures/batch4/batch4.suite.json --stages l0,l1,l2 --mode all --out rust-batch4.json

node spec/tools/conformance-runner.cjs --adapter target/release/ccpack-adapter.exe --pack spec/generated/batch4.ccpack --suite spec/fixtures/batch4/batch4-capability-degrade.suite.json --stages l2 --disable-capabilities cc.raster.leg-shade.v1,cc.raster.ear-lining.v1,cc.raster.tail-material.v1 --out rust-degrade.json
```

如果适配器需要通过子命令指定包路径，以 `ADAPTER_PROTOCOL.md` 为准包装一层脚本传入；不要修改 runner 绕过协议。

## 官方 conformance 报告要求

Rust M2 交接 PR 至少附：

1. L0/L1（96/96）与 L2（1,641/1,641）JSON+Markdown 报告，含 `ok:true`、pack SHA-256、adapter 版本、环境信息、avg/worst 指标；
2. 批 4 645/645 与降级套件全部 `skipped` + `degradeOk`（若 7 能力均已实现，同时补跑 `CC_PROTOCOL_DISABLE_CAPABILITIES` 禁用全部 7 项的降级报告）；
3. 3 轮 `bench` 中位数摘要与 `bench.schema.json` 输出，附硬件/工具链；
4. 任何尚未实现的钩子/能力需在 PR 列明 id、受影响夹具数量、降级行为与计划，不得静默显示错误像素。
