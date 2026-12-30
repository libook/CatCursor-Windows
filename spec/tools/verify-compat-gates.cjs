#!/usr/bin/env node
'use strict';
// #34 compatibility gates: high-major rejection, unknown-capability skip,
// version/capability/pack-hash locking, and paired engine+asset rollback.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const cp = require('node:child_process');
const catpack = require('./lib/catpack.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const ADAPTER = path.resolve(process.argv.includes('--adapter')
    ? process.argv[process.argv.indexOf('--adapter') + 1]
    : path.join(ROOT, 'tests', 'rig', 'build', 'ccpack_adapter.exe'));
const PACK = path.join(ROOT, 'spec', 'generated', 'animals.ccpack');
const MANIFEST = path.join(ROOT, 'spec', 'generated', 'animals.manifest.json');
const OUT = path.join(ROOT, 'spec', 'reports', 'compatibility-report.json');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');

function adapter(args, input) {
    const r = cp.spawnSync(ADAPTER, args, { cwd: ROOT, input: input === undefined ? undefined : JSON.stringify(input), encoding: 'utf8', timeout: 30000 });
    let json = null;
    try { json = JSON.parse(r.stdout); } catch { /* non-JSON is fine for failures */ }
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, json };
}
function evalPack(packPath, request) {
    const env = { packPath, request: { ...request, packPath } };
    return adapter(['eval'], env);
}
function packinfo(packPath) {
    return adapter(['packinfo', packPath]);
}
function refreshDigest(buf) {
    const digest = crypto.createHash('sha256');
    digest.update(buf.subarray(0, 32));
    digest.update(buf.subarray(64));
    digest.digest().copy(buf, 32);
}

const report = { gates: {}, ok: false };
const fail = (msg) => { throw new Error(msg); };

try {
    // 1) Pack hash + manifest lock.
    const packBuf = fs.readFileSync(PACK);
    const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
    if (manifest.pack.sha256 !== sha(packBuf)) fail('manifest pack.sha256 does not match animals.ccpack');
    const info = packinfo(PACK);
    if (info.status !== 0 || !info.json || info.json.ok !== true) fail(`packinfo failed: ${info.stderr || info.stdout}`);
    const fv = info.json.result?.formatVersion || info.json.formatVersion;
    const fvMajor = typeof fv === 'object' && fv ? fv.major : Math.floor(fv / 100);
    if (!fv || fvMajor !== 1) fail('packinfo formatVersion major is not 1');
    report.gates.packHashAndVersionLock = { ok: true, sha256: sha(packBuf), formatVersion: fv, manifestLocked: true };

    // 2) High major version is rejected before decoding.
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-compat-'));
    const majorPack = path.join(tmp, 'major2.ccpack');
    const badMajor = Buffer.from(packBuf);
    badMajor.writeUInt16LE(2, 8);
    fs.writeFileSync(majorPack, badMajor);
    const rMajor = evalPack(majorPack, { skinKey: 'black', clipId: 'clip.idle', yawIndex: 4, direction: 16, frame: 0 });
    const majorErr = `${rMajor.stdout}\n${rMajor.stderr}`;
    if (rMajor.status === 0 && rMajor.json && rMajor.json.ok === true) fail('high-major pack was accepted');
    if (!/unsupported pack major version 2|major/i.test(majorErr)) fail(`high-major rejection did not report unsupported major: ${majorErr}`);
    report.gates.highMajorRejected = { ok: true, error: (rMajor.json && (rMajor.json.error || rMajor.json.err)) || majorErr.trim().slice(0, 200) };

    // 3) Unknown capability ID is skipped (not fatal) with a warning and no cap command.
    const unknownBuf = Buffer.from(packBuf);
    const SEC_STRINGS = catpack.SECTION.STRINGS;
    const count = unknownBuf.readUInt32LE(16), toc = unknownBuf.readUInt32LE(20);
    const knownId = Buffer.from('cc.raster.fur-shade.v1');
    const unknownId = Buffer.from('cc.raster.unknown-x.v1');
    if (knownId.length !== unknownId.length) fail('test capability IDs must have equal length');
    let stringsEntry = null;
    for (let i = 0; i < count; i++) {
        const e = toc + i * 32;
        if (unknownBuf.readUInt32LE(e) === SEC_STRINGS) {
            stringsEntry = { entry: e, off: unknownBuf.readUInt32LE(e + 8), len: unknownBuf.readUInt32LE(e + 12) };
            break;
        }
    }
    if (!stringsEntry) fail('STRINGS section not found');
    const sec = unknownBuf.subarray(stringsEntry.off, stringsEntry.off + stringsEntry.len);
    const pos = sec.indexOf(knownId);
    if (pos < 0) fail('known capability id not found in STRINGS section');
    let replaced = 0, scan = 0;
    while ((scan = sec.indexOf(knownId, scan)) >= 0) { unknownId.copy(unknownBuf, stringsEntry.off + scan); scan += knownId.length; replaced++; }
    const crc = catpack.crc32(unknownBuf.subarray(stringsEntry.off, stringsEntry.off + stringsEntry.len));
    unknownBuf.writeUInt32LE(crc >>> 0, stringsEntry.entry + 24);
    refreshDigest(unknownBuf);
    const unknownPack = path.join(tmp, 'unknown-cap.ccpack');
    fs.writeFileSync(unknownPack, unknownBuf);
    const skinForCap = manifest.skins.find(s => s.capabilities.includes('cc.raster.fur-shade.v1'))?.key || 'retriever';
    const rUnknown = evalPack(unknownPack, { skinKey: skinForCap, clipId: 'clip.idle', yawIndex: 4, direction: 16, frame: 0 });
    if (rUnknown.status !== 0 || !rUnknown.json || rUnknown.json.ok !== true) fail(`unknown-capability pack failed: ${rUnknown.stdout} ${rUnknown.stderr}`);
    const unk = rUnknown.json;
    const skipped = unk.skippedCapabilities || unk.result?.skippedCapabilities || [];
    const warnings = unk.warnings || unk.result?.warnings || [];
    const cmds = unk.result?.drawCommands || [];
    if (!skipped.includes(unknownId.toString())) fail(`unknown capability not reported skipped: ${JSON.stringify(skipped)}`);
    if (!warnings.some(w => w.code === 'capability_skipped' && w.capability === unknownId.toString()))
        fail('missing capability_skipped warning for unknown capability');
    if (cmds.some(c => c.op === 'capability' && c.capability === unknownId.toString()))
        fail('unknown capability command was emitted instead of skipped');
    report.gates.unknownCapabilitySkipped = { ok: true, skin: skinForCap, skippedCapabilities: skipped, replacedStrings: replaced };

    // 4) Paired engine+asset rollback: current engine still opens frozen older packs.
    const legacy = [];
    for (const old of ['batch1.ccpack', 'batch2.ccpack', 'batch3.ccpack', 'batch4.ccpack']) {
        const p = path.join(ROOT, 'spec', 'generated', old);
        if (!fs.existsSync(p)) continue;
        const inf = packinfo(p);
        if (inf.status !== 0 || !inf.json || inf.json.ok !== true) fail(`rollback pack ${old} failed to load: ${inf.stderr || inf.stdout}`);
        legacy.push({ pack: `spec/generated/${old}`, sha256: sha(fs.readFileSync(p)), formatVersion: inf.json.result?.formatVersion || inf.json.formatVersion });
    }
    const rNew = evalPack(PACK, { skinKey: 'black', clipId: 'clip.idle', yawIndex: 4, direction: 16, frame: 0 });
    const rOld = evalPack(path.join(ROOT, 'spec', 'generated', 'batch1.ccpack'), { skinKey: 'black', clipId: 'clip.idle', yawIndex: 4, direction: 16, frame: 0 });
    if (rNew.status !== 0 || !rNew.json || rNew.json.ok !== true) fail('new pack failed eval');
    if (rOld.status !== 0 || !rOld.json || rOld.json.ok !== true) fail('old batch1 pack failed paired rollback eval');
    report.gates.pairedRollback = {
        ok: true,
        rollbackPolicy: 'Engine and asset pack are always released as a pair: rollback replaces exe+embedded pack together and verifies build-manifest.json asset.sha256 == animals.manifest.json pack.sha256. Current engine accepts frozen batch1..4 packs for fixture/rollback checks.',
        legacyPacksReadable: legacy,
        newPackEval: true,
        oldPackEval: true,
    };
    report.ok = true;
    fs.writeFileSync(OUT, JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify({ ok: true, gates: Object.fromEntries(Object.entries(report.gates).map(([k, v]) => [k, v.ok])) }, null, 2));
    fs.rmSync(tmp, { recursive: true, force: true });
} catch (e) {
    report.ok = false;
    report.error = e.message;
    fs.writeFileSync(OUT, JSON.stringify(report, null, 2) + '\n');
    console.error(e.message);
    process.exit(1);
}
