#!/usr/bin/env node
'use strict';

// Validates the #27 conformance fixture library without an engine:
//   node spec/tools/validate-conformance-fixtures.cjs [--suite <path>] [--full]
// Default verifies structure/counts and samples golden decompression; --full
// decompresses and SHA-256 checks every golden image.

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const suitePath = path.resolve(arg('--suite', path.join(ROOT, 'spec', 'fixtures', 'conformance', 'all-skins.suite.json')));
const suiteDir = path.dirname(suitePath);
const full = args.includes('--full');
const errors = [];
const fail = (code, msg) => errors.push({ code, msg });
const sha = b => crypto.createHash('sha256').update(b).digest('hex');

function main() {
    const suite = JSON.parse(fs.readFileSync(suitePath, 'utf8'));
    const mfPath = path.join(suiteDir, 'fixture-manifest.json');
    const mf = JSON.parse(fs.readFileSync(mfPath, 'utf8'));
    if (suite.schemaVersion !== 1) fail('suite_version', 'suite schemaVersion must be 1');
    const packPath = path.resolve(suiteDir, suite.packPath || '');
    if (!fs.existsSync(packPath)) fail('pack_missing', `pack not found: ${packPath}`);
    else if (sha(fs.readFileSync(packPath)) !== mf.sourcePack.sha256) fail('pack_drift', 'all-skins pack sha256 differs from fixture manifest (regenerate fixtures)');

    const vectors = suite.l1?.vectors || [];
    const goldens = suite.l2?.goldens || [];
    const l1Ids = new Set();
    for (const v of vectors) {
        if (!v.id || l1Ids.has(v.id)) fail('l1_id', `duplicate/missing L1 vector id ${v.id}`);
        l1Ids.add(v.id);
        if (!v.request || !v.request.skinKey || !v.request.clipId || !Number.isInteger(v.request.yawIndex) || !Number.isInteger(v.request.direction) || !Number.isInteger(v.request.frame)) {
            fail('l1_request', `${v.id}: invalid request`);
        }
        if (!v.expected || !Array.isArray(v.expected.pose) || v.expected.pose.length !== 70) fail('l1_expected', `${v.id}: expected.pose missing/!=70`);
        if (!v.expected || !v.expected.skeleton || !v.expected.geometry || !Array.isArray(v.expected.drawCommands)) fail('l1_shape', `${v.id}: expected must contain skeleton/geometry/drawCommands`);
        if (Array.isArray(v.requires)) {
            for (const cap of v.requires) {
                if (!v.expectedWhenMissing) fail('l1_degrade', `${v.id}: requires ${cap} but has no expectedWhenMissing`);
            }
        }
    }
    const cov = mf.l1?.coverage || {};
    const counts = mf.l1?.counts || {};
    if (Object.keys(cov.contracts || {}).length !== 68) fail('coverage_contracts', `expected 68 contracts, got ${Object.keys(cov.contracts || {}).length}`);
    const contractCovered = new Set(vectors.filter(v => v.coverage?.kind === 'contract').map(v => v.coverage.contract));
    if (contractCovered.size !== 68) fail('coverage_contracts_vectors', `expected 68 contract vectors, got ${contractCovered.size}`);
    if (Object.keys(cov.hookFamilies || {}).length !== 11) fail('coverage_hooks', `expected 11 hook families, got ${Object.keys(cov.hookFamilies || {}).length}`);
    if (Object.keys(cov.capabilities || {}).length !== 7) fail('coverage_caps', `expected 7 capabilities, got ${Object.keys(cov.capabilities || {}).length}`);
    if (Object.keys(cov.eventSlots || {}).length !== 4) fail('coverage_events', `expected 4 event slot cases, got ${Object.keys(cov.eventSlots || {}).length}`);
    if (!cov.capabilities || Object.values(cov.capabilities).some(c => !c.degradeVector)) fail('coverage_caps_degrade', 'each capability needs a missing-capability degrade vector');
    if (counts.vectors !== vectors.length) fail('count_drift', `manifest L1 vector count ${counts.vectors} != suite ${vectors.length}`);
    const eventPack = path.join(suiteDir, mf.l1.eventPropsPack.file);
    if (!fs.existsSync(eventPack) || sha(fs.readFileSync(eventPack)) !== mf.l1.eventPropsPack.sha256) fail('event_pack', 'event-props.ccpack missing or hash mismatch');

    const ids = new Set();
    let classic = 0, rest = 0, push = 0, capEntries = 0, totalCompressed = 0;
    const sampleIdx = new Set([0, Math.floor(goldens.length / 2), Math.max(0, goldens.length - 1)]);
    for (let i = 0; i < goldens.length; i++) {
        const g = goldens[i];
        if (!g.id || ids.has(g.id)) fail('l2_id', `duplicate/missing golden id ${g.id}`);
        ids.add(g.id);
        if (g.width !== 600 || g.height !== 600) fail('l2_dims', `${g.id}: must be 600x600`);
        if (!/^[0-9a-f]{64}$/.test(g.imageSha256 || '')) fail('l2_sha', `${g.id}: missing imageSha256`);
        if (g.imageBytes !== 600 * 600 * 4) fail('l2_bytes', `${g.id}: imageBytes must be ${600 * 600 * 4}`);
        const p = path.resolve(suiteDir, g.image);
        if (!p.startsWith(suiteDir + path.sep)) fail('l2_path', `${g.id}: image path escapes fixture dir`);
        if (!fs.existsSync(p)) { fail('l2_missing', `${g.id}: missing image ${g.image}`); continue; }
        totalCompressed += fs.statSync(p).size;
        if (g.category === 'classic') classic++;
        else if (g.category === 'rest') rest++;
        else if (g.category === 'push') push++;
        else if (g.category === 'capability') capEntries++;
        if (full || sampleIdx.has(i)) {
            try {
                const raw = zlib.gunzipSync(fs.readFileSync(p));
                if (raw.length !== g.imageBytes) fail('l2_decoded_len', `${g.id}: decoded length ${raw.length}`);
                if (sha(raw) !== g.imageSha256) fail('l2_sha_mismatch', `${g.id}: decoded sha mismatch`);
            } catch (e) { fail('l2_decode', `${g.id}: ${e.message}`); }
        }
    }
    if (classic !== 1620) fail('l2_classic', `expected 1620 classic samples (15 skins x 108), got ${classic}`);
    if (rest < 6) fail('l2_rest', `expected >=6 rest cycle samples, got ${rest}`);
    if (push < 5) fail('l2_push', `expected >=5 push gait samples, got ${push}`);
    if (capEntries !== 7) fail('l2_cap', `expected 7 capability representative entries, got ${capEntries}`);
    if (mf.l2?.counts?.goldens !== goldens.length) fail('l2_count_drift', `manifest golden count ${mf.l2?.counts?.goldens} != suite ${goldens.length}`);
    const summary = {
        ok: errors.length === 0, errors,
        l1: { vectors: vectors.length, contracts: contractCovered.size, hookFamilies: Object.keys(cov.hookFamilies || {}).length, capabilities: Object.keys(cov.capabilities || {}).length, eventSlots: Object.keys(cov.eventSlots || {}).length },
        l2: { goldens: goldens.length, classic, rest, push, capabilityEntries: capEntries, compressedBytes: totalCompressed, verifiedFull: full },
        fixtureBytes: fs.readdirSync(suiteDir).reduce((n, f) => n + (fs.statSync(path.join(suiteDir, f)).isFile() ? fs.statSync(path.join(suiteDir, f)).size : 0), 0) + (fs.existsSync(path.join(suiteDir, 'images')) ? fs.readdirSync(path.join(suiteDir, 'images')).reduce((n, f) => n + fs.statSync(path.join(suiteDir, 'images', f)).size, 0) : 0),
    };
    console.log(JSON.stringify(summary, null, 2));
    return errors.length ? 1 : 0;
}
if (require.main === module) process.exitCode = main();
module.exports = { main };
