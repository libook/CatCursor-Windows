# Mac/JS M3 交接说明

目标：在 Mac/JS 代码库（现有 macOS 版 CatCursor 或独立共享库）中实现规范 v1.0 的 JS 引擎与适配器，达到 L0/L1/L2 全通过、能力降级自然略过、同机基准可测；本仓不写入任何 Mac/JS 实现。

## 定位与边界

- 引擎拆成**纯数据/求值核心**（Node 与浏览器均可用，无 DOM 强依赖）与**光栅/呈现适配层**：
  - 求值核心：Uint8Array/DataView 解析 `.ccpack`，实现 ToC/section 解码、池变换、CCIR v1 解释器、7 个能力或降级逻辑；
  - 光栅层：优先使用现有 Mac 版 Canvas 渲染器的 Canvas2D 语义（浏览器 OffscreenCanvas 或 `node-canvas`/`@napi-rs/canvas` 等），但必须严格复用 `HOOK_IR.md` 的坐标、取整、颜色、描边、裁剪规则；
  - 呈现层：Mac 宿主（WKWebView/Canvas 或原生壳）只消费引擎结果，不在协议内依赖窗口状态。
- 不要直接 import C++ 生成头或 Windows 侧代码；`SPEC.md`、`HOOK_IR.md`、`ADAPTER_PROTOCOL.md` 与 `schemas/` 是唯一真值源。

## 建议模块划分

```
spec-js/（示例目录名，放在 Mac/JS 仓库内）
  src/ccpack/
    reader.js      # 头/ToC/CRC32/contentDigest/节解码/flags 0x0001/0x000F
    data.js        # SKINS/SPECS.skinSpecs/CLIPS/CONTRACTS/CAPABILITIES/HOOK_*
    ccir.js        # CCIR v1 解码与 VM（57 核心 op + 20 DRAW 子操作）
    capability.js  # 7 个能力实现/缺失降级
  src/engine/
    eval.js        # eval 请求 -> 结果（pose/skeleton/geometry/drawCommands）
    raster-canvas.js # drawCommands -> Canvas2D -> 预乘 RGBA8
    bench.js       # 基准负载与 bench.schema.json 结果
  bin/
    ccpack-adapter.mjs # 独立可执行适配器（node 运行）
```

## 实施顺序

1. **解析与校验**：Node 内置 `node:crypto` 做 SHA-256，`node:zlib.inflateRawSync` 解 raw DEFLATE（`flags=0x0001` 或 `0x000F` 的 payload 外层），`Buffer.readUInt32LE`/`readFloatLE`/`readDoubleLE` 读取 little-endian 数据。`contentDigest` 按 `SPEC.md` §4 覆盖文件头前 32 字节 + 偏移 64 起至 EOF；CRC32 对存储（压缩）字节计算；`flags` 仅 `0/1/15` 且仅 FRAMES/TAILS；`0x000F` 逆向顺序：inflateRaw → 逆向 byteplane → 逆向 u32 delta（初值 0）→ 密集记录。
2. **数据装载**：`FRAMES` 是全包共享的帧池（stride 296）；`CLIPS` 的 `frameStart` 是 `FRAMES` 池中的全局帧下标，请求的绝对帧为 `clip.frameStart + yawIndex * (frameCount / direction) + frame`；`CLIPS[].contractIndex` 指向 `CONTRACTS` 项；`SPECS.skinSpecs[skinKey]` 优先于 `animals`/`coats`（同名 first-wins）；`SKINS` 按 `clipStart/clipCount`、`capabilityStart/capabilityCount` 切片，具体字段偏移以 `schemas/pack.schema.json` 为准；`HOOK_PROGRAMS` 的 `codeOffset` 相对于 `HOOK_CODE` 节起始；字符串偏移指向 `STRINGS` 字符串项起始字节。解析阶段的未知节/未知能力/未知槽位告警并跳过，不要抛错。
3. **求值与渲染**：实现 `eval`/`render` 前先跑通冻结夹具 L1；`render` 把请求的 `width`/`height`（默认 600×600）画布清零为透明，执行 drawCommands，随后转成**预乘 RGBA8**：`r = floor(R*A/255 + 0.5)`（等价 `Math.floor((R*A + 127.5)/255)`；alpha=0 时 RGB 强制 0），写 `outPath` 原始字节（无文件头）并在 `result` 返回 `{width,height,format:"rgba8-premul",bytes,sha256}`。JS 侧不要依赖 Canvas 默认的黑底/白底，也不要留 `devicePixelRatio` 缩放或模糊滤镜。
4. **能力与降级**：按 `capabilities` 声明如实实现 7 个能力（`spec/tools/lib/capabilities.cjs` 为准）；`CC_PROTOCOL_DISABLE_CAPABILITIES` 命中时从声明中剔除，相关请求返回 `ok:true`、`skippedCapabilities`、非空 `warnings` 和降级结果；`EVENT_SLOTS` 无匹配候选时返回 `selectedSlot:null`（自然略过）。
5. **适配器协议**：入口是可由 Node 启动的脚本（`<adapter> capabilities|eval|render|bench`），`capabilities` 不读 stdin 输出单 JSON；其余命令从 stdin 读取一个 envelope（含 `packPath` 与 `request`，`render` 另有 `outPath`），stdout 输出单 JSON 对象。退出码 `0/1/2/3` 含义、结构化失败、stderr 日志严格遵循 `ADAPTER_PROTOCOL.md` §1–§6；响应顶层带 `protocolVersion:1`、`command`、`ok`、`result`，必要时 `skippedCapabilities`/`warnings`。
6. **基准**：`bench` 结果遵循 `schemas/bench.schema.json`；官方报告连续跑 3 轮取中位数，记录 Node 版本、OS/架构、是否使用 GPU 加速（普通 conformance 用 CPU 光栅更可比）。
7. **Mac 宿主接入建议**：先把 `bin/ccpack-adapter.mjs` 接入 CI/验收，再把 `eval.js`/`raster-canvas.js` 作为包内引擎接入现有 Mac 主循环；运行时只使用打包后的单包资产，开发期保留 L1/L2 门禁，不让完整 15 款包和黄金帧进入发行包。

## 常见坑与验收要点

- **read/write Buffer 下标**：Node 的 `Buffer.readUInt32LE(offset)` 边界检查严格；所有 section offset 是相对文件起点，字符串表内偏移是相对 STRINGS 节起点（以 `SPEC.md` 为准）。
- **inflateRaw vs gzip**：包内压缩是 raw DEFLATE（RFC1951，无 zlib/gzip 头），只能用 `inflateRawSync`；`.rgba.gz` 夹具才是 gzip。
- **Canvas 语义差异**：浏览器/`node-canvas` 的填充抗锯齿、渐变插值、stroke 线帽可能与 Skia 有几个像素级差异；必须用 L2 指标验证（`avgMAE ≤ 1.5`、`avgPSNR ≥ 34 dB`、`worstMAE ≤ 3.0`），不要靠改夹具阈值达标。若超出阈值，逐条对照 `HOOK_IR.md` §6 的取整/颜色/描边规则，并用差异图定位先修复几何/裁剪/取整错误。
- **预乘转换**：`getImageData` 返回 straight alpha，写入原始文件前必须逐通道预乘并用统一 `floor(x+0.5)` 取整；`putImageData` 不做变换，渲染前显式 `setTransform(1,0,0,1,0,0)`、重置 `globalAlpha=1`、清透明背景。
- **高板/事件槽位**：不要自行裁剪或改 `board`/`lift` 几何；`eventSlot` 选择按候选顺序取第一个角色匹配且片段存在的候选，优先级/顺序以 `CLIPS`/`CONTRACTS` 与 suite 向量为准。
- **宽高与内存**：`600*600*4 = 1,440,000` 字节；大画布请求按协议处理，但基准/夹具固定 600×600。

## 夹具与运行命令

```powershell
# L0 + L1（冻结夹具，96 向量）
node spec/tools/conformance-runner.cjs --adapter path/to/ccpack-adapter.mjs --pack spec/generated/all-skins.ccpack --suite spec/fixtures/conformance/all-skins.suite.json --stages l0,l1 --mode all --out mac-l1.json --markdown mac-l1.md

# L2 全量（生产包，1641 黄金帧）
node spec/tools/conformance-runner.cjs --adapter path/to/ccpack-adapter.mjs --pack spec/generated/animals.ccpack --suite spec/fixtures/conformance/all-skins.suite.json --stages l2 --mode all --out mac-l2.json --markdown mac-l2.md --timeout 900000

# 批 4（645 样本）
node spec/tools/conformance-runner.cjs --adapter path/to/ccpack-adapter.mjs --pack spec/generated/batch4.ccpack --suite spec/fixtures/batch4/batch4.suite.json --stages l0,l1,l2 --mode all --out mac-batch4.json

# 能力降级
node spec/tools/conformance-runner.cjs --adapter path/to/ccpack-adapter.mjs --pack spec/generated/batch4.ccpack --suite spec/fixtures/batch4/batch4-capability-degrade.suite.json --stages l2 --disable-capabilities cc.raster.leg-shade.v1,cc.raster.ear-lining.v1,cc.raster.tail-material.v1 --out mac-degrade.json
```

## 官方 conformance 报告要求

Mac/JS M3 交接 PR 至少附：

1. L0/L1（96/96）与 L2（1,641/1,641）JSON + Markdown 报告，`ok:true`，含 pack SHA-256、adapter/engine 版本与 `stack:"js"`、环境信息（Node、OS、Canvas 实现）与 `avgMae`/`avgPsnr`/`worstMae`；
2. 批 4 645/645 与能力降级套件全部对应条目 `skipped` + `degradeOk`（若 7 能力均已实现，另跑禁用全部 7 能力的环境变量降级报告）；
3. `bench` 3 轮中位数摘要与符合 `bench.schema.json` 的结果；
4. 若采用 Canvas2D 光栅，注明浏览器/`node-canvas` 版本；未能满足 L2 门槛的条目按 id/分类如实列出原因与后续计划，不得修改黄金帧或阈值绕过。
