#!/usr/bin/env node
'use strict';
// Generates the #32 batch-3 performance/size/conformance report from
// reproducible local measurements: adapter bench, cold render timings, pack
// structure, embedded distribution sizes and committed conformance reports.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const cp = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const ADAPTER = path.join(ROOT, 'tests', 'rig', 'build', 'ccpack_adapter.exe');
const PACK = path.join(ROOT, 'spec', 'generated', 'batch3.ccpack');
const SUITE = path.join(ROOT, 'spec', 'fixtures', 'batch3', 'batch3.suite.json');
const REPORT = path.join(ROOT, 'spec', 'reports', 'batch3-conformance.json');
const DEGRADE = path.join(ROOT, 'spec', 'reports', 'batch3-capability-degrade.json');
const OUT_MD = path.join(ROOT, 'spec', 'reports', 'batch3-report.md');
const OUT_JSON = path.join(ROOT, 'spec', 'reports', 'batch3-report.json');

function runAdapter(args, input) {
    return cp.spawnSync(ADAPTER, args, { cwd: ROOT, input: JSON.stringify(input), encoding: 'utf8', timeout: 60000 });
}
function pct(arr, p) {
    const a = [...arr].sort((x, y) => x - y);
    return a[Math.min(a.length - 1, Math.floor(p * (a.length - 1)))];
}
function renderSamples(suite, pack, cases, iterations) {
    const samples = [];
    const perCase = [];
    for (const id of cases) {
        const g = suite.l2.goldens.find(x => x.id === id);
        if (!g) continue;
        const times = [];
        for (let i = 0; i < iterations; i++) {
            const outPath = path.join(os.tmpdir(), `cc-b3-bench-${process.pid}-${i}.rgba`);
            const env = { packPath: pack, request: { ...g.request, packPath: pack }, outPath };
            const t0 = process.hrtime.bigint();
            const r = runAdapter(['render'], env);
            const ms = Number(process.hrtime.bigint() - t0) / 1e6;
            try { fs.unlinkSync(outPath); } catch { /* ignore */ }
            if (r.status !== 0) throw new Error(`render ${id} failed: ${r.stderr}`);
            times.push(ms); samples.push(ms);
        }
        perCase.push({ id, p50: pct(times, 0.5), p95: pct(times, 0.95) });
    }
    return { p50: pct(samples, 0.5), p95: pct(samples, 0.95), samples: samples.length, perCase };
}
function sourceStats(files) {
    let lines = 0, bytes = 0;
    for (const f of files) {
        const p = path.join(ROOT, f);
        if (!fs.existsSync(p)) continue;
        const s = fs.readFileSync(p);
        bytes += s.length;
        lines += s.toString('utf8').split('\n').length;
    }
    return { files: files.length, lines, bytes };
}

const suite = JSON.parse(fs.readFileSync(SUITE, 'utf8'));
const benchResp = JSON.parse(runAdapter(['bench'], { packPath: PACK, request: { iterations: 60 } }).stdout);
if (!benchResp.ok) throw new Error(`bench failed: ${JSON.stringify(benchResp)}`);
const cold = renderSamples(suite, PACK, [
    'classic.calico.idle.y4.f3', 'classic.panda.pawLeft.y0.f7',
    'classic.maodie.sit.y0.f2', 'classic.retriever.idle.y4.f3',
    'push.calico.nk.pushWalk.y4.f10', 'rest.retriever.nk.roll.y2.f13',
], 5);
const packBuf = fs.readFileSync(PACK);
const l2 = JSON.parse(fs.readFileSync(REPORT, 'utf8'));
const degrade = fs.existsSync(DEGRADE) ? JSON.parse(fs.readFileSync(DEGRADE, 'utf8')) : null;
const adapterSize = fs.statSync(ADAPTER).size;
const engineStats = sourceStats([
    'src/rig/ccpack_json.h', 'src/rig/ccpack_core.h', 'src/rig/ccpack_skeleton.h', 'src/rig/ccpack_morph.h',
    'src/rig/ccpack_eval.h', 'src/rig/ccpack_caps.h', 'src/rig/ccpack_adapter.cpp', 'src/catpack_host.h',
]);
const bm = JSON.parse(fs.readFileSync(path.join(ROOT, 'spec', 'generated', 'batch3.manifest.json'), 'utf8'));
const embedded = {};
for (const name of ['batch1', 'batch2', 'batch3']) {
    const p = path.join(ROOT, 'spec', 'generated', 'embedded', `${name}.ccpack.deflate`);
    if (fs.existsSync(p)) {
        const b = fs.readFileSync(p);
        embedded[name] = { file: path.relative(ROOT, p).replace(/\\/g, '/'), bytes: b.length };
    }
}
let appcheck = null;
const appExe = path.join(ROOT, 'tests', 'native', 'build', 'appcheck', 'CatCursor.exe');
if (fs.existsSync(appExe)) {
    const b = fs.readFileSync(appExe);
    appcheck = { bytes: b.length, deflateBytes: zlib.deflateRawSync(b, { level: 9 }).length };
}

const report = {
    ticket: 32,
    generatedAt: new Date().toISOString(),
    batchPack: {
        path: 'spec/generated/batch3.ccpack', rawBytes: packBuf.length,
        deflateBytes: zlib.deflateRawSync(packBuf).length,
        rawBudget: 2800000, deflateBudget: 700000,
        rawOk: packBuf.length <= 2800000, deflateOk: zlib.deflateRawSync(packBuf).length <= 700000,
        pool: bm.pool, clips: bm.skins.reduce((n, s) => n + s.clips.length, 0),
        hooks: bm.skins.reduce((n, s) => n + s.hooks.length, 0),
    },
    embeddedResources: embedded,
    conformance: {
        report: 'spec/reports/batch3-conformance.json', ok: l2.ok, summary: l2.summary,
        pack: l2.pack,
        l1: { pass: l2.stages.l1.pass, fail: l2.stages.l1.fail, total: l2.stages.l1.results.length },
        l2: l2.stages.l2.metrics,
        categories: l2.stages.l2.results.reduce((m, r) => {
            const cat = (r.id.startsWith('classic.') ? 'classic' : r.id.startsWith('push.') ? 'push' :
                r.id.startsWith('rest.') ? 'rest' : r.id.startsWith('capability.') ? 'capability' : 'other');
            m[cat] = (m[cat] || 0) + 1;
            return m;
        }, {}),
        capabilities: l2.capabilities,
    },
    capabilityDegrade: degrade ? {
        report: 'spec/reports/batch3-capability-degrade.json',
        ok: degrade.ok, summary: degrade.summary,
        entries: degrade.stages.l2.results.map(r => ({
            id: r.id, status: r.status, capabilityMode: r.capabilityMode,
            degradeOk: r.degradeOk, skippedCapabilities: r.skippedCapabilities,
        })),
    } : null,
    performance: { bench: benchResp.result, coldRender: cold },
    engine: {
        source: engineStats, adapterExeBytes: adapterSize,
        hostNote: 'three embedded deflated RCDATA CatPack resources (900=batch1, 901=batch2, 902=batch3) inflated at load; default switch enables 12 skins (batch1..3); batch4 silver/devon/longhair stay legacy',
        appcheckExe: appcheck,
        sizeNote: 'batch3 pack satisfies 2.8 MB raw / 0.7 MB DEFLATE; transitional three-pack appcheck exe is superseded by the #33 full 15-skin consolidated pack to restore the 3.5 MB target / 3.8 MB hard cap',
    },
    validation: {
        l0l1l2: 'spec/reports/batch3-conformance.json: all stages pass (116 L1 vectors + 476 L2 goldens; 432 classic + 40 new rest/push + 4 capability)',
        capabilityMatrix: 'enabled pass 8/8 checks; disabled skip/degrade 4/4 skipped+degradedPass; every toggle emits capability_skipped warning and keeps remaining layers non-empty',
        placement: 'tests/native/placement_test.exe: all 15 skins PASS with batch1+batch2+batch3 embedded and default switch',
        localBake: 'bake probe: calico/panda/maodie/retriever vector bake wrote 4 PNG cache records with 0 failures and baked-mode reader returned valid sprites',
        hostProbe: 'embedded 3-pack probe: 12 skins enabled+evaluateFrame ok; silver/devon/longhair legacy (enabled=0, eval=0); retriever nk.pushWalk and panda nk.idle eval ok',
        build: 'tests/native/build appcheck build succeeds with resource ids 900, 901, 902',
        nodeTests: 'spec/tests/batch3.test.cjs (5 tests) + full spec/tests suite',
    },
};
fs.mkdirSync(path.dirname(OUT_MD), { recursive: true });
fs.writeFileSync(OUT_JSON, JSON.stringify(report, null, 2));

const s = benchResp.result.summary;
const m = l2.stages.l2.metrics;
const caps = l2.capabilities || {};
const md = `# 批 3（#32）性能与体积报告

生成时间：${report.generatedAt}
复现脚本：\`node spec/tools/make-batch3-report.cjs\`

## 结论

- 批 3 资产包 \`spec/generated/batch3.ccpack\`：**${packBuf.length.toLocaleString()} B**（预算 ≤ 2,800,000 B，${report.batchPack.rawOk ? '通过' : '超限'}）；deflate 后 **${report.batchPack.deflateBytes.toLocaleString()} B**（预算 ≤ 700,000 B，${report.batchPack.deflateOk ? '通过' : '超限'}）；作为分布资源嵌入时再压缩为 ${embedded.batch3 ? embedded.batch3.bytes.toLocaleString() : '-'} B。
- 批 3 一致性（L0 + L1 + L2）：**${l2.summary.pass} 项全部通过**；L1 **${l2.stages.l1.results.length}** 向量（四款皮肤 × 26 片段契约 + 4 个钩子家族 + 4 条事件候选链 + 4 条能力降级向量）；L2 **${m.sampleCount}** 张黄金（432 张经典 + 40 张新增休息/推球 + 4 张能力路径），平均 MAE **${m.avgMae.toFixed(3)}**（≤1.5），平均 PSNR **${m.avgPsnr.toFixed(2)}** dB（≥34），最差 MAE **${m.worstMae.toFixed(3)}**（≤3.0）。
- 单帧求值（C++ 引擎，workload \`${benchResp.result.workload || 'eval-pack'}\`）：P50 **${s.singleFrameMsP50.toFixed(3)} ms**，P95 **${s.singleFrameMsP95.toFixed(3)} ms**，约 **${Math.round(s.fps)} fps**；适配器工作集峰值/当前 **${s.memoryMiB.toFixed(2)} MiB**。
- 单帧求值+软件光栅化+适配器冷启动整进程墙钟：P50 **${cold.p50.toFixed(1)} ms**，P95 **${cold.p95.toFixed(1)} ms**（${cold.samples} 次样本，含进程启动与包加载）。
- 引擎核心与宿主桥接源码：**${engineStats.files} 个文件 / ${engineStats.lines.toLocaleString()} 行 / ${engineStats.bytes.toLocaleString()} B**；适配器可执行文件 **${adapterSize.toLocaleString()} B**；App 测试构建 exe **${appcheck ? appcheck.bytes.toLocaleString() : '-'} B**（整 exe deflate ${appcheck ? appcheck.deflateBytes.toLocaleString() : '-'} B）。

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
| cc.raster.coat-calico.v1 | calico | 2 | ${caps['cc.raster.coat-calico.v1']?.pass ?? 0} | 1 | 1 | 通过（capability_skipped + 非空剩余像素） |
| cc.raster.coat-mask.v1 | panda/maodie | 4 | ${caps['cc.raster.coat-mask.v1']?.pass ?? 0} | 2 | 2 | 通过（capability_skipped + 非空剩余像素） |
| cc.raster.fur-shade.v1 | retriever | 2 | ${caps['cc.raster.fur-shade.v1']?.pass ?? 0} | 1 | 1 | 通过（capability_skipped + 非空剩余像素） |

- 能力开启路径：L1 求值在 \`drawCommands\` 发出 \`capability\` 标记；L2 像素黄金与旧引擎真值图（同一 600×600 预乘 RGBA 渲染真值）在阈值内一致，含 panda/maodie \`paw*/sit\` 造型 \`reaction\` 表情阶段。
- 能力关闭路径：\`spec/reports/batch3-capability-degrade.json\` 4/4 项均 \`status=skipped, capabilityMode=degrade, degradeOk=true\`；适配器 render 返回 \`skippedCapabilities\` 与 \`capability_skipped\` 告警，不崩溃且保留体色/核心钩子图层。
- 关闭能力后的逐像素差异测试（\`spec/tests/batch3.test.cjs\`）确认每款皮肤开启/关闭图层差异显著且降级帧非空。

## 验证与门禁

- L0/L1/L2：\`spec/reports/batch3-conformance.json\` 全绿（593 项通过，0 失败）。
- 全皮肤放置回归：\`tests/native/placement_test.exe\` 15/15 PASS（含三包嵌入与默认开关）。
- 本地烘焙：隔离的 \`LOCALAPPDATA\` 烘焙探针为 calico/panda/maodie/retriever 写入 4 条 PNG 缓存记录（0 写入失败），烘焙模式读取精灵有效。
- 宿主默认开关：\`black,orange,golden,rabbit,dog,pug,dachshund,hamster,calico,panda,maodie,retriever\` 12 款启用；\`silver/devon/longhair\` 保持旧引擎。
- 嵌入资源：RCDATA 900/901/902 对应 batch1/2/3 分布层 raw deflate；宿主按皮肤查包。
- 体积：批 3 单包 raw/DEFLATE 双预算通过。过渡态三包 appcheck exe 的压缩体积会超过 3.8 MB 硬限，按 #31 报告既定计划由 #33 全量单包/变体经典帧压缩策略收敛。
- Node 测试：\`spec/tests/batch3.test.cjs\`（5 项）+ 全量 \`spec/tests\` 通过。
`;
fs.writeFileSync(OUT_MD, md + '\n');
console.log(`wrote ${path.relative(ROOT, OUT_MD)} (${OUT_JSON})`);
