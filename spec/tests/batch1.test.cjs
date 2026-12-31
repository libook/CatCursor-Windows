'use strict';

// #29 batch-1 pack/render checks: the batch-1 subset pack carries rabbit's own
// classic clips plus black/orange rest pools, stays within the v1 size budgets,
// and renders sampled goldens inside the L2 pixel gates.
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
const BATCH_PACK = path.join(ROOT, 'spec', 'generated', 'batch1.ccpack');
const BATCH_MANIFEST = path.join(ROOT, 'spec', 'generated', 'batch1.manifest.json');
const SUITE = path.join(ROOT, 'spec', 'fixtures', 'conformance', 'all-skins.suite.json');
const IMAGES = path.join(ROOT, 'spec', 'fixtures', 'conformance', 'images');

function ensureAdapter() {
    if (fs.existsSync(ADAPTER)) return;
    const r = cp.spawnSync('cmd', ['/c', path.join(ROOT, 'tests', 'rig', 'build_ccpack.cmd')], {
        cwd: path.join(ROOT, 'tests', 'rig'), encoding: 'utf8', timeout: 120000,
    });
    assert.equal(r.status, 0, `adapter build failed:\n${r.stdout}\n${r.stderr}`);
}

function renderGolden(g) {
    const outPath = path.join(os.tmpdir(), `cc-b1-${process.pid}-${Math.random().toString(36).slice(2)}.rgba`);
    try {
        const envelope = { packPath: BATCH_PACK, request: { ...g.request, packPath: BATCH_PACK }, outPath };
        const r = cp.spawnSync(ADAPTER, ['render'], {
            cwd: ROOT, input: JSON.stringify(envelope), encoding: 'utf8', timeout: 30000,
        });
        assert.equal(r.status, 0, `render ${g.id} failed: ${r.stderr}\n${r.stdout}`);
        const resp = JSON.parse(r.stdout);
        assert.equal(resp.ok, true, `render ${g.id} returned error: ${r.stdout}`);
        const actual = fs.readFileSync(outPath);
        const expected = zlib.gunzipSync(fs.readFileSync(path.join(IMAGES, `${g.id}.rgba.gz`)));
        return comparePremulRgba(actual, expected, 600, 600);
    } finally {
        try { fs.unlinkSync(outPath); } catch { /* ignore */ }
    }
}

test('batch1 pack uses rabbit-specific classic frames and fits size budgets', () => {
    assert.ok(fs.existsSync(BATCH_PACK), 'batch1.ccpack missing (run convert-assets with --classic-variants rabbit)');
    const raw = fs.statSync(BATCH_PACK).size;
    const deflated = zlib.deflateRawSync(fs.readFileSync(BATCH_PACK)).length;
    assert.ok(raw <= 2800000, `batch1 raw size ${raw} exceeds 2,800,000 B budget`);
    assert.ok(deflated <= 700000, `batch1 deflate size ${deflated} exceeds 700,000 B budget`);
    const manifest = JSON.parse(fs.readFileSync(BATCH_MANIFEST, 'utf8'));
    assert.deepEqual(manifest.skins.map(s => s.key), ['black', 'orange', 'golden', 'rabbit']);
    const rabbit = manifest.skins.find(s => s.key === 'rabbit');
    const black = manifest.skins.find(s => s.key === 'black');
    const rabbitIdle = rabbit.clips.find(c => c.contract === 'clip.idle');
    const blackIdle = black.clips.find(c => c.contract === 'clip.idle');
    assert.notEqual(rabbitIdle.contentHash, blackIdle.contentHash, 'rabbit classic clips must not alias the shared cat frames');
});

test('batch1 rabbit classic and black/orange rest/push goldens pass L2 pixel gates', () => {
    ensureAdapter();
    const suite = JSON.parse(fs.readFileSync(SUITE, 'utf8'));
    const ids = [
        'classic.rabbit.idle.y8.f5',
        'classic.rabbit.walk.y8.f12',
        'classic.rabbit.sit.y0.f17',
        'classic.rabbit.purr360.y0.f29',
        'classic.rabbit.sleep.y0.f19',
        'classic.golden.idle.y4.f0',
        'rest.black.nk.doze.f5',
        'push.black.nk.pushWalk.y0.f5',
    ];
    const metrics = [];
    for (const id of ids) {
        const g = suite.l2.goldens.find(x => x.id === id);
        assert.ok(g, `golden ${id} missing from suite`);
        const m = renderGolden(g);
        metrics.push({ id, m });
        assert.ok(m.mae <= 3.0, `${id} MAE ${m.mae} exceeds worst gate`);
    }
    const gate = evaluateL2Limits(metrics.map(x => ({ metrics: x.m })));
    assert.equal(gate.pass, true, JSON.stringify(gate));
});

test('adapter bench returns schema-shaped metrics for the embedded batch1 pack', () => {
    ensureAdapter();
    const r = cp.spawnSync(ADAPTER, ['bench'], {
        cwd: ROOT, input: JSON.stringify({ packPath: BATCH_PACK, request: { iterations: 8 } }),
        encoding: 'utf8', timeout: 30000,
    });
    assert.equal(r.status, 0, r.stderr);
    const resp = JSON.parse(r.stdout);
    assert.equal(resp.ok, true);
    assert.equal(resp.result.packBytes, fs.statSync(BATCH_PACK).size);
    assert.equal(resp.result.engine.stack, 'cpp');
    assert.ok(resp.result.workloads.length >= 1);
    assert.ok(Number.isFinite(resp.result.summary.singleFrameMsP50));
    assert.ok(Number.isFinite(resp.result.summary.memoryMiB));
});
