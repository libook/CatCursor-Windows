'use strict';

// #33 batch-4 pack/render checks: silver/devon/longhair migration, high-board
// rest geometry, consolidated 15-skin pack budgets, compressed pool loading,
// capability toggles and host single-resource regression.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const cp = require('node:child_process');
const { comparePremulRgba, evaluateL2Limits, compareL1Result } = require('../tools/lib/compare.cjs');
const cpk = require('../tools/lib/catpack.cjs');
const ref = require('../tools/lib/ref-eval.cjs');
const { loadUpstream } = require('../tools/lib/upstream-vm.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const ADAPTER = path.join(ROOT, 'tests', 'rig', 'build', 'ccpack_adapter.exe');
const PACK = path.join(ROOT, 'spec', 'generated', 'batch4.ccpack');
const MANIFEST = path.join(ROOT, 'spec', 'generated', 'batch4.manifest.json');
const ANIMALS = path.join(ROOT, 'spec', 'generated', 'animals.ccpack');
const ANIMALS_MANIFEST = path.join(ROOT, 'spec', 'generated', 'animals.manifest.json');
const SUITE = path.join(ROOT, 'spec', 'fixtures', 'batch4', 'batch4.suite.json');
const IMAGES = path.join(ROOT, 'spec', 'fixtures', 'batch4');

function ensureAdapter() {
    if (fs.existsSync(ADAPTER)) return;
    const r = cp.spawnSync('cmd', ['/c', path.join(ROOT, 'tests', 'rig', 'build_ccpack.cmd')], {
        cwd: path.join(ROOT, 'tests', 'rig'), encoding: 'utf8', timeout: 120000,
    });
    assert.equal(r.status, 0, `adapter build failed:\n${r.stdout}\n${r.stderr}`);
}

function runAdapter(args, input, env = {}) {
    const r = cp.spawnSync(ADAPTER, args, {
        cwd: ROOT, input: JSON.stringify(input), encoding: 'utf8',
        env: { ...process.env, ...env }, timeout: 30000,
    });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
}

function render(pack, g, env = {}) {
    const outPath = path.join(os.tmpdir(), `cc-b4-${process.pid}-${Math.random().toString(36).slice(2)}.rgba`);
    try {
        const resp = runAdapter(['render'], {
            packPath: pack, request: { ...g.request, packPath: pack }, outPath,
        }, env);
        assert.equal(resp.ok, true, JSON.stringify(resp));
        return { resp, bytes: fs.readFileSync(outPath) };
    } finally {
        try { fs.unlinkSync(outPath); } catch { /* ignore */ }
    }
}

function expected(g) {
    const p = path.isAbsolute(g.image) ? g.image : path.resolve(IMAGES, g.image);
    return zlib.gunzipSync(fs.readFileSync(p));
}

function validatePack(packPath, manifestPath) {
    const r = cp.spawnSync(process.execPath, [
        path.join(ROOT, 'spec', 'tools', 'validate-pack.cjs'), packPath,
        '--manifest', manifestPath, '--json',
    ], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const j = JSON.parse(r.stdout);
    assert.equal(j.ok, true, JSON.stringify(j.errors));
    return j;
}

test('batch4 and consolidated 15-skin packs satisfy raw/DEFLATE budgets and L0 validation', () => {
    assert.ok(fs.existsSync(PACK), 'batch4.ccpack missing');
    assert.ok(fs.existsSync(ANIMALS), 'animals.ccpack missing');
    const b4 = fs.readFileSync(PACK);
    const bm = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
    const d4 = zlib.deflateRawSync(b4).length;
    assert.ok(b4.length <= 2800000, `batch4 raw ${b4.length} > 2.8MB`);
    assert.ok(d4 <= 700000, `batch4 deflate ${d4} > 0.7MB`);
    assert.deepEqual(bm.skins.map(s => s.key), ['silver', 'devon', 'longhair']);
    assert.equal(bm.pool.frames, 7289);
    assert.equal(bm.pool.clips, 155);
    assert.equal(bm.pool.tailRefs, 2447);
    assert.equal(bm.pool.uniqueTailCurves, 1395);
    assert.equal(bm.pool.hookPrograms, 16);
    assert.equal(bm.pool.capabilities, 3);
    assert.deepEqual(bm.skins.map(s => s.clips.length), [54, 48, 53]);
    assert.deepEqual(bm.skins.find(s => s.key === 'silver').capabilities,
        ['cc.raster.leg-shade.v1', 'cc.raster.ear-lining.v1', 'cc.raster.tail-material.v1']);
    assert.deepEqual(bm.skins.find(s => s.key === 'devon').capabilities,
        ['cc.raster.leg-shade.v1', 'cc.raster.ear-lining.v1']);
    assert.deepEqual(bm.skins.find(s => s.key === 'longhair').capabilities,
        ['cc.raster.leg-shade.v1', 'cc.raster.ear-lining.v1']);

    const full = fs.readFileSync(ANIMALS);
    const fm = JSON.parse(fs.readFileSync(ANIMALS_MANIFEST, 'utf8'));
    const dfull = zlib.deflateRawSync(full).length;
    assert.ok(full.length <= 2800000, `animals raw ${full.length} > 2.8MB`);
    assert.ok(dfull <= 700000, `animals deflate ${dfull} > 0.7MB`);
    assert.equal(full.length, fm.pack.sizeBytes);
    assert.equal(require('node:crypto').createHash('sha256').update(full).digest('hex'), fm.pack.sha256);
    assert.equal(fm.skins.length, 15);
    assert.equal(fm.pool.frames, 18258);
    assert.equal(fm.pool.clips, 493);
    assert.equal(fm.pool.tailRefs, 3051);
    assert.equal(fm.pool.uniqueTailCurves, 1685);
    assert.equal(fm.pool.hookPrograms, 45);
    assert.equal(fm.pool.capabilities, 7);
    assert.equal(new Set(fm.skins.map(s => s.key)).size, 15);

    const v4 = validatePack(PACK, MANIFEST);
    assert.equal(v4.stats.frames, 7289);
    assert.equal(v4.stats.tails, 1395);
    const vf = validatePack(ANIMALS, ANIMALS_MANIFEST);
    assert.equal(vf.stats.frames, 18258);
    assert.equal(vf.stats.tails, 1685);

    const header = cpk.decodeHeader(full);
    const frameEntry = (() => {
        for (let i = 0; i < header.sectionCount; i++) {
            const e = cpk.decodeTocEntry(full, header.tocOffset + i * 32);
            if (e.type === cpk.SECTION.FRAMES) return e;
        }
        return null;
    })();
    assert.equal(frameEntry.flags, cpk.POOL_TRANSFORM_FLAGS, 'full pack FRAMES uses lossless pool transform + DEFLATE');
    const stored = full.subarray(frameEntry.offset, frameEntry.offset + frameEntry.length);
    assert.equal(cpk.decodeSectionData(stored, frameEntry).data.length, frameEntry.itemCount * 296);

    const emb = fs.readFileSync(path.join(ROOT, 'spec', 'generated', 'embedded', 'animals.ccpack.deflate'));
    assert.equal(emb.readUInt32LE(0), full.length);
    assert.ok(emb.length <= 700000, `embedded wrapper ${emb.length} > 0.7MB`);
    assert.ok(emb.subarray(4).equals(zlib.deflateRawSync(full, { level: 9 })));
});

test('batch4 suite covers all contracts, tail pool references and high-board rest geometry', () => {
    const suite = JSON.parse(fs.readFileSync(SUITE, 'utf8'));
    const vec = suite.l1.vectors;
    const goldens = suite.l2.goldens;
    const contractVecs = vec.filter(v => v.coverage?.kind === 'contract');
    assert.equal(contractVecs.length, 155);
    for (const skin of ['silver', 'devon', 'longhair']) {
        const nk = contractVecs.filter(v => v.coverage.skinKey === skin &&
            (v.coverage.contract.startsWith('nk.') || v.coverage.contract.startsWith('clip.')));
        assert.ok(nk.some(v => v.coverage.contract === 'clip.idle'));
        assert.ok(nk.some(v => v.coverage.contract === 'nk.idle'));
        assert.ok(nk.some(v => v.coverage.contract === 'nk.spinFall'));
        assert.ok(vec.some(v => v.id === `hook.${skin}`));
    }
    for (const cid of ['nk.pushWalk', 'nk.pushRun', 'nk.pushIdle', 'nk.sit', 'nk.doze', 'nk.lieDown']) {
        for (const skin of ['silver', 'devon', 'longhair']) {
            assert.ok(contractVecs.some(v => v.coverage.skinKey === skin && v.coverage.contract === cid),
                `${skin} missing ${cid}`);
        }
    }
    const geo = vec.filter(v => v.coverage?.kind === 'geometry');
    assert.equal(geo.length, 19);
    for (const v of geo) {
        assert.ok(v.coverage.board > 0 && v.coverage.height > 0, v.id);
        assert.equal(v.expected.geometry.frame.board, v.coverage.board);
        assert.ok(Math.abs(v.expected.geometry.frame.height - v.coverage.height) < 1e-3);
        assert.ok(v.coverage.skinKey === 'devon');
    }
    for (const id of ['event.preferred', 'event.fallback', 'event.none', 'event.empty']) {
        assert.ok(vec.some(v => v.id === id), `missing ${id}`);
    }
    assert.equal(vec.filter(v => v.coverage?.kind === 'capability' && v.coverage.degraded).length, 7);

    assert.equal(goldens.filter(g => g.category === 'classic').length, 324);
    assert.equal(goldens.filter(g => g.category === 'rest').length, 110);
    assert.equal(goldens.filter(g => g.category === 'push').length, 15);
    assert.equal(goldens.filter(g => g.category === 'capability').length, 7);
    const high = goldens.filter(g => g.id.startsWith('highboard.'));
    assert.equal(high.length, 18);
    for (const g of high) {
        assert.ok(g.request.skinKey === 'devon');
        const gz = fs.readFileSync(path.resolve(IMAGES, g.image));
        const raw = zlib.gunzipSync(gz);
        assert.ok(raw.some((v, i) => i % 4 === 3 && v > 0));
    }

    // Scan every unique frame in the batch4 pool: all frames reference a valid
    // tail curve, devon exposes board/height frames and the pool covers all
    // 1,395 unique tail curves.
    const model = ref.readPack(fs.readFileSync(PACK));
    const seen = new Set();
    const tails = new Set();
    let tailRefs = 0, boardFrames = 0, heightFrames = 0, maxHeight = 0;
    for (const skin of model.skins) {
        for (const clip of skin.clips) {
            for (let i = 0; i < clip.frameCount; i++) {
                const abs = clip.frameStart + i;
                if (seen.has(abs)) continue;
                seen.add(abs);
                const fr = ref.frameAt(model, clip, i);
                assert.ok(fr.tailIndex >= -1 && fr.tailIndex < 1395, `frame ${abs} tailIndex ${fr.tailIndex} out of range`);
                if (fr.tailIndex >= 0) {
                    tailRefs++;
                    tails.add(fr.tailIndex);
                }
                if (fr.board > 0) boardFrames++;
                if (fr.height > 0) { heightFrames++; maxHeight = Math.max(maxHeight, fr.height); }
            }
        }
    }
    assert.equal(seen.size, 7289);
    assert.equal(tailRefs, 2447);
    assert.equal(tails.size, 1395);
    assert.equal(boardFrames, 783);
    assert.equal(heightFrames, 745);
    assert.ok(maxHeight > 110);
    for (const t of tails) assert.ok(t >= 0 && t < 1395, `tail ${t} out of range`);
});

test('batch4 conformance and capability-degrade reports pass all gates', () => {
    const conf = JSON.parse(fs.readFileSync(path.join(ROOT, 'spec', 'reports', 'batch4-conformance.json'), 'utf8'));
    assert.equal(conf.ok, true);
    assert.deepEqual(conf.summary, {
        pass: 645, fail: 0, skipped: 0, degradedPass: 0, degradedFail: 0, stageFailures: [],
    });
    assert.equal(conf.stages.l1.results.length, 188);
    assert.equal(conf.stages.l2.results.length, 456);
    const m = conf.stages.l2.metrics;
    assert.equal(m.sampleCount, 456);
    assert.ok(m.avgMae <= 1.5 && m.avgPsnr >= 34 && m.worstMae <= 3.0, JSON.stringify(m));
    const degrade = JSON.parse(fs.readFileSync(path.join(ROOT, 'spec', 'reports', 'batch4-capability-degrade.json'), 'utf8'));
    assert.equal(degrade.ok, true);
    assert.equal(degrade.summary.skipped, 7);
    assert.equal(degrade.summary.degradedPass, 7);
    assert.equal(degrade.summary.fail, 0);
    for (const r of degrade.stages.l2.results) {
        assert.equal(r.status, 'skipped');
        assert.equal(r.capabilityMode, 'degrade');
        assert.equal(r.degradeOk, true);
        assert.ok(r.skippedCapabilities.length > 0);
        assert.ok(r.warnings.some(w => w.code === 'capability_skipped'));
    }
});

test('batch4 classic, new rest/push and high-board goldens pass the L2 pixel gate', () => {
    ensureAdapter();
    const suite = JSON.parse(fs.readFileSync(SUITE, 'utf8'));
    const ids = [
        'classic.silver.idle.y4.f3', 'classic.devon.pawLeft.y0.f7', 'classic.longhair.sit.y0.f2',
        'rest.silver.nk.doze.y0.f17', 'rest.devon.nk.sit.y0.f42', 'rest.longhair.nk.sit.y0.f42',
        'push.devon.nk.pushWalk.y4.f10', 'push.longhair.nk.pushRun.y4.f10',
        'highboard.devon.nk.doze.y0.f0', 'highboard.devon.nk.lieDown.y0.f52',
        'highboard.devon.nk.jumpAfterWake.y0.f0', 'highboard.devon.nk.stretchRear0.y0.f0',
    ];
    const metrics = [];
    for (const id of ids) {
        const g = suite.l2.goldens.find(x => x.id === id);
        assert.ok(g, `missing golden ${id}`);
        const { bytes } = render(PACK, g);
        const m = comparePremulRgba(bytes, expected(g), 600, 600);
        metrics.push({ id, metrics: m });
        assert.ok(m.mae <= 3.0, `${id} MAE ${m.mae} > 3.0`);
    }
    const gate = evaluateL2Limits(metrics);
    assert.equal(gate.pass, true, JSON.stringify(gate));
});

test('disabling batch4 raster capabilities skips layers with warnings while remaining pixels stay visible', () => {
    ensureAdapter();
    const caps = [
        ['silver', 'cc.raster.leg-shade.v1'], ['silver', 'cc.raster.ear-lining.v1'],
        ['silver', 'cc.raster.tail-material.v1'], ['devon', 'cc.raster.leg-shade.v1'],
        ['devon', 'cc.raster.ear-lining.v1'], ['longhair', 'cc.raster.leg-shade.v1'],
        ['longhair', 'cc.raster.ear-lining.v1'],
    ];
    for (const [skin, cap] of caps) {
        const req = { skinKey: skin, clipId: 'clip.idle', yawIndex: 4, direction: 16, frame: 3, width: 300, height: 300 };
        const env = { packPath: PACK, request: { ...req, packPath: PACK } };
        const onEval = runAdapter(['eval'], env);
        assert.equal(onEval.ok, true, JSON.stringify(onEval));
        assert.ok(onEval.result.drawCommands.some(c => c.op === 'capability' && c.capability === cap),
            `${skin} missing ${cap} marker`);
        assert.equal(onEval.skippedCapabilities.length, 0);
        const offEval = runAdapter(['eval'], {
            packPath: PACK, request: { ...req, packPath: PACK, useCapabilities: [] },
        });
        assert.equal(offEval.ok, true);
        assert.ok(offEval.skippedCapabilities.includes(cap), `${skin} did not skip ${cap}`);
        assert.ok(offEval.warnings.some(w => w.code === 'capability_skipped' && w.capability === cap));
        assert.ok(!offEval.result.drawCommands.some(c => c.op === 'capability' && c.capability === cap));
        const g = { id: `toggle.${skin}.${cap}`, request: req };
        const off = render(PACK, g, { CC_PROTOCOL_DISABLE_CAPABILITIES: cap });
        assert.deepEqual(off.resp.skippedCapabilities, [cap]);
        assert.ok(off.resp.warnings.some(w => w.code === 'capability_skipped' && w.capability === cap));
        let nonEmpty = 0;
        for (let i = 3; i < off.bytes.length; i += 4) if (off.bytes[i]) nonEmpty++;
        assert.ok(nonEmpty > 100, `${skin} degraded frame empty`);
    }
});

test('C++ engine decodes compressed full pack and matches JS reference on rest/high-board frames', () => {
    ensureAdapter();
    const model = ref.readPack(fs.readFileSync(ANIMALS));
    const manifest = JSON.parse(fs.readFileSync(ANIMALS_MANIFEST, 'utf8'));
    const upstream = loadUpstream(ROOT);
    const requests = [
        { skinKey: 'devon', clipId: 'nk.doze', yawIndex: 0, direction: 1, frame: 0 },
        { skinKey: 'devon', clipId: 'nk.lieDown', yawIndex: 0, direction: 1, frame: 52 },
        { skinKey: 'longhair', clipId: 'nk.sit', yawIndex: 0, direction: 1, frame: 6 },
        { skinKey: 'silver', clipId: 'clip.idle', yawIndex: 4, direction: 16, frame: 3 },
        { skinKey: 'black', clipId: 'clip.idle', yawIndex: 4, direction: 16, frame: 3 },
    ];
    for (const req of requests) {
        const expected = ref.evalRequest(model, manifest, req, { upstream });
        const resp = runAdapter(['eval'], { packPath: ANIMALS, request: { ...req, packPath: ANIMALS } });
        assert.equal(resp.ok, true, JSON.stringify(resp));
        const cmp = compareL1Result(expected.result, resp.result);
        assert.equal(cmp.ok, true, `${req.skinKey}/${req.clipId}: ${cmp.errors.slice(0, 4).join('; ')}`);
    }
    for (const skinKey of ['black', 'orange', 'golden', 'rabbit', 'dog', 'pug', 'dachshund', 'hamster',
        'calico', 'panda', 'maodie', 'retriever', 'silver', 'devon', 'longhair']) {
        const resp = runAdapter(['eval'], {
            packPath: ANIMALS,
            request: { skinKey, clipId: 'clip.idle', yawIndex: 4, direction: 16, frame: 3, packPath: ANIMALS },
        });
        assert.equal(resp.ok, true, `${skinKey}: ${JSON.stringify(resp)}`);
        assert.equal(resp.result.pose.length, 70);
    }
});

test('host ships one consolidated embedded resource and switches all 15 skins by default', () => {
    const host = fs.readFileSync(path.join(ROOT, 'src', 'catpack_host.h'), 'utf8');
    const rc = fs.readFileSync(path.join(ROOT, 'src', 'app.rc'), 'utf8');
    assert.ok(/kMaxPacks = 1/.test(host));
    assert.ok(/animals\.ccpack\.deflate/.test(rc));
    assert.equal((rc.match(/IDR_CATPACK\b/g) || []).length, 2, 'one define + one RCDATA reference');
    assert.ok(!/batch[123]\.ccpack\.deflate/.test(rc), 'legacy per-batch resources should not be embedded');
    assert.ok(!/CATCURSOR_NEW_RIG/.test(host), 'legacy migration switch must be removed');
    assert.ok(!/enabledForSkin/.test(host), 'legacy per-skin gate must be removed');
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'spec', 'generated', 'animals.manifest.json'), 'utf8'));
    const keys = manifest.skins.map(s => s.key);
    for (const k of ['black', 'orange', 'golden', 'rabbit', 'dog', 'pug', 'dachshund', 'hamster',
        'calico', 'panda', 'maodie', 'retriever', 'silver', 'devon', 'longhair']) {
        assert.ok(keys.includes(k), `missing skin ${k}`);
    }
    const report = JSON.parse(fs.readFileSync(path.join(ROOT, 'spec', 'reports', 'batch4-report.json'), 'utf8'));
    assert.ok(report.fullPack.rawOk && report.fullPack.deflateOk);
    assert.ok(report.distribution.exeDeflateBytes <= 3800000, `exe deflate ${report.distribution.exeDeflateBytes} > 3.8MB`);
});
