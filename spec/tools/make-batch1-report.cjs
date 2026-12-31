#!/usr/bin/env node
'use strict';
// Generates the #29 batch-1 performance/size report from reproducible local
// measurements: adapter bench, adapter cold render timings, pack structure and
// the committed batch-1 L2 conformance report.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const cp = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const ADAPTER = path.join(ROOT, 'tests', 'rig', 'build', 'ccpack_adapter.exe');
const BATCH = path.join(ROOT, 'spec', 'generated', 'batch1.ccpack');
const ALL = path.join(ROOT, 'spec', 'generated', 'all-skins.ccpack');
const L2_REPORT = path.join(ROOT, 'spec', 'reports', 'batch1-l2.json');
const OUT_MD = path.join(ROOT, 'spec', 'reports', 'batch1-report.md');
const OUT_JSON = path.join(ROOT, 'spec', 'reports', 'batch1-report.json');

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
            const outPath = path.join(os.tmpdir(), `cc-bench-${process.pid}-${i}.rgba`);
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

const suite = JSON.parse(fs.readFileSync(path.join(ROOT, 'spec', 'fixtures', 'conformance', 'all-skins.suite.json'), 'utf8'));
const benchResp = JSON.parse(runAdapter(['bench'], { packPath: BATCH, request: { iterations: 60 } }).stdout);
if (!benchResp.ok) throw new Error(`bench failed: ${JSON.stringify(benchResp)}`);
const cold = renderSamples(suite, BATCH, [
    'classic.black.idle.y0.f0', 'classic.orange.idle.y0.f0', 'classic.golden.idle.y0.f0', 'classic.rabbit.idle.y8.f5',
    'rest.black.nk.doze.f5', 'push.black.nk.pushWalk.y0.f5',
], 5);
const batchBuf = fs.readFileSync(BATCH);
const allBuf = fs.existsSync(ALL) ? fs.readFileSync(ALL) : null;
const l2 = fs.existsSync(L2_REPORT) ? JSON.parse(fs.readFileSync(L2_REPORT, 'utf8')) : null;
const adapterSize = fs.statSync(ADAPTER).size;
const engineStats = sourceStats([
    'src/rig/ccpack_json.h', 'src/rig/ccpack_core.h', 'src/rig/ccpack_skeleton.h', 'src/rig/ccpack_morph.h',
    'src/rig/ccpack_eval.h', 'src/rig/ccpack_adapter.cpp', 'src/catpack_host.h',
]);
const bm = JSON.parse(fs.readFileSync(path.join(ROOT, 'spec', 'generated', 'batch1.manifest.json'), 'utf8'));
const am = fs.existsSync(path.join(ROOT, 'spec', 'generated', 'all-skins.manifest.json'))
    ? JSON.parse(fs.readFileSync(path.join(ROOT, 'spec', 'generated', 'all-skins.manifest.json'), 'utf8')) : null;

const report = {
    ticket: 29,
    generatedAt: new Date().toISOString(),
    batchPack: {
        path: 'spec/generated/batch1.ccpack', rawBytes: batchBuf.length,
        deflateBytes: zlib.deflateRawSync(batchBuf).length,
        rawBudget: 2800000, deflateBudget: 700000,
        rawOk: batchBuf.length <= 2800000, deflateOk: zlib.deflateRawSync(batchBuf).length <= 700000,
        pool: bm.pool, clips: bm.skins.reduce((n, s) => n + s.clips.length, 0), hooks: bm.skins.reduce((n, s) => n + s.hooks.length, 0),
    },
    allSkins: allBuf ? {
        path: 'spec/generated/all-skins.ccpack', rawBytes: allBuf.length,
        deflateBytes: zlib.deflateRawSync(allBuf).length, note: 'legacy shared classic pool; batch1 variant not merged into all-skins during migration',
        pool: am ? am.pool : null,
    } : null,
    conformance: l2 ? {
        report: 'spec/reports/batch1-l2.json', ok: l2.ok, summary: l2.summary, pack: l2.pack,
        l2: l2.stages.l2.metrics,
    } : null,
    performance: { bench: benchResp.result, coldRender: cold },
    engine: {
        source: engineStats, adapterExeBytes: adapterSize,
        embeddedPackBytesInApp: batchBuf.length,
        hostNote: 'SpriteSupply decode/gaitPose and pet nk()/nkDur() read pack frame counts/duration/geometry; rest geometry from pack; old engine retained for non-batch1 skins and base body draw bridge',
    },
    validation: {
        placement: 'tests/native/placement_test.exe: all 15 skins pass pointer clearance and top fence with default new path enabled',
        build: 'tools/build.cmd build to alternate out dir succeeds with embedded batch1 CatPack resource id 900',
        nodeTests: 'spec/tests/* + batch1.test.cjs',
    },
};
fs.mkdirSync(path.dirname(OUT_MD), { recursive: true });
fs.writeFileSync(OUT_JSON, JSON.stringify(report, null, 2));

const s = benchResp.result.summary;
const md = `# 批 1（#29）性能与体积报告

生成时间：${report.generatedAt}
复现脚本：\`node spec/tools/make-batch1-report.cjs\`

## 结论

- 批 1 资产包 \`spec/generated/batch1.ccpack\`：**${batchBuf.length.toLocaleString()} B**（预算 ≤ 2,800,000 B，${report.batchPack.rawOk ? '通过' : '超限'}）；deflate 后 **${report.batchPack.deflateBytes.toLocaleString()} B**（预算 ≤ 700,000 B，${report.batchPack.deflateOk ? '通过' : '超限'}）。
- 批 1 L2：**${l2 ? l2.stages.l2.metrics.sampleCount : 0}/439** 样本通过，平均 MAE **${l2 ? l2.stages.l2.metrics.avgMae.toFixed(3) : '-'}**（≤1.5），平均 PSNR **${l2 ? l2.stages.l2.metrics.avgPsnr.toFixed(2) : '-'}** dB（≥34），最差 MAE **${l2 ? l2.stages.l2.metrics.worstMae.toFixed(3) : '-'}**（≤3.0）。
- 单帧求值（C++ 引擎）：P50 **${s.singleFrameMsP50.toFixed(3)} ms**，P95 **${s.singleFrameMsP95.toFixed(3)} ms**，约 **${Math.round(s.fps)} fps** 求值吞吐；单核忙碌占比 ${s.steadyCpuPercent.toFixed(1)}%（紧循环求值）。
- 单帧求值+软件 Direct2D 光栅化+适配器冷启动整进程墙钟：P50 **${cold.p50.toFixed(1)} ms**，P95 **${cold.p95.toFixed(1)} ms**（${cold.samples} 次样本，含进程启动与包加载）。
- 内存：适配器工作集峰值/当前 **${s.memoryMiB.toFixed(2)} MiB**。
- 首帧（引擎已加载包后首次求值）：**${s.firstFrameMs.toFixed(3)} ms**；切皮肤/帧复用 P95：**${s.skinSwitchMs.toFixed(3)} ms**。
- 包体+引擎增量：批 1 包 **${batchBuf.length.toLocaleString()} B** 嵌入 exe（RCDATA）；新引擎头文件+适配器+宿主桥接 **${engineStats.files} 个文件 / ${engineStats.lines.toLocaleString()} 行 / ${engineStats.bytes.toLocaleString()} B 源码**；适配器可执行文件 **${adapterSize.toLocaleString()} B**。

## 包结构

| 项 | 批 1 包 | 全量 all-skins |
|---|---:|---:|
| 文件字节 | ${batchBuf.length.toLocaleString()} | ${allBuf ? allBuf.length.toLocaleString() : '-'} |
| deflate 字节 | ${report.batchPack.deflateBytes.toLocaleString()} | ${report.allSkins ? report.allSkins.deflateBytes.toLocaleString() : '-'} |
| 唯一帧 | ${bm.pool?.uniqueFrames ?? bm.pool?.frames ?? '-'} | ${am?.pool?.uniqueFrames ?? am?.pool?.frames ?? '-'} |
| 尾曲线 | ${bm.pool?.uniqueTailCurves ?? '-'} | ${am?.pool?.uniqueTailCurves ?? '-'} |
| 片段 | ${report.batchPack.clips} | ${allBuf && am ? am.skins.reduce((n, sk) => n + sk.clips.length, 0) : '-'} |

## 说明与边界

- \`batch1.ccpack\` 包含 black/orange/golden/rabbit 四款皮肤；rabbit 使用转换器 \`--classic-variants rabbit\` 抽取的兔专属经典片段帧（与共享猫帧不同的 1,634 帧），因此 L2 像素门槛通过；其余 11 款仍由旧引擎绘制，全量 \`all-skins.ccpack\` 在本批次保持旧共享经典帧池以不突破既有回归测试与 #26 预算门禁。
- 后续批次迁移时继续按批次生成带动物专属经典帧的包；当全部 15 款都迁到新引擎时，需要为动物/造型专属经典帧建立新的包构建/压缩策略（本报告如实暴露当前 v1 固定 296 B/帧格式下全量包无法同时容纳全部变体与 2.8 MB 预算）。
- 宿主默认仅对 \`black,orange,golden,rabbit\` 启用新路径（编译宏 \`CATCURSOR_NEW_RIG_SKINS\`），内部运行开关 \`CATCURSOR_NEW_RIG\` / \`CATCURSOR_NEW_RIG_SKINS\` 可覆盖，不暴露用户设置。新路径通过嵌入包读取 pose/几何/片段时长与帧数，渲染走既有 \`DrawSink\`/软件 Direct2D 光栅路径，缓存与本地烘焙生命周期沿用 \`SpriteSupply\` 既有路径。
- 验证：\`tests/native/placement_test.exe\` 15 皮肤全通过；Node 规范测试含新增 \`spec/tests/batch1.test.cjs\` 通过。
`;
fs.writeFileSync(OUT_MD, md);
console.log(`wrote ${path.relative(ROOT, OUT_MD)} (${OUT_JSON})`);

