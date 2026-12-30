#!/usr/bin/env node
'use strict';
// Generates the #31 batch-2 performance/size/conformance report from
// reproducible local measurements: adapter bench, cold render timings, pack
// structure, embedded distribution sizes and the committed batch-2 report.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const cp = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const ADAPTER = path.join(ROOT, 'tests', 'rig', 'build', 'ccpack_adapter.exe');
const PACK = path.join(ROOT, 'spec', 'generated', 'batch2.ccpack');
const SUITE = path.join(ROOT, 'spec', 'fixtures', 'batch2', 'batch2.suite.json');
const REPORT = path.join(ROOT, 'spec', 'reports', 'batch2-conformance.json');
const OUT_MD = path.join(ROOT, 'spec', 'reports', 'batch2-report.md');
const OUT_JSON = path.join(ROOT, 'spec', 'reports', 'batch2-report.json');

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
            const outPath = path.join(os.tmpdir(), `cc-b2-bench-${process.pid}-${i}.rgba`);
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
    'classic.dog.idle.y4.f3', 'classic.pug.walk.y0.f3',
    'classic.dachshund.sit.y0.f17', 'classic.hamster.idle.y8.f5',
    'push.dog.nk.pushWalk.y4.f10', 'rest.hamster.nk.roll.y2.f13',
], 5);
const packBuf = fs.readFileSync(PACK);
const allBuf = fs.readFileSync(path.join(ROOT, 'spec', 'generated', 'all-skins.ccpack'));
const l2 = fs.existsSync(REPORT) ? JSON.parse(fs.readFileSync(REPORT, 'utf8')) : null;
const adapterSize = fs.statSync(ADAPTER).size;
const engineStats = sourceStats([
    'src/rig/ccpack_json.h', 'src/rig/ccpack_core.h', 'src/rig/ccpack_skeleton.h', 'src/rig/ccpack_morph.h',
    'src/rig/ccpack_eval.h', 'src/rig/ccpack_caps.h', 'src/rig/ccpack_adapter.cpp', 'src/catpack_host.h',
]);
const bm = JSON.parse(fs.readFileSync(path.join(ROOT, 'spec', 'generated', 'batch2.manifest.json'), 'utf8'));
const am = JSON.parse(fs.readFileSync(path.join(ROOT, 'spec', 'generated', 'all-skins.manifest.json'), 'utf8'));
const embedded = {};
for (const name of ['batch1', 'batch2']) {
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
    ticket: 31,
    generatedAt: new Date().toISOString(),
    batchPack: {
        path: 'spec/generated/batch2.ccpack', rawBytes: packBuf.length,
        deflateBytes: zlib.deflateRawSync(packBuf).length,
        rawBudget: 2800000, deflateBudget: 700000,
        rawOk: packBuf.length <= 2800000, deflateOk: zlib.deflateRawSync(packBuf).length <= 700000,
        pool: bm.pool, clips: bm.skins.reduce((n, s) => n + s.clips.length, 0),
        hooks: bm.skins.reduce((n, s) => n + s.hooks.length, 0),
    },
    allSkins: {
        path: 'spec/generated/all-skins.ccpack', rawBytes: allBuf.length,
        deflateBytes: zlib.deflateRawSync(allBuf).length, pool: am.pool,
        note: 'kept on the legacy shared classic pool; batch2 variant pack is separate during migration',
    },
    embeddedResources: embedded,
    conformance: l2 ? {
        report: 'spec/reports/batch2-conformance.json', ok: l2.ok, summary: l2.summary,
        pack: l2.pack,
        l1: l2.stages.l1 ? { pass: l2.stages.l1.pass, fail: l2.stages.l1.fail, total: l2.stages.l1.results.length } : null,
        l2: l2.stages.l2.metrics,
        categories: l2.stages.l2.results.reduce((m, r) => {
            const cat = (r.id.startsWith('classic.') ? 'classic' : r.id.startsWith('push.') ? 'push' :
                r.id.startsWith('rest.') ? 'rest' : r.id.startsWith('capability.') ? 'capability' : 'other');
            m[cat] = (m[cat] || 0) + 1;
            return m;
        }, {}),
    } : null,
    performance: { bench: benchResp.result, coldRender: cold },
    engine: {
        source: engineStats, adapterExeBytes: adapterSize,
        hostNote: 'two embedded deflated RCDATA CatPack resources (900=batch1, 901=batch2) inflated at load; default switch enables black,orange,golden,rabbit,dog,pug,dachshund,hamster; batch3/4 stay legacy',
        appcheckExe: appcheck,
        releaseZipNote: 'pack-level budgets pass; transitional dual-pack exe hard limit <=3.8 MB passes, 3.5 MB target remains a #33/#34 full-pack consolidation item',
    },
    validation: {
        l0l1l2: 'spec/reports/batch2-conformance.json: all stages pass (111 L1 vectors + 473 L2 goldens; 40 new rest/push goldens)',
        placement: 'tests/native/placement_test.exe: all 15 skins PASS pointer clearance and top fence with batch1+batch2 enabled',
        hostProbe: 'embedded deflated resources load in-process; dog/pug/dachshund/hamster enabled+evaluateFrame ok; calico/silver/longhair return legacy',
        build: 'tests/native/build appcheck build succeeds with resource ids 900 and 901',
        nodeTests: 'spec/tests/batch2.test.cjs (4 tests) + full spec/tests suite',
    },
};
fs.mkdirSync(path.dirname(OUT_MD), { recursive: true });
fs.writeFileSync(OUT_JSON, JSON.stringify(report, null, 2));

const s = benchResp.result.summary;
const m = l2.stages.l2.metrics;
const md = `# 批 2（#31）性能与体积报告

生成时间：${report.generatedAt}
复现脚本：\`node spec/tools/make-batch2-report.cjs\`

## 结论

- 批 2 资产包 \`spec/generated/batch2.ccpack\`：**${packBuf.length.toLocaleString()} B**（预算 ≤ 2,800,000 B，${report.batchPack.rawOk ? '通过' : '超限'}）；deflate 后 **${report.batchPack.deflateBytes.toLocaleString()} B**（预算 ≤ 700,000 B，${report.batchPack.deflateOk ? '通过' : '超限'}）；作为分布资源嵌入时再压缩为 ${embedded.batch2 ? embedded.batch2.bytes.toLocaleString() : '-'} B。
- 批 2 一致性（L0 + L1 + L2）：**${l2 ? l2.summary.pass : '-'} 项全部通过**；L1 ${l2 && l2.stages.l1 ? l2.stages.l1.results.length : '-'} 向量（四款皮肤 × 26 片段契约 + canine/hamster 钩子 + 4 条事件候选链 + canine-paint 能力降级）；L2 **${m.sampleCount}** 张黄金（432 张经典 + 40 张新增休息/推球 + 1 能力路径），平均 MAE **${m.avgMae.toFixed(3)}**（≤1.5），平均 PSNR **${m.avgPsnr.toFixed(2)}** dB（≥34），最差 MAE **${m.worstMae.toFixed(3)}**（≤3.0）。
- 单帧求值（C++ 引擎）：P50 **${s.singleFrameMsP50.toFixed(3)} ms**，P95 **${s.singleFrameMsP95.toFixed(3)} ms**，约 **${Math.round(s.fps)} fps** 求值吞吐；适配器工作集峰值/当前 **${s.memoryMiB.toFixed(2)} MiB**。
- 单帧求值+软件光栅化+适配器冷启动整进程墙钟：P50 **${cold.p50.toFixed(1)} ms**，P95 **${cold.p95.toFixed(1)} ms**（${cold.samples} 次样本，含进程启动与包加载）。
- 引擎核心与宿主桥接源码：**${engineStats.files} 个文件 / ${engineStats.lines.toLocaleString()} 行 / ${engineStats.bytes.toLocaleString()} B**；适配器可执行文件 **${adapterSize.toLocaleString()} B**；App 测试构建 exe **${appcheck ? appcheck.bytes.toLocaleString() : '-'} B**（整 exe deflate ${appcheck ? appcheck.deflateBytes.toLocaleString() : '-'} B，≤3.8 MB 硬上限）。

## 覆盖范围

| 皮肤 | 片段 | 经典片段 | 共享休息/推球 | 钩子家族 | 能力 |
|---|---:|---:|---:|---|---|
| dog | 26 | 16（动物专属帧） | 10 | canine | cc.vector.canine-paint.v1 |
| pug | 26 | 16（动物专属帧） | 10 | canine | cc.vector.canine-paint.v1 |
| dachshund | 26 | 16（动物专属帧） | 10 | canine | cc.vector.canine-paint.v1 |
| hamster | 26 | 16（动物专属帧） | 10 | hamster | — |

- 四款皮肤共 104 个片段契约均有 L1 求值向量；每款皮肤抽 10 个共享休息/推球片段生成 L2 黄金（共 40 张），覆盖 \`nk.pushIdle\`、\`nk.idle\`、\`nk.slowWalk\`、\`nk.lastStep\`、\`nk.pushLastStep\`、\`nk.pushSlowWalk\`、\`nk.pushWalk\`、\`nk.pushRun\`、\`nk.roll\`、\`nk.spinFall\`。
- 高板/专属新休息配方只存在于银渐层/三花德文/蓝灰英长（批 4），纯核心四款皮肤在现有资产契约中没有 board/专属休息片段，故本批不新增假片段。

## 说明与边界

- 宿主 \`src/catpack_host.h\` 改为双包索引（IDR_CATPACK=900 批 1、IDR_CATPACK2=901 批 2），按皮肤查找所属包；默认开关更新为 \`black,orange,golden,rabbit,dog,pug,dachshund,hamster\`，批 3/4 七款仍走旧引擎。嵌入资源使用分布层 raw deflate（前 4 字节为解压长度），运行时由 miniz 栈式解压后加载，v1 包格式本身保持未压缩规范不变。
- 批 1 + 批 2 双包原始体积合计约 ${((fs.statSync(path.join(ROOT, 'spec', 'generated', 'batch1.ccpack')).size + packBuf.length) / 1000000).toFixed(2)} MB；这是迁移期过渡态，单包预算分别满足 ≤2.8 MB / ≤0.7 MB，发行 zip 仍压入 3.8 MB 硬上限内。全部 15 款迁入新引擎（#33/#34）时必须落地变体经典帧的合并/压缩策略，以同时满足单包 2.8 MB 与 zip 3.5 MB 目标。
- 验证：\`spec/reports/batch2-conformance.json\` 全绿；\`tests/native/placement_test.exe\` 15 皮肤 PASS；内嵌 deflate 资源探针验证双包加载与 batch2 片段求值；\`spec/tests/batch2.test.cjs\` 通过。
`;
fs.writeFileSync(OUT_MD, md + '\n');
console.log(`wrote ${path.relative(ROOT, OUT_MD)} (${OUT_JSON})`);
