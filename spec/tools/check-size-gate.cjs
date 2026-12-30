#!/usr/bin/env node
'use strict';
// Size gate shared by PR/release workflows and local verification.
// Hard limits: pack raw <= 2.8 MB, pack DEFLATE <= 0.7 MB, release exe/zip
// <= 3.8 MB (3.5 MB is a warning target until legacy code is fully gone).
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const RAW_BUDGET = 2800000, DEFLATE_BUDGET = 700000, HARD_RELEASE = 3800000, TARGET_RELEASE = 3500000;
const failures = [];
const warnings = [];
const report = { checks: {}, failures, warnings };

function checkPack(rel, rawLimit, deflateLimit, label) {
    const p = path.join(ROOT, rel);
    if (!fs.existsSync(p)) { failures.push(`${label}: missing ${rel}`); return; }
    const b = fs.readFileSync(p);
    const def = zlib.deflateRawSync(b, { level: 9 }).length;
    const embPath = path.join(ROOT, 'spec', 'generated', 'embedded', `${label}.ccpack.deflate`);
    let emb = null;
    if (fs.existsSync(embPath)) {
        const e = fs.readFileSync(embPath);
        emb = { bytes: e.length, sha256: sha256(e) };
        if (e.length <= 4) failures.push(`${label}: embedded wrapper empty`);
        else {
            const rawSize = e.readUInt32LE(0);
            if (rawSize !== b.length) failures.push(`${label}: embedded wrapper rawSize ${rawSize} != pack ${b.length}`);
            const inflated = zlib.inflateRawSync(e.subarray(4));
            if (inflated.length !== b.length || sha256(inflated) !== sha256(b))
                failures.push(`${label}: embedded wrapper does not round-trip pack bytes`);
        }
    }
    const okRaw = b.length <= rawLimit;
    const okDef = def <= deflateLimit;
    if (!okRaw) failures.push(`${label}: raw ${b.length} > ${rawLimit}`);
    if (!okDef) failures.push(`${label}: deflate ${def} > ${deflateLimit}`);
    report.checks[label] = { path: rel, rawBytes: b.length, deflateBytes: def, rawLimit, deflateLimit, rawOk: okRaw, deflateOk: okDef, sha256: sha256(b), embedded: emb };
}

checkPack('spec/generated/animals.ccpack', RAW_BUDGET, DEFLATE_BUDGET, 'animals');
checkPack('spec/generated/batch4.ccpack', RAW_BUDGET, DEFLATE_BUDGET, 'batch4');

const manifestPath = path.join(ROOT, 'spec', 'generated', 'animals.manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
if (manifest.pack.sha256 !== report.checks.animals.sha256)
    failures.push('animals manifest sha256 does not match animals.ccpack');

const exe = opt('--exe') || path.join(ROOT, 'dist', 'native', 'CatCursor.exe');
const zip = opt('--zip') || path.join(ROOT, 'dist', 'CatCursor-Windows-x64.zip');
const checkArtifact = (key, p, isExe) => {
    if (!fs.existsSync(p)) return;
    const b = fs.readFileSync(p);
    const deflate = isExe ? zlib.deflateRawSync(b, { level: 9 }).length : null;
    report.checks[key] = { path: p.replace(ROOT + path.sep, '').replace(/\\/g, '/'), bytes: b.length, deflateBytes: deflate, sha256: sha256(b), hardCap: HARD_RELEASE, target: TARGET_RELEASE };
    const effective = isExe ? deflate : b.length;
    if (effective > HARD_RELEASE) failures.push(`${key}: ${effective} > ${HARD_RELEASE} hard cap`);
    else if (effective > TARGET_RELEASE) warnings.push(`${key}: ${effective} > ${TARGET_RELEASE} target (hard cap ${HARD_RELEASE} satisfied)`);
};
checkArtifact('exe', exe, true);
checkArtifact('zip', zip, false);

const outPath = opt('--out');
if (outPath) fs.writeFileSync(outPath, JSON.stringify({ ok: failures.length === 0, ...report }, null, 2) + '\n');
console.log(JSON.stringify({ ok: failures.length === 0, checks: report.checks, failures, warnings }, null, 2));
if (failures.length) process.exit(1);
