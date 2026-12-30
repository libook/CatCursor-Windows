'use strict';

// #32 batch-3 pack/render checks: calico/panda/maodie/retriever classic variants,
// shared rest/push clips, capability vectors, raster capability toggle behavior,
// pixel goldens and host default switch/embedded resource regression.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const cp = require('node:child_process');
const { comparePremulRgba, evaluateL2Limits } = require('../tools/lib/compare.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const ADAPTER = path.join(ROOT, 'tests', 'rig', 'build', 'ccpack_adapter.exe');
const PACK = path.join(ROOT, 'spec', 'generated', 'batch3.ccpack');
const MANIFEST = path.join(ROOT, 'spec', 'generated', 'batch3.manifest.json');
const SUITE = path.join(ROOT, 'spec', 'fixtures', 'batch3', 'batch3.suite.json');
const IMAGES = path.join(ROOT, 'spec', 'fixtures', 'batch3');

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

function render(g, env = {}) {
    const outPath = path.join(os.tmpdir(), `cc-b3-${process.pid}-${Math.random().toString(36).slice(2)}.rgba`);
    try {
        const resp = runAdapter(['render'], {
            packPath: PACK, request: { ...g.request, packPath: PACK }, outPath,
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

test('batch3 pack carries four paint-capability skins and fits size budgets', () => {
    assert.ok(fs.existsSync(PACK), 'batch3.ccpack missing (run convert-assets --skins calico,panda,maodie,retriever ...)');
    const buf = fs.readFileSync(PACK);
    const raw = buf.length;
    const deflated = zlib.deflateRawSync(buf).length;
    assert.ok(raw <= 2800000, `batch3 raw size ${raw} exceeds 2,800,000 B budget`);
    assert.ok(deflated <= 700000, `batch3 deflate size ${deflated} exceeds 700,000 B budget`);
    const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
    assert.deepEqual(manifest.skins.map(s => s.key), ['calico', 'panda', 'maodie', 'retriever']);
    const rest = ['nk.pushIdle', 'nk.idle', 'nk.slowWalk', 'nk.lastStep', 'nk.pushLastStep',
        'nk.pushSlowWalk', 'nk.pushWalk', 'nk.pushRun', 'nk.roll', 'nk.spinFall'];
    for (const skin of manifest.skins) {
        assert.equal(skin.clips.length, 26, `${skin.key} clip count`);
        for (const cid of rest) assert.ok(skin.clips.some(c => c.contract === cid), `${skin.key} missing ${cid}`);
        assert.ok(skin.clips.some(c => c.contract === 'clip.idle'), `${skin.key} missing clip.idle`);
    }
    const all = JSON.parse(fs.readFileSync(path.join(ROOT, 'spec', 'generated', 'all-skins.manifest.json'), 'utf8'));
    for (const key of ['panda', 'maodie', 'retriever']) {
        const cur = manifest.skins.find(s => s.key === key).clips.find(c => c.contract === 'clip.pawLeft');
        const old = all.skins.find(s => s.key === key).clips.find(c => c.contract === 'clip.pawLeft');
        assert.notEqual(cur.contentHash, old.contentHash, `${key} classic must use style/animal-specific frames`);
    }
    assert.deepEqual(manifest.skins.find(s => s.key === 'calico').capabilities, ['cc.raster.coat-calico.v1']);
    assert.deepEqual(manifest.skins.find(s => s.key === 'panda').capabilities, ['cc.raster.coat-mask.v1']);
    assert.deepEqual(manifest.skins.find(s => s.key === 'maodie').capabilities, ['cc.raster.coat-mask.v1']);
    assert.deepEqual(manifest.skins.find(s => s.key === 'retriever').capabilities, ['cc.raster.fur-shade.v1']);
});

test('batch3 suite covers contracts, hook families, event chain and capability degrade vectors', () => {
    const suite = JSON.parse(fs.readFileSync(SUITE, 'utf8'));
    const l1 = suite.l1.vectors;
    for (const skin of ['calico', 'panda', 'maodie', 'retriever']) {
        const contracts = l1.filter(v => v.coverage?.kind === 'contract' && v.coverage.skinKey === skin);
        assert.equal(contracts.length, 26, `${skin} contract vectors`);
        for (const cid of ['clip.idle', 'clip.pawLeft', 'nk.pushWalk', 'nk.idle', 'nk.spinFall']) {
            assert.ok(contracts.some(v => v.coverage.contract === cid), `${skin} vector missing ${cid}`);
        }
    }
    for (const fam of ['calico', 'panda', 'maodie', 'canine_upstream']) {
        assert.ok(l1.some(v => v.id === `hook.${fam}`), `missing hook vector ${fam}`);
    }
    for (const id of ['event.preferred', 'event.fallback', 'event.none', 'event.empty']) {
        assert.ok(l1.some(v => v.id === id), `missing ${id}`);
    }
    for (const [cap, skin] of [
        ['cc.raster.coat-calico.v1', 'calico'], ['cc.raster.coat-mask.v1', 'panda'],
        ['cc.raster.coat-mask.v1', 'maodie'], ['cc.raster.fur-shade.v1', 'retriever'],
    ]) {
        assert.ok(l1.some(v => v.id === `capability.${cap}.${skin}` && v.coverage.degraded), `missing capability vector ${cap}/${skin}`);
    }
    assert.equal(suite.l2.goldens.filter(g => g.category === 'classic').length, 432);
    assert.equal(suite.l2.goldens.filter(g => g.category === 'rest' || g.category === 'push').length, 40);
    assert.equal(suite.l2.goldens.filter(g => g.category === 'capability').length, 4);

    ensureAdapter();
    const capBySkin = {
        calico: 'cc.raster.coat-calico.v1', panda: 'cc.raster.coat-mask.v1',
        maodie: 'cc.raster.coat-mask.v1', retriever: 'cc.raster.fur-shade.v1',
    };
    for (const [skin, cap] of Object.entries(capBySkin)) {
        const req = { skinKey: skin, clipId: 'clip.idle', yawIndex: 4, direction: 16, frame: 3 };
        const env = { packPath: PACK, request: { ...req, packPath: PACK } };
        const on = runAdapter(['eval'], env);
        assert.equal(on.ok, true, JSON.stringify(on));
        assert.ok(on.result.drawCommands.some(c => c.op === 'capability' && c.capability === cap), `${skin} missing ${cap} marker`);
        assert.deepEqual(on.skippedCapabilities, []);
        const off = runAdapter(['eval'], { ...env, request: { ...req, packPath: PACK, useCapabilities: [] } });
        assert.equal(off.ok, true, JSON.stringify(off));
        assert.ok(off.skippedCapabilities.includes(cap), `${skin} did not skip ${cap}`);
        assert.ok(off.warnings.some(w => w.code === 'capability_skipped' && w.capability === cap));
        assert.ok(!off.result.drawCommands.some(c => c.op === 'capability' && c.capability === cap));
    }
});

test('batch3 classic (including style-pose swipe), rest/push and capability goldens pass L2 gates', () => {
    ensureAdapter();
    const suite = JSON.parse(fs.readFileSync(SUITE, 'utf8'));
    const ids = [
        'classic.calico.idle.y4.f3', 'classic.panda.pawLeft.y0.f7',
        'classic.maodie.pawRight.y2.f7', 'classic.retriever.walk.y0.f3',
        'push.calico.nk.pushWalk.y4.f10', 'push.panda.nk.pushRun.y4.f10',
        'rest.maodie.nk.idle.y4.f18', 'rest.retriever.nk.roll.y2.f13',
        'capability.cc.raster.coat-calico.v1', 'capability.cc.raster.coat-mask.v1',
        'capability.cc.raster.coat-mask.v1.maodie', 'capability.cc.raster.fur-shade.v1',
    ];
    const metrics = [];
    for (const id of ids) {
        const g = suite.l2.goldens.find(x => x.id === id);
        assert.ok(g, `golden ${id} missing from batch3 suite`);
        const { bytes } = render(g);
        const m = comparePremulRgba(bytes, expected(g), 600, 600);
        metrics.push({ id, metrics: m });
        assert.ok(m.mae <= 3.0, `${id} MAE ${m.mae} exceeds worst gate`);
    }
    const gate = evaluateL2Limits(metrics);
    assert.equal(gate.pass, true, JSON.stringify(gate));
});

test('disabling a batch3 raster capability skips its layer with warning and rest of frame stays intact', () => {
    ensureAdapter();
    const caps = [
        ['calico', 'cc.raster.coat-calico.v1'], ['panda', 'cc.raster.coat-mask.v1'],
        ['maodie', 'cc.raster.coat-mask.v1'], ['retriever', 'cc.raster.fur-shade.v1'],
    ];
    for (const [skin, cap] of caps) {
        const req = { skinKey: skin, clipId: 'clip.idle', yawIndex: 4, direction: 16, frame: 3, width: 300, height: 300 };
        const g = { id: `toggle.${skin}`, request: req, image: '' };
        const on = render(g);
        assert.deepEqual(on.resp.skippedCapabilities, []);
        const off = render(g, { CC_PROTOCOL_DISABLE_CAPABILITIES: cap });
        assert.deepEqual(off.resp.skippedCapabilities, [cap]);
        assert.ok(off.resp.warnings.some(w => w.code === 'capability_skipped' && w.capability === cap));
        let nonEmpty = 0;
        for (let i = 3; i < off.bytes.length; i += 4) if (off.bytes[i]) nonEmpty++;
        assert.ok(nonEmpty > 100, `${skin} degraded render should keep remaining layers`);
        let diff = 0;
        for (let i = 0; i < on.bytes.length; i++) diff += Math.abs(on.bytes[i] - off.bytes[i]);
        const mae = diff / on.bytes.length;
        assert.ok(mae >= 0.01, `${skin} disabled capability delta ${mae.toFixed(4)} too small`);
    }
});

test('host default migration switch includes batch1..3 skins and keeps batch4 legacy', () => {
    const host = fs.readFileSync(path.join(ROOT, 'src', 'catpack_host.h'), 'utf8');
    const m = /#define CATCURSOR_NEW_RIG_SKINS "([^"]+)"/.exec(host);
    assert.ok(m, 'CATCURSOR_NEW_RIG_SKINS macro missing');
    const list = m[1].split(',');
    for (const k of ['black', 'orange', 'golden', 'rabbit', 'dog', 'pug', 'dachshund', 'hamster',
        'calico', 'panda', 'maodie', 'retriever']) assert.ok(list.includes(k), `missing ${k}`);
    for (const k of ['silver', 'devon', 'longhair']) assert.ok(!list.includes(k), `${k} should stay legacy`);
    assert.ok(/IDR_CATPACK3/.test(host) && /kMaxPacks = 3/.test(host));
    for (const n of ['batch1', 'batch2', 'batch3']) {
        assert.ok(fs.existsSync(path.join(ROOT, 'spec', 'generated', 'embedded', `${n}.ccpack.deflate`)), `${n} embedded pack missing`);
    }
});
