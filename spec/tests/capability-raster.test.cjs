'use strict';

// #30 Native C++ optional raster capability tests: representative fixture pack,
// capability on/off pixel behavior, L1 marker consistency and L2 runner report.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const zlib = require('node:zlib');
const { comparePremulRgba, evaluateL2Limits } = require('../tools/lib/compare.cjs');
const { runConformance } = require('../tools/lib/runner.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const ADAPTER = path.join(ROOT, 'tests', 'rig', 'build', 'ccpack_adapter.exe');
const FIXTURES = path.join(ROOT, 'spec', 'fixtures', 'conformance');
const FIXTURE_PACK = path.join(ROOT, 'spec', 'fixtures', 'capability', 'capability.ccpack');
const SUITE = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'all-skins.suite.json'), 'utf8'));

const RASTER_CAPS = [
    'cc.raster.coat-calico.v1',
    'cc.raster.coat-mask.v1',
    'cc.raster.fur-shade.v1',
    'cc.raster.leg-shade.v1',
    'cc.raster.ear-lining.v1',
    'cc.raster.tail-material.v1',
];

// Visible on/off probes (idle yaw/frame where the capability pass changes pixels).
const VISIBLE_VECTORS = {
    'cc.raster.coat-calico.v1': { skinKey: 'calico', yawIndex: 4, frame: 3 },
    'cc.raster.coat-mask.v1': { skinKey: 'panda', yawIndex: 4, frame: 3 },
    'cc.raster.fur-shade.v1': { skinKey: 'retriever', yawIndex: 4, frame: 3 },
    'cc.raster.leg-shade.v1': { skinKey: 'silver', yawIndex: 2, frame: 1 },
    'cc.raster.ear-lining.v1': { skinKey: 'longhair', yawIndex: 0, frame: 3 },
    'cc.raster.tail-material.v1': { skinKey: 'silver', yawIndex: 8, frame: 1 },
};

function goldenByCap(cap) {
    return SUITE.l2.goldens.find(g => g.capability === cap);
}

function ensureAdapter() {
    if (fs.existsSync(ADAPTER)) return;
    const r = cp.spawnSync('cmd', ['/c', path.join(ROOT, 'tests', 'rig', 'build_ccpack.cmd')], {
        cwd: path.join(ROOT, 'tests', 'rig'), encoding: 'utf8', timeout: 120000,
    });
    assert.equal(r.status, 0, `adapter build failed:\n${r.stdout}\n${r.stderr}`);
}

function runAdapter(args, input, env = {}) {
    const r = cp.spawnSync(ADAPTER, args, {
        cwd: ROOT,
        input: input === undefined ? undefined : JSON.stringify(input),
        encoding: 'utf8',
        env: { ...process.env, ...env },
        timeout: 30000,
    });
    let json = null;
    try { json = JSON.parse(r.stdout); } catch { /* keep raw */ }
    return { ...r, json };
}

function renderTo(file, request, env = {}) {
    const r = runAdapter(['render'], {
        protocolVersion: 1, command: 'render', packPath: FIXTURE_PACK, request, outPath: file,
    }, env);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.json && r.json.ok, JSON.stringify(r.json));
    return r.json;
}

function mae(a, b) {
    let s = 0;
    for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
    return s / a.length;
}

test('capability fixture pack covers the six optional raster capabilities', () => {
    ensureAdapter();
    assert.ok(fs.existsSync(FIXTURE_PACK), 'capability fixture pack missing');
    const info = runAdapter(['packinfo', FIXTURE_PACK]);
    assert.equal(info.status, 0, info.stderr);
    assert.equal(info.json.ok, true);
    assert.equal(info.json.skins, 5);
    for (const cap of RASTER_CAPS) {
        const sk = VISIBLE_VECTORS[cap].skinKey;
        const evalReq = {
            protocolVersion: 1, command: 'eval', packPath: FIXTURE_PACK,
            request: { skinKey: sk, clipId: 'clip.idle', yawIndex: 4, direction: 16, frame: 3 },
        };
        const on = runAdapter(['eval'], evalReq);
        assert.equal(on.json.ok, true);
        assert.deepEqual(on.json.skippedCapabilities, []);
        const marker = on.json.result.drawCommands.find(c => c.op === 'capability' && c.capability === cap);
        assert.ok(marker, `${cap} marker missing for ${sk}`);
        const skinCaps = [...new Set(on.json.result.drawCommands
            .filter(c => c.op === 'capability').map(c => c.capability))];
        const without = skinCaps.filter(x => x !== cap);
        const off = runAdapter(['eval'], { ...evalReq, request: { ...evalReq.request, useCapabilities: without } });
        assert.equal(off.json.ok, true);
        assert.ok(off.json.skippedCapabilities.includes(cap));
        assert.ok(off.json.warnings.some(w => w.code === 'capability_skipped' && w.capability === cap));
        const expected = on.json.result.drawCommands.filter(c => !(c.op === 'capability' && c.capability === cap));
        assert.deepEqual(off.json.result.drawCommands, expected);
    }
});

test('six raster capabilities pass L2 pixel thresholds and toggle visibly', () => {
    ensureAdapter();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-cap-raster-'));
    try {
        const samples = [];
        for (const cap of RASTER_CAPS) {
            const g = goldenByCap(cap);
            assert.ok(g, `missing L2 golden for ${cap}`);
            const onFile = path.join(dir, `${cap}.on.rgba`);
            const offFile = path.join(dir, `${cap}.off.rgba`);
            const on = renderTo(onFile, g.request);
            assert.deepEqual(on.skippedCapabilities, []);
            const off = renderTo(offFile, g.request, { CC_PROTOCOL_DISABLE_CAPABILITIES: cap });
            assert.deepEqual(off.skippedCapabilities, [cap]);
            assert.ok(off.warnings.some(w => w.code === 'capability_skipped' && w.capability === cap));
            const expected = zlib.gunzipSync(fs.readFileSync(path.join(FIXTURES, g.image)));
            const metrics = comparePremulRgba(fs.readFileSync(onFile), expected, 600, 600);
            samples.push({ id: cap, metrics });
            assert.ok(metrics.mae <= 3.0, `${cap} L2 mae ${metrics.mae}`);

            const vis = VISIBLE_VECTORS[cap];
            const visReq = {
                skinKey: vis.skinKey, clipId: 'clip.idle', yawIndex: vis.yawIndex,
                direction: 16, frame: vis.frame, width: 300, height: 300,
            };
            const vOn = path.join(dir, `${cap}.vis.on.rgba`);
            const vOff = path.join(dir, `${cap}.vis.off.rgba`);
            renderTo(vOn, visReq);
            renderTo(vOff, visReq, { CC_PROTOCOL_DISABLE_CAPABILITIES: cap });
            const delta = mae(fs.readFileSync(vOn), fs.readFileSync(vOff));
            assert.ok(delta >= 0.005, `${cap} enabled/disabled delta ${delta.toFixed(4)} too small`);
        }
        const verdict = evaluateL2Limits(samples, { avgMae: 1.5, avgPsnr: 34, worstMae: 3.0 });
        assert.equal(verdict.pass, true, JSON.stringify(verdict));
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('runner reports capability pass when enabled and skipped/degraded when disabled', () => {
    ensureAdapter();
    const tmpSuite = path.join(FIXTURES, `.capability-suite-${process.pid}.tmp.json`);
    const goldens = RASTER_CAPS.map(cap => {
        const g = goldenByCap(cap);
        return {
            id: g.id, request: g.request, category: 'capability', capability: cap,
            image: g.image, width: g.width, height: g.height,
            imageBytes: g.imageBytes, imageSha256: g.imageSha256,
        };
    });
    const suite = {
        schemaVersion: 1,
        name: 'capability-fixture',
        packPath: FIXTURE_PACK,
        l2: { thresholds: { avgMae: 1.5, avgPsnr: 34, worstMae: 3.0 }, goldens },
    };
    fs.writeFileSync(tmpSuite, JSON.stringify(suite, null, 2));
    try {
        const enabled = runConformance({ adapterPath: ADAPTER, suitePath: tmpSuite, stages: ['l2'] });
        assert.equal(enabled.ok, true, JSON.stringify(enabled.errors));
        assert.equal(enabled.stages.l2.metrics.sampleCount, 6);
        assert.equal(enabled.stages.l2.pass, true);
        for (const cap of RASTER_CAPS) {
            assert.equal(enabled.capabilities[cap].pass, 1, `${cap} enabled pass count`);
            assert.equal(enabled.capabilities[cap].skipped, 0);
        }
        const disabledCap = 'cc.raster.leg-shade.v1';
        const disabled = runConformance({
            adapterPath: ADAPTER, suitePath: tmpSuite, stages: ['l2'], disableCapabilities: [disabledCap],
        });
        assert.equal(disabled.ok, true, JSON.stringify(disabled.errors));
        assert.equal(disabled.stages.l2.metrics.sampleCount, 5);
        assert.equal(disabled.capabilities[disabledCap].pass, 0);
        assert.equal(disabled.capabilities[disabledCap].skipped, 1);
        assert.equal(disabled.capabilities[disabledCap].degradedPass, 1);
        const entry = disabled.stages.l2.results.find(r => r.id === `capability.${disabledCap}`);
        assert.equal(entry.status, 'skipped');
        assert.equal(entry.capabilityMode, 'degrade');
        assert.equal(entry.degradeOk, true);
    } finally {
        fs.rmSync(tmpSuite, { force: true });
    }
});
