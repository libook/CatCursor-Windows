'use strict';

// #28 C++ CatPack core slice tests: standalone/embedded pack loading, protocol
// adapter capabilities/eval, L1 conformance and negative pack cases.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const catpack = require('../tools/lib/catpack.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const ADAPTER = path.join(ROOT, 'tests', 'rig', 'build', 'ccpack_adapter.exe');
const FIXTURES = path.join(ROOT, 'spec', 'fixtures', 'conformance');
const SUITE = path.join(FIXTURES, 'all-skins.suite.json');
const EVENT_PACK = path.join(FIXTURES, 'event-props.ccpack');
const PACK = path.join(ROOT, 'spec', 'generated', 'all-skins.ccpack');

function ensureAdapter() {
    if (fs.existsSync(ADAPTER)) return;
    const r = cp.spawnSync('cmd', ['/c', path.join(ROOT, 'tests', 'rig', 'build_ccpack.cmd')], {
        cwd: path.join(ROOT, 'tests', 'rig'), encoding: 'utf8', timeout: 120000,
    });
    assert.equal(r.status, 0, `adapter build failed:\n${r.stdout}\n${r.stderr}`);
    assert.ok(fs.existsSync(ADAPTER), 'adapter executable missing after build');
}

function run(args, input, opts = {}) {
    const r = cp.spawnSync(ADAPTER, args, {
        cwd: opts.cwd || ROOT,
        input: input === undefined ? undefined : (typeof input === 'string' ? input : JSON.stringify(input)),
        encoding: 'utf8',
        env: { ...process.env, ...(opts.env || {}) },
        timeout: 30000,
    });
    let json = null;
    try { json = JSON.parse(r.stdout); } catch { /* raw output kept below */ }
    return { ...r, json, stdout: r.stdout, stderr: r.stderr };
}

function rawPackToSections(buf) {
    const toc = buf.readUInt32LE(20);
    const count = buf.readUInt32LE(16);
    const sections = [];
    for (let i = 0; i < count; i++) {
        const e = toc + i * 32;
        const type = buf.readUInt32LE(e);
        const version = buf.readUInt16LE(e + 4);
        const offset = buf.readUInt32LE(e + 8);
        const length = buf.readUInt32LE(e + 12);
        const itemCount = buf.readUInt32LE(e + 16);
        const stride = buf.readUInt32LE(e + 20);
        sections.push({ type, version, data: Buffer.from(buf.subarray(offset, offset + length)), itemCount, stride });
    }
    return sections;
}

function withTempDir(fn) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccpack-cpp-'));
    try { return fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('C++ adapter capabilities match protocol v1', () => {
    ensureAdapter();
    const r = run(['capabilities']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.json.protocolVersion, 1);
    assert.equal(r.json.command, 'capabilities');
    assert.equal(r.json.engine.stack, 'cpp');
    assert.deepEqual(r.json.capabilities, [
        'cc.raster.coat-calico.v1', 'cc.raster.coat-mask.v1', 'cc.raster.fur-shade.v1',
        'cc.raster.leg-shade.v1', 'cc.raster.ear-lining.v1', 'cc.raster.tail-material.v1',
        'cc.vector.canine-paint.v1',
    ]);
    const disabled = run(['capabilities'], undefined, { env: { CC_PROTOCOL_DISABLE_CAPABILITIES: 'cc.raster.leg-shade.v1' } });
    assert.ok(!disabled.json.capabilities.includes('cc.raster.leg-shade.v1'));
    assert.equal(disabled.json.capabilities.length, 6);
});

test('C++ adapter reads embedded read-only pack resource without Node', () => {
    ensureAdapter();
    const r = run(['packinfo', '--embedded']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.skins, 1);
    assert.equal(r.json.hooks, 1);
    assert.deepEqual(r.json.warnings, []);
});

test('C++ core passes the full L1 conformance suite', () => {
    ensureAdapter();
    withTempDir(dir => {
        const out = path.join(dir, 'l1.json');
        const runner = path.join(ROOT, 'spec', 'tools', 'conformance-runner.cjs');
        const r = cp.spawnSync(process.execPath, [
            runner, '--adapter', ADAPTER, '--suite', SUITE, '--mode', 'pr', '--stages', 'l1', '--out', out,
        ], { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
        assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
        const report = JSON.parse(fs.readFileSync(out, 'utf8'));
        assert.equal(report.stages.l1.results.length, 96);
        const fails = report.stages.l1.results.filter(x => x.status !== 'pass');
        assert.deepEqual(fails.map(x => x.id), []);
    });
});

test('C++ adapter rejects a higher pack major version', () => {
    ensureAdapter();
    withTempDir(dir => {
        const buf = fs.readFileSync(EVENT_PACK);
        buf.writeUInt16LE(2, 8);
        const bad = path.join(dir, 'future.ccpack');
        fs.writeFileSync(bad, buf);
        const info = run(['packinfo', bad]);
        assert.equal(info.status, 1);
        assert.equal(info.json.ok, false);
        assert.match(info.json.error, /unsupported pack major version 2/);
        const req = {
            packPath: bad,
            request: { skinKey: 'black', clipId: 'clip.idle', yawIndex: 0, direction: 1, frame: 0 },
        };
        const ev = run(['eval'], req);
        assert.equal(ev.status, 0);
        assert.equal(ev.json.ok, false);
        assert.match(ev.json.error, /unsupported pack major version 2/);
    });
});

test('C++ adapter skips unknown sections with warnings and still evaluates', () => {
    ensureAdapter();
    withTempDir(dir => {
        const sections = rawPackToSections(fs.readFileSync(EVENT_PACK));
        assert.ok(!sections.some(s => s.type === 0x0101));
        sections.push({ type: 0x0101, version: 1, data: Buffer.from('future-section'), itemCount: 14, stride: 1 });
        const extended = path.join(dir, 'unknown-section.ccpack');
        fs.writeFileSync(extended, catpack.encodePack({ sections }));
        const info = run(['packinfo', extended]);
        assert.equal(info.status, 0, info.stderr);
        assert.equal(info.json.ok, true);
        assert.ok(info.json.warnings.some(w => w.code === 'unknown_section'));
        const ev = run(['eval'], {
            packPath: extended,
            request: { skinKey: 'black', clipId: 'clip.idle', yawIndex: 0, direction: 1, frame: 0 },
        });
        assert.equal(ev.json.ok, true);
        assert.ok(ev.json.warnings.some(w => w.code === 'unknown_section'));
    });
});

test('C++ adapter degrades missing capabilities with skip warnings', () => {
    ensureAdapter();
    const suite = JSON.parse(fs.readFileSync(SUITE, 'utf8'));
    const vec = suite.l1.vectors.find(v => v.id === 'capability.cc.raster.coat-mask.v1');
    assert.ok(vec);
    const cap = vec.requires[0];
    const packPath = path.resolve(FIXTURES, suite.packPath || '../generated/all-skins.ccpack');
    const req = { packPath, request: vec.request };
    const full = run(['eval'], req);
    assert.equal(full.json.ok, true);
    assert.ok(full.json.result.drawCommands.some(c => c.op === 'capability' && c.capability === cap));
    const degraded = run(['eval'], req, { env: { CC_PROTOCOL_DISABLE_CAPABILITIES: cap } });
    assert.equal(degraded.status, 0, degraded.stderr);
    assert.equal(degraded.json.ok, true);
    assert.ok(degraded.json.skippedCapabilities.includes(cap));
    assert.ok(degraded.json.warnings.some(w => w.code === 'capability_skipped' && w.capability === cap));
    assert.ok(!degraded.json.result.drawCommands.some(c => c.op === 'capability' && c.capability === cap));
});

test('C++ adapter handles malformed JSON with protocol exit code 2', () => {
    ensureAdapter();
    const r = run(['eval'], '{not json');
    assert.equal(r.status, 2);
    assert.equal(r.json.ok, false);
    assert.match(r.json.error, /invalid JSON/);
});
