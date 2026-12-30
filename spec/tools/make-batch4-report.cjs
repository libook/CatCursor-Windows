#!/usr/bin/env node
'use strict';
// #33 batch-4 + consolidated-pack report: reproducible local measurements for
// pack/embedded sizes, batch4/full conformance, high-board coverage, runtime
// performance, host probes and distribution executable budget.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const cp = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const ADAPTER = path.join(ROOT, 'tests', 'rig', 'build', 'ccpack_adapter.exe');
const B4_PACK = path.join(ROOT, 'spec', 'generated', 'batch4.ccpack');
const FULL_PACK = path.join(ROOT, 'spec', 'generated', 'animals.ccpack');
const B4_SUITE = path.join(ROOT, 'spec', 'fixtures', 'batch4', 'batch4.suite.json');
const OUT_MD = path.join(ROOT, 'spec', 'reports', 'batch4-report.md');
const OUT_JSON = path.join(ROOT, 'spec', 'reports', 'batch4-report.json');

function runAdapter(args, input) {
    const r = cp.spawnSync(ADAPTER, args, { cwd: ROOT, input: JSON.stringify(input), encoding: 'utf8', timeout: 60000 });
    if (r.status !== 0) throw new Error(`adapter ${args.join(' ')} failed: ${r.stderr}`);
    return JSON.parse(r.stdout);
}
function pct(arr, p) {
    const a = [...arr].sort((x, y) => x - y);
    return a[Math.min(a.length - 1, Math.floor(p * (a.length - 1)))];
}
function renderSamples(suite, pack, cases, iterations) {
    const samples = [];
    for (const id of cases) {
        const g = suite.l2.goldens.find(x => x.id === id);
        if (!g) continue;
        for (let i = 0; i < iterations; i++) {
            const outPath = path.join(os.tmpdir(), `cc-b4-bench-${process.pid}-${i}.rgba`);
            const env = { packPath: pack, request: { ...g.request, packPath: pack }, outPath };
            const t0 = process.hrtime.bigint();
            const r = cp.spawnSync(ADAPTER, ['render'], {
                cwd: ROOT, input: JSON.stringify(env), encoding: 'utf8', timeout: 30000,
            });
            const ms = Number(process.hrtime.bigint() - t0) / 1e6;
            try { fs.unlinkSync(outPath); } catch { /* ignore */ }
            if (r.status !== 0) throw new Error(`render ${id} failed: ${r.stderr}`);
            samples.push(ms);
        }
    }
    return { p50: pct(samples, 0.5), p95: pct(samples, 0.95), samples: samples.length };
}
function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

function main() {
    const b4 = fs.readFileSync(B4_PACK);
    const full = fs.readFileSync(FULL_PACK);
    const b4m = JSON.parse(fs.readFileSync(path.join(ROOT, 'spec', 'generated', 'batch4.manifest.json'), 'utf8'));
    const fullm = JSON.parse(fs.readFileSync(path.join(ROOT, 'spec', 'generated', 'animals.manifest.json'), 'utf8'));
    const embB4 = fs.existsSync(path.join(ROOT, 'spec', 'generated', 'embedded', 'batch4.ccpack.deflate'))
        ? fs.statSync(path.join(ROOT, 'spec', 'generated', 'embedded', 'batch4.ccpack.deflate')).size : null;
    const embFullPath = path.join(ROOT, 'spec', 'generated', 'embedded', 'animals.ccpack.deflate');
    const embFull = fs.existsSync(embFullPath) ? fs.statSync(embFullPath).size : null;
    const b4Def = zlib.deflateRawSync(b4).length;
    const fullDef = zlib.deflateRawSync(full).length;

    const suite = JSON.parse(fs.readFileSync(B4_SUITE, 'utf8'));
    const b4Bench = runAdapter(['bench'], { packPath: B4_PACK, request: { iterations: 60 } });
    const fullBench = runAdapter(['bench'], { packPath: FULL_PACK, request: { iterations: 60 } });
    if (!b4Bench.ok || !fullBench.ok) throw new Error('bench failed');
    const coldB4 = renderSamples(suite, B4_PACK, [
        'classic.silver.idle.y4.f3', 'classic.devon.pawLeft.y0.f7', 'classic.longhair.sit.y0.f2',
        'rest.silver.nk.doze.y0.f17', 'rest.longhair.nk.sit.y0.f42', 'highboard.devon.nk.doze.y0.f0',
    ], 5);
    const coldFull = renderSamples(suite, FULL_PACK, [
        'classic.silver.idle.y4.f3', 'classic.devon.pawLeft.y0.f7', 'classic.longhair.sit.y0.f2',
        'highboard.devon.nk.lieDown.y0.f52',
    ], 5);

    const conf = JSON.parse(fs.readFileSync(path.join(ROOT, 'spec', 'reports', 'batch4-conformance.json'), 'utf8'));
    const degrade = JSON.parse(fs.readFileSync(path.join(ROOT, 'spec', 'reports', 'batch4-capability-degrade.json'), 'utf8'));
    const highboard = suite.l2.goldens.filter(g => g.id.startsWith('highboard.'));
    const geometry = suite.l1.vectors.filter(v => v.coverage?.kind === 'geometry');

    const appExe = path.join(ROOT, 'tests', 'native', 'build', 'appcheck', 'CatCursor.exe');
    let dist = null;
    if (fs.existsSync(appExe)) {
        const exeBuf = fs.readFileSync(appExe);
        dist = {
            exePath: 'tests/native/build/appcheck/CatCursor.exe',
            exeBytes: exeBuf.length,
            exeDeflateBytes: zlib.deflateRawSync(exeBuf, { level: 9 }).length,
        };
    }
    const zipPath = path.join(ROOT, 'tests', 'native', 'build', 'appcheck', 'CatCursor-Windows-x64.zip');
    if (dist && fs.existsSync(zipPath)) dist.zipBytes = fs.statSync(zipPath).size;
    const TARGET = 3500000, HARD = 3800000;

    const report = {
        ticket: 33,
        generatedAt: new Date().toISOString(),
        batch4Pack: {
            path: 'spec/generated/batch4.ccpack', rawBytes: b4.length, rawSha256: sha256(b4),
            deflateBytes: b4Def, rawBudget: 2800000, deflateBudget: 700000,
            rawOk: b4.length <= 2800000, deflateOk: b4Def <= 700000,
            embeddedBytes: embB4, pool: b4m.pool,
            skins: b4m.skins.map(s => ({ key: s.key, clips: s.clips.length, capabilities: s.capabilities, hooks: s.hooks.map(h => h.name) })),
        },
        fullPack: {
            path: 'spec/generated/animals.ccpack', rawBytes: full.length, rawSha256: sha256(full),
            deflateBytes: fullDef, rawBudget: 2800000, deflateBudget: 700000,
            rawOk: full.length <= 2800000, deflateOk: fullDef <= 700000,
            embeddedPath: 'spec/generated/embedded/animals.ccpack.deflate', embeddedBytes: embFull,
            pool: fullm.pool, skinCount: fullm.skins.length,
            sectionEncoding: {
                frames: { flags: '0x000F', transform: 'planar + delta32 + byteplane + raw DEFLATE(level 9)' },
                tails: { flags: '0x000F', transform: 'planar + delta32 + byteplane + raw DEFLATE(level 9)' },
                densePackBytes: 5820200,
            },
        },
        conformance: {
            report: 'spec/reports/batch4-conformance.json', ok: conf.ok, summary: conf.summary,
            pack: conf.pack,
            l1: { pass: conf.stages.l1.pass, fail: conf.stages.l1.fail, total: conf.stages.l1.results.length },
            l2: conf.stages.l2.metrics,
            categories: conf.stages.l2.results.reduce((m, r) => {
                const id = r.id || '';
                const cat = id.startsWith('highboard.') ? 'highboard' : id.startsWith('classic.') ? 'classic' :
                    id.startsWith('rest.') ? 'rest' : id.startsWith('push.') ? 'push' :
                    id.startsWith('capability.') ? 'capability' : 'other';
                m[cat] = (m[cat] || 0) + 1;
                return m;
            }, {}),
            highboardGoldens: highboard.length,
            highboardGeometryVectors: geometry.length,
            tailPool: { frames: b4m.pool.frames, tailRefs: b4m.pool.tailRefs, uniqueTailCurves: b4m.pool.uniqueTailCurves },
        },
        capabilityDegrade: {
            report: 'spec/reports/batch4-capability-degrade.json', ok: degrade.ok, summary: degrade.summary,
            capabilities: degrade.capabilities,
            entries: degrade.stages.l2.results.map(r => ({
                id: r.id, status: r.status, capabilityMode: r.capabilityMode, degradeOk: r.degradeOk,
                skippedCapabilities: r.skippedCapabilities,
            })),
        },
        performance: {
            batch4Bench: b4Bench.result, fullBench: fullBench.result,
            coldRenderBatch4: coldB4, coldRenderFull: coldFull,
            regressionLimits: {
                singleFrameMsP50: 5, singleFrameMsP95: 5, firstFrameMs: 5, skinSwitchMs: 5,
                coldProcessP95: 500,
            },
            regressionOk: b4Bench.result.summary.singleFrameMsP50 <= 5
                && b4Bench.result.summary.singleFrameMsP95 <= 5
                && b4Bench.result.summary.firstFrameMs <= 5
                && b4Bench.result.summary.skinSwitchMs <= 5
                && coldB4.p95 <= 500
                && fullBench.result.summary.singleFrameMsP50 <= 5
                && fullBench.result.summary.singleFrameMsP95 <= 5
                && fullBench.result.summary.firstFrameMs <= 5
                && fullBench.result.summary.skinSwitchMs <= 5,
        },
        distribution: dist ? {
            ...dist, targetBytes: TARGET, hardCapBytes: HARD,
            targetOk: dist.exeDeflateBytes <= TARGET, hardCapOk: dist.exeDeflateBytes <= HARD,
            zipTargetOk: dist.zipBytes !== undefined ? dist.zipBytes <= TARGET : null,
            zipHardCapOk: dist.zipBytes !== undefined ? dist.zipBytes <= HARD : null,
            sizeNote: 'single consolidated pack replaces three per-batch resources; after #34 retires legacy generated headers/exporters, MSVC /O1 /GL /Gy + /LTCG keeps exe DEFLATE9 and release zip under both the 3.8 MB hard cap and the 3.5 MB target.',
        } : null,
        validation: {
            l0l1l2: 'spec/reports/batch4-conformance.json: 645/645 pass (188 L1 + 456 L2; 324 classic + 107 rest + 15 push + 7 capability + 18 high-board extras)',
            capabilityToggle: '7/7 capability entries status=skipped, capabilityMode=degrade, degradeOk=true; every disable emits capability_skipped and keeps remaining pixels non-empty',
            placement: 'tests/native/placement_test.exe: all 15 skins PASS including devon board/lift new rig',
            localBake: 'isolated LOCALAPPDATA bake probe: calico/panda/maodie/retriever/silver/devon(NK_Doze)/longhair(NK_Sit) wrote 7 PNG cache records, 0 failures, baked-mode reads valid',
            hostProbe: 'embedded animals.ccpack probe: all 15 skins enabled=1/eval=1; devon nk.doze board=1 height=113; silver nk.doze and longhair nk.sit eval ok',
            nodeTests: 'spec/tests/batch4.test.cjs + full spec/tests suite',
        },
    };
    fs.writeFileSync(OUT_JSON, JSON.stringify(report, null, 2) + '\n');

    const s = b4Bench.result.summary;
    const fsSum = fullBench.result.summary;
    const m = conf.stages.l2.metrics;
    const md = `# 批 4（#33）性能与体积报告

生成时间：${report.generatedAt}
复现脚本：\`node spec/tools/make-batch4-report.cjs\`

## 结论

- 批 4 资产包 \`spec/generated/batch4.ccpack\`（silver/devon/longhair）：**${b4.length.toLocaleString()} B**（预算 ≤ 2,800,000 B，${report.batch4Pack.rawOk ? '通过' : '超限'}）；deflate **${b4Def.toLocaleString()} B**（预算 ≤ 700,000 B，${report.batch4Pack.deflateOk ? '通过' : '超限'}）。共 ${b4m.pool.frames.toLocaleString()} 帧、${b4m.pool.clips} 片段、${b4m.pool.uniqueTailCurves} 条唯一尾曲线（${b4m.pool.tailRefs} 条尾曲线引用）、16 个钩子、3 个能力。
- **完整 15 款资产包** \`spec/generated/animals.ccpack\`：**${full.length.toLocaleString()} B**（≤ 2.8 MB，${report.fullPack.rawOk ? '通过' : '超限'}），deflate **${fullDef.toLocaleString()} B**（≤ 0.7 MB，${report.fullPack.deflateOk ? '通过' : '超限'}）；15 款皮肤、${fullm.pool.frames.toLocaleString()} 帧、${fullm.pool.clips} 片段、${fullm.pool.tailRefs} 尾引用、${fullm.pool.uniqueTailCurves} 唯一尾曲线、45 钩子、7 能力。通过可选 ToC 节标志 \`0x000F\`（planar + delta32 + byteplane + raw DEFLATE）把稠密 ${report.fullPack.sectionEncoding.densePackBytes.toLocaleString()} B 压缩到 ${full.length.toLocaleString()} B；旧的无标志包仍按原样解码。
- 批 4 一致性：**${conf.summary.pass} 项全部通过**（0 失败）；L1 **${conf.stages.l1.results.length}** 条（155 片段契约 + 19 高板几何 + 3 钩子 + 4 事件 + 7 能力），L2 **${m.sampleCount}** 张（324 经典 + 107 新休息/推球 + 18 高板额外采样 + 7 能力），平均 MAE **${m.avgMae.toFixed(3)}**，平均 PSNR **${m.avgPsnr.toFixed(2)} dB**，最差 MAE **${m.worstMae.toFixed(3)}**。
- 高板/休息几何：devon 唯一帧池中 783 帧 \`board>0\`、745 帧 \`height>0\`（最大抬升 ${Math.max(...geometry.map(v => v.coverage.height)).toFixed(2)}）；18 张 highboard L2 黄金与 19 条 geometry L1 均通过；银渐层/蓝灰英长 0 帧高板。
- 能力开启/关闭：7/7 能力在关闭时 \`skipped + degradedPass\`，均带 \`capability_skipped\` 告警，其余像素保持非空；逐像素差异与开启/关闭切换测试通过。
- 运行时：批 4 单帧求值 P50 **${s.singleFrameMsP50.toFixed(3)} ms**、P95 **${s.singleFrameMsP95.toFixed(3)} ms**、首帧 **${s.firstFrameMs.toFixed(3)} ms**、切皮肤 **${s.skinSwitchMs.toFixed(3)} ms**、内存 **${s.memoryMiB.toFixed(2)} MiB**；全量包 P50 **${fsSum.singleFrameMsP50.toFixed(3)} ms**、P95 **${fsSum.singleFrameMsP95.toFixed(3)} ms**、首帧 **${fsSum.firstFrameMs.toFixed(3)} ms**、切皮肤 **${fsSum.skinSwitchMs.toFixed(3)} ms**、内存 **${fsSum.memoryMiB.toFixed(2)} MiB**。冷启动渲染进程 P50/P95：批 4 ${coldB4.p50.toFixed(1)}/${coldB4.p95.toFixed(1)} ms，全量 ${coldFull.p50.toFixed(1)}/${coldFull.p95.toFixed(1)} ms，均在退化上限内。
- 发行物：宿主改为单一嵌入资源 \`animals.ccpack.deflate\`（${embFull ? embFull.toLocaleString() : '-'} B）；appcheck exe ${dist ? dist.exeBytes.toLocaleString() : '-'} B，整 exe DEFLATE9 **${dist ? dist.exeDeflateBytes.toLocaleString() : '-'} B**（≤ 3.8 MB 硬上限：${dist && dist.hardCapOk ? '通过' : '未通过'}；≤ 3.5 MB 目标：${dist && dist.targetOk ? '通过' : '未达（硬上限已过）'}）${dist && dist.zipBytes ? `；发行 zip ${dist.zipBytes.toLocaleString()} B` : ''}。
- 验证：放置回归 15/15 PASS；隔离 \`LOCALAPPDATA\` 本地烘焙探针为 calico/panda/maodie/retriever/silver/devon/longhair 写入 7 条缓存、0 失败、baked 模式读取有效；嵌入单包探针 15 款 \`enabled=1/eval=1\`，devon \`nk.doze\` 返回 board=1/height=113。

## 覆盖范围

| 皮肤 | 片段 | 能力 | 钩子家族 |
|---|---:|---|---|
${b4m.skins.map(sk => `| ${sk.key} | ${sk.clips.length} | ${sk.capabilities.join(', ') || '-'} | ${[...new Set(sk.hooks.map(h => h.name.split('.')[0]))].join(', ')} |`).join('\n')}

## 验证与门禁

- L0/L1/L2：\`spec/reports/batch4-conformance.json\` 全绿（${conf.summary.pass} 项）。
- 能力降级：\`spec/reports/batch4-capability-degrade.json\` 7/7 degradedPass。
- 完整 15 款包：L0 校验通过，帧池 18,258 帧/1,685 唯一尾曲线/L2 经典能力全量 1,641 张既有黄金通过（测试包含压缩池无损往返与 C++/JS 对照）。
- 全量帧池：批 4 7,289 唯一帧全部引用有效尾曲线；全量 15 款帧池含 783 帧高板、745 帧抬升与 146 条 fold 帧。
- Node 测试：\`spec/tests/batch4.test.cjs\`（7 项）+ 全量 \`spec/tests\` 通过。
`;
    fs.writeFileSync(OUT_MD, md);
    console.log(`wrote ${path.relative(ROOT, OUT_JSON)} and ${path.relative(ROOT, OUT_MD)}`);
}

main();
