'use strict';

// #31 batch-2 pack/render checks: dog/pug/dachshund/hamster carry their own
// animal classic frames, shared rest/push clips, capability vectors, and stay
// within the v1 size budgets; sampled L2 goldens (classic + new rest/push)
// pass the pixel gates and the host default switch includes the new batch.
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
const PACK = path.join(ROOT, 'spec', 'generated', 'batch2.ccpack');
const MANIFEST = path.join(ROOT, 'spec', 'generated', 'batch2.manifest.json');
const SUITE = path.join(ROOT, 'spec', 'fixtures', 'batch2', 'batch2.suite.json');
const IMAGES = path.join(ROOT, 'spec', 'fixtures', 'batch2');

function ensureAdapter() {
    if (fs.existsSync(ADAPTER)) return;
    const r = cp.spawnSync('cmd', ['/c', path.join(ROOT, 'tests', 'rig', 'build_ccpack.cmd')], {
        cwd: path.join(ROOT, 'tests', 'rig'), encoding: 'utf8', timeout: 120000,
    });
    assert.equal(r.status, 0, `adapter build failed:\n${r.stdout}\n${r.stderr}`);
}

function renderGolden(g) {
    const outPath = path.join(os.tmpdir(), `cc-b2-${process.pid}-${Math.random().toString(36).slice(2)}.rgba`);
    try {
        const envelope = { packPath: PACK, request: { ...g.request, packPath: PACK }, outPath };
        const r = cp.spawnSync(ADAPTER, ['render'], {
            cwd: ROOT, input: JSON.stringify(envelope), encoding: 'utf8', timeout: 30000,
        });
        assert.equal(r.status, 0, `render ${g.id} failed: ${r.stderr}\n${r.stdout}`);
        const resp = JSON.parse(r.stdout);
        assert.equal(resp.ok, true, `render ${g.id} returned error: ${r.stdout}`);
        const actual = fs.readFileSync(outPath);
        const expPath = path.isAbsolute(g.image) ? g.image : path.resolve(IMAGES, g.image);
        const expected = zlib.gunzipSync(fs.readFileSync(expPath));
        return comparePremulRgba(actual, expected, 600, 600);
    } finally {
        try { fs.unlinkSync(outPath); } catch { /* ignore */ }
    }
}

function evalRequest(req) {
    const resp = cp.spawnSync(ADAPTER, ['eval'], {
        cwd: ROOT, input: JSON.stringify({ packPath: PACK, request: { ...req, packPath: PACK } }),
        encoding: 'utf8', timeout: 30000,
    });
    assert.equal(resp.status, 0, resp.stderr);
    const parsed = JSON.parse(resp.stdout);
    assert.equal(parsed.ok, true, JSON.stringify(parsed));
    return parsed;
}

test('batch2 pack carries four pure-core skins with animal classic frames and fits size budgets', () => {
    assert.ok(fs.existsSync(PACK), 'batch2.ccpack missing (run convert-assets --skins dog,pug,dachshund,hamster --classic-variants ...)');
    const raw = fs.statSync(PACK).size;
    const deflated = zlib.deflateRawSync(fs.readFileSync(PACK)).length;
    assert.ok(raw <= 2800000, `batch2 raw size ${raw} exceeds 2,800,000 B budget`);
    assert.ok(deflated <= 700000, `batch2 deflate size ${deflated} exceeds 700,000 B budget`);
    const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
    assert.deepEqual(manifest.skins.map(s => s.key), ['dog', 'pug', 'dachshund', 'hamster']);
    const rest = ['nk.pushIdle', 'nk.idle', 'nk.slowWalk', 'nk.lastStep', 'nk.pushLastStep',
        'nk.pushSlowWalk', 'nk.pushWalk', 'nk.pushRun', 'nk.roll', 'nk.spinFall'];
    for (const skin of manifest.skins) {
        assert.equal(skin.clips.length, 26, `${skin.key} clip count`);
        for (const cid of rest) assert.ok(skin.clips.some(c => c.contract === cid), `${skin.key} missing ${cid}`);
        assert.ok(skin.clips.some(c => c.contract === 'clip.idle'), `${skin.key} missing clip.idle`);
    }
    const dogIdle = manifest.skins[0].clips.find(c => c.contract === 'clip.idle');
    const all = JSON.parse(fs.readFileSync(path.join(ROOT, 'spec', 'generated', 'all-skins.manifest.json'), 'utf8'));
    const allDogIdle = all.skins.find(s => s.key === 'dog').clips.find(c => c.contract === 'clip.idle');
    assert.notEqual(dogIdle.contentHash, allDogIdle.contentHash, 'dog classic clips must use animal-specific frames');
});

test('batch2 suite covers every clip contract, event candidate chain and hooks/capability', () => {
    const suite = JSON.parse(fs.readFileSync(SUITE, 'utf8'));
    const l1 = suite.l1.vectors;
    for (const skin of ['dog', 'pug', 'dachshund', 'hamster']) {
        const contracts = l1.filter(v => v.coverage?.kind === 'contract' && v.coverage.skinKey === skin);
        assert.equal(contracts.length, 26, `${skin} contract vectors`);
        for (const cid of ['clip.idle', 'nk.pushWalk', 'nk.idle', 'nk.spinFall']) {
            assert.ok(contracts.some(v => v.coverage.contract === cid), `${skin} vector missing ${cid}`);
        }
    }
    assert.ok(l1.some(v => v.id === 'hook.canine' && v.coverage.skinKey === 'dog'));
    assert.ok(l1.some(v => v.id === 'hook.hamster' && v.coverage.skinKey === 'hamster'));
    for (const id of ['event.preferred', 'event.fallback', 'event.none', 'event.empty']) {
        assert.ok(l1.some(v => v.id === id), `missing ${id}`);
    }
    assert.ok(l1.some(v => v.id === 'capability.cc.vector.canine-paint.v1' && v.coverage.degraded));
    assert.equal(suite.l2.goldens.filter(g => g.category === 'classic').length, 432);
    assert.equal(suite.l2.goldens.filter(g => g.category === 'rest' || g.category === 'push').length, 40);
    ensureAdapter();
    const hook = evalRequest({ skinKey: 'dog', clipId: 'clip.idle', yawIndex: 3, direction: 16, frame: 2 });
    assert.ok(hook.result.drawCommands.some(c => c.op === 'capability' && c.capability === 'cc.vector.canine-paint.v1'));
    const ham = evalRequest({ skinKey: 'hamster', clipId: 'clip.idle', yawIndex: 3, direction: 16, frame: 2 });
    assert.ok(Array.isArray(ham.result.drawCommands) && ham.result.drawCommands.length > 0);
    const eventPack = path.join(ROOT, 'spec', 'fixtures', 'conformance', 'event-props.ccpack');
    const ev = cp.spawnSync(ADAPTER, ['eval'], {
        cwd: ROOT, input: JSON.stringify({ packPath: eventPack, request: { skinKey: 'black', clipId: 'clip.idle', yawIndex: 0, direction: 1, frame: 0, eventSlot: 'event.fallback', packPath: eventPack } }),
        encoding: 'utf8', timeout: 30000,
    });
    assert.equal(ev.status, 0, ev.stderr);
    assert.equal(JSON.parse(ev.stdout).result.selectedSlot.clipId, 'black.clip.meow');
});

test('batch2 classic and new rest/push goldens pass L2 pixel gates', () => {
    ensureAdapter();
    const suite = JSON.parse(fs.readFileSync(SUITE, 'utf8'));
    const ids = [
        'classic.dog.idle.y4.f3', 'classic.pug.walk.y0.f3',
        'classic.dachshund.sit.y0.f17', 'classic.hamster.idle.y8.f5',
        'push.dog.nk.pushWalk.y4.f10', 'push.pug.nk.pushRun.y4.f10',
        'rest.dachshund.nk.idle.y4.f18', 'rest.hamster.nk.roll.y2.f13',
    ];
    const metrics = [];
    for (const id of ids) {
        const g = suite.l2.goldens.find(x => x.id === id);
        assert.ok(g, `golden ${id} missing from batch2 suite`);
        const m = renderGolden(g);
        metrics.push({ id, metrics: m });
        assert.ok(m.mae <= 3.0, `${id} MAE ${m.mae} exceeds worst gate`);
    }
    const gate = evaluateL2Limits(metrics);
    assert.equal(gate.pass, true, JSON.stringify(gate));
});

test('host default migration switch includes batch1 and batch2 skins and keeps batch3/4 legacy', () => {
    const host = fs.readFileSync(path.join(ROOT, 'src', 'catpack_host.h'), 'utf8');
    const m = /#define CATCURSOR_NEW_RIG_SKINS "([^"]+)"/.exec(host);
    assert.ok(m, 'CATCURSOR_NEW_RIG_SKINS macro missing');
    const list = m[1].split(',');
    for (const k of ['black', 'orange', 'golden', 'rabbit', 'dog', 'pug', 'dachshund', 'hamster']) assert.ok(list.includes(k), `missing ${k}`);
    for (const k of ['calico', 'panda', 'maodie', 'retriever', 'silver', 'devon', 'longhair']) assert.ok(!list.includes(k), `${k} should stay legacy`);
    assert.ok(/IDR_CATPACK2/.test(host) && /loadEmbeddedPack/.test(host));
    assert.ok(fs.existsSync(path.join(ROOT, 'spec', 'generated', 'embedded', 'batch1.ccpack.deflate')));
    assert.ok(fs.existsSync(path.join(ROOT, 'spec', 'generated', 'embedded', 'batch2.ccpack.deflate')));
});
