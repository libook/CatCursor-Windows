#!/usr/bin/env node
'use strict';
// Release/nightly performance gate: same machine, same asset pack, same
// workload, 3 runs; compare median against the handwritten C++ rig baseline.
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const ADAPTER = path.resolve(opt('--adapter', path.join(ROOT, 'tests', 'rig', 'build', 'ccpack_adapter.exe')));
const PACK = path.resolve(opt('--pack', path.join(ROOT, 'spec', 'generated', 'animals.ccpack')));
const BASELINE_PATH = path.resolve(opt('--baseline', path.join(__dirname, 'bench-baseline.json')));
const OUT = path.resolve(opt('--out', path.join(ROOT, 'spec', 'reports', 'performance-report.json')));
const RUNS = Number(opt('--runs', process.env.CC_BENCH_RUNS || '3'));

function median(values) {
    const a = [...values].sort((x, y) => x - y);
    const m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}
function runOnce() {
    const input = JSON.stringify({ packPath: PACK, request: { iterations: 60 } });
    const r = cp.spawnSync(ADAPTER, ['bench'], { cwd: ROOT, input, encoding: 'utf8', timeout: 60000 });
    if (r.status !== 0) throw new Error(`adapter bench failed: ${r.stderr || r.stdout}`);
    const j = JSON.parse(r.stdout);
    if (!j.ok) throw new Error(`bench not ok: ${r.stdout}`);
    return j.result.summary;
}

const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
const runs = [];
for (let i = 0; i < RUNS; i++) runs.push(runOnce());
const metrics = ['firstFrameMs', 'singleFrameMsP50', 'singleFrameMsP95', 'skinSwitchMs', 'fps', 'memoryMiB'];
const med = {};
for (const k of metrics) med[k] = median(runs.map(r => r[k]));
const limits = {};
const checks = {};
const factor = baseline.maxRegressionFactor || 2.0;
for (const k of ['firstFrameMs', 'singleFrameMsP50', 'singleFrameMsP95', 'skinSwitchMs', 'memoryMiB']) {
    limits[k] = baseline.baseline[k] * factor;
    checks[k] = med[k] <= limits[k];
}
limits.fps = baseline.baseline.fps * (baseline.minFpsFraction || 0.5);
checks.fps = med.fps >= limits.fps;
const ok = Object.values(checks).every(Boolean);
const report = {
    schema: 1,
    generatedAt: new Date().toISOString(),
    adapter: path.relative(ROOT, ADAPTER).replace(/\\/g, '/'),
    pack: path.relative(ROOT, PACK).replace(/\\/g, '/'),
    runs: RUNS,
    rawRuns: runs,
    median: med,
    baseline: baseline.baseline,
    limits,
    checks,
    ok,
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(report, null, 2) + '\n');
const fmt = v => Number(v).toFixed(3);
const md = `# 性能门禁报告

- 资产包：\`${report.pack}\`；工作负载：eval-pack 60 次 × ${RUNS} 轮同机同资产；取中位数对比手写 C++ 基线（延迟允许 ≤ 基线 × ${factor}，fps ≥ 基线 × ${baseline.minFpsFraction || 0.5}）。
- 中位数：首帧 **${fmt(med.firstFrameMs)} ms**、单帧 P50 **${fmt(med.singleFrameMsP50)} ms**、P95 **${fmt(med.singleFrameMsP95)} ms**、切皮肤 **${fmt(med.skinSwitchMs)} ms**、fps **${fmt(med.fps)}**、内存 **${fmt(med.memoryMiB)} MiB**。
- 基线：首帧 ${baseline.baseline.firstFrameMs} ms、P50 ${baseline.baseline.singleFrameMsP50} ms、P95 ${baseline.baseline.singleFrameMsP95} ms、切皮肤 ${baseline.baseline.skinSwitchMs} ms、fps ${baseline.baseline.fps}、内存 ${baseline.baseline.memoryMiB} MiB。
- 结果：${ok ? '**通过**' : '**失败**'}（${Object.entries(checks).map(([k, v]) => `${k}=${v ? 'OK' : 'FAIL'}`).join(', ')}）。
`;
fs.writeFileSync(OUT.replace(/\.json$/, '.md'), md);
console.log(JSON.stringify({ ok, median: med, limits, checks }, null, 2));
if (!ok) process.exit(1);
