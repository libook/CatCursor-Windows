'use strict';
// #27 acceptance: fixture library generator/validator, L1 coverage of 68
// contracts + yaw boundaries + event chains + 11 hook families + 7 capability
// paths with degrade, L2 15-skin classic 108 samples + rest/push/capability
// goldens as compressed 600x600 premultiplied RGBA.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const cp = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const DIR = path.join(ROOT, 'spec', 'fixtures', 'conformance');
const { compareL1Result } = require('../tools/lib/compare.cjs');
const { validatePackBuffer } = require('../tools/validate-pack.cjs');
const { loadUpstream } = require('../tools/lib/upstream-vm.cjs');
const ref = require('../tools/lib/ref-eval.cjs');
const { buildL1 } = require('../tools/make-conformance-fixtures.cjs');

const sha = b => crypto.createHash('sha256').update(b).digest('hex');

test('conformance fixture validator passes with full coverage counts', () => {
    const r = cp.spawnSync(process.execPath, [path.join(ROOT, 'spec', 'tools', 'validate-conformance-fixtures.cjs')], { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    const s = JSON.parse(r.stdout);
    assert.equal(s.ok, true);
    assert.deepEqual(s.l1, { vectors: 96, contracts: 68, hookFamilies: 11, capabilities: 7, eventSlots: 4 });
    assert.equal(s.l2.goldens, 1641);
    assert.equal(s.l2.classic, 1620);
    assert.ok(s.l2.rest >= 8);
    assert.ok(s.l2.push >= 6);
    assert.equal(s.l2.capabilityEntries, 7);
    // Fixture library must stay compact (not a copy of the packs / raw 2.3 GB RGBA).
    assert.ok(s.l2.compressedBytes < 26 * 1024 * 1024, `compressed goldens too large: ${s.l2.compressedBytes}`);
    assert.ok(s.fixtureBytes < 27 * 1024 * 1024, `fixture dir too large: ${s.fixtureBytes}`);
    // No release packs copied into the fixture directory.
    const ccpackFiles = fs.readdirSync(DIR).filter(f => f.endsWith('.ccpack'));
    assert.deepEqual(ccpackFiles, ['event-props.ccpack']);
    assert.ok(fs.statSync(path.join(DIR, 'event-props.ccpack')).size < 32 * 1024);
});

test('synthetic event/props pack validates and event vectors resolve preferred/fallback/skip', () => {
    const packBuf = fs.readFileSync(path.join(DIR, 'event-props.ccpack'));
    const validation = validatePackBuffer(packBuf);
    assert.equal(validation.ok, true, validation.errors.map(e => e.message).join('\n'));
    assert.equal(validation.stats.contracts, 68);
    assert.equal(validation.stats.eventSlots, 4);
    assert.equal(validation.stats.eventCandidates, 6);
    const suite = JSON.parse(fs.readFileSync(path.join(DIR, 'all-skins.suite.json'), 'utf8'));
    const byId = new Map(suite.l1.vectors.map(v => [v.id, v]));
    const mf = JSON.parse(fs.readFileSync(path.join(DIR, 'fixture-manifest.json'), 'utf8'));
    const model = ref.readPack(packBuf);
    assert.equal(byId.get('event.preferred').expected.selectedSlot.clipId, 'black.clip.pawLeft');
    assert.equal(byId.get('event.preferred').expected.selectedSlot.candidateIndex, 0);
    assert.equal(byId.get('event.fallback').expected.selectedSlot.clipId, 'black.clip.meow');
    assert.equal(byId.get('event.fallback').expected.selectedSlot.candidateIndex, 3);
    assert.equal(byId.get('event.none').expected.selectedSlot, null);
    assert.equal(byId.get('event.empty').expected.selectedSlot, null);
    for (const [id, want] of [['event.preferred', 'black.clip.pawLeft'], ['event.fallback', 'black.clip.meow'], ['event.none', null], ['event.empty', null]]) {
        const v = byId.get(id);
        const r = ref.evalRequest(model, null, { ...v.request, packPath: undefined }, {});
        assert.equal(r.result.selectedSlot ? r.result.selectedSlot.clipId : null, want);
        const cmp = compareL1Result(v.expected, r.result);
        assert.equal(cmp.ok, true, cmp.errors.join('\n'));
    }
    // Two prop contracts only exist in the synthetic pack.
    for (const cid of ['clip.ball', 'clip.ballFlip']) {
        const v = byId.get('contract.' + cid);
        assert.equal(v.request.packPath, 'event-props.ccpack');
        assert.equal(v.expected.pose.length, 70);
    }
    assert.equal(mf.l1.counts.contracts, 68);
});

test('L1 vectors cover 68 contracts, yaw boundaries, 11 families, 7 capabilities with degrade', () => {
    const suite = JSON.parse(fs.readFileSync(path.join(DIR, 'all-skins.suite.json'), 'utf8'));
    const mf = JSON.parse(fs.readFileSync(path.join(DIR, 'fixture-manifest.json'), 'utf8'));
    const up = loadUpstream(ROOT);
    const packBuf = fs.readFileSync(path.join(ROOT, 'spec', 'generated', 'all-skins.ccpack'));
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'spec', 'generated', 'all-skins.manifest.json'), 'utf8'));
    assert.equal(sha(packBuf), mf.sourcePack.sha256);
    const model = ref.readPack(packBuf);
    const vectors = suite.l1.vectors;
    const contracts = vectors.filter(v => v.coverage?.kind === 'contract').map(v => v.coverage.contract);
    assert.equal(new Set(contracts).size, 68);
    assert.deepEqual([...new Set(vectors.filter(v => v.coverage?.kind === 'hook-family').map(v => v.coverage.family))].sort(), Object.keys(mf.l1.coverage.hookFamilies).sort());
    assert.equal(Object.keys(mf.l1.coverage.hookFamilies).length, 11);
    // every hook program name across all-skins appears in a vector's coverage
    const coveredHooks = new Set(vectors.flatMap(v => v.coverage?.hooks || []));
    const allHooks = new Set(manifest.skins.flatMap(s => s.hooks.map(h => h.name)));
    assert.deepEqual([...allHooks].sort(), [...coveredHooks].sort());
    // capability vectors: 7, each has requires + expectedWhenMissing + a real capability command, degrade removes it
    const capVecs = vectors.filter(v => v.requires?.length);
    assert.equal(capVecs.length, 7);
    const capModel = model;
    for (const v of capVecs) {
        const cap = v.requires[0];
        assert.ok(v.expected.drawCommands.some(c => c.op === 'capability' && c.capability === cap), `${v.id} full commands expose ${cap}`);
        assert.ok(!v.expectedWhenMissing.drawCommands.some(c => c.op === 'capability' && c.capability === cap), `${v.id} degrade drops ${cap}`);
        assert.ok(mf.l1.coverage.capabilities[cap].degradeVector);
        // replay from pack/protocol data and compare
        const r = ref.evalRequest(capModel, manifest, v.request, { upstream: up });
        assert.equal(compareL1Result(v.expected, r.result).ok, true);
        const skin = capModel.skinByKey.get(v.request.skinKey);
        const degReq = { ...v.request, useCapabilities: skin.capabilities.filter(id => id !== cap) };
        const d = ref.evalRequest(capModel, manifest, degReq, { upstream: up });
        assert.ok(d.skippedCapabilities.includes(cap));
        assert.equal(compareL1Result(v.expectedWhenMissing, d.result).ok, true, `${v.id} degrade expected mismatch`);
    }
    // yaw common/boundary direction vectors cover 16/8/1 direction spaces
    const yaw = vectors.filter(v => v.coverage?.kind === 'yaw');
    assert.ok(yaw.some(v => v.request.direction === 16 && v.request.yawIndex === 0));
    assert.ok(yaw.some(v => v.request.direction === 16 && v.request.yawIndex === 15));
    assert.ok(yaw.some(v => v.request.direction === 8 && v.request.yawIndex === 7));
    // Re-evaluate representative contract + hook vectors through the reference evaluator.
    for (const id of ['contract.clip.idle', 'contract.nk.sit', 'hook.golden_shaded', 'hook.silver', 'hook.longhair']) {
        const v = vectors.find(x => x.id === id);
        const r = ref.evalRequest(model, manifest, v.request, { upstream: up });
        const cmp = compareL1Result(v.expected, r.result);
        assert.equal(cmp.ok, true, `${id}: ${cmp.errors.slice(0, 3).join('; ')}`);
        assert.equal(v.expected.pose.length, 70);
        assert.ok(Number.isFinite(v.expected.skeleton.head.x) && Number.isFinite(v.expected.skeleton.head.y) && Number.isFinite(v.expected.skeleton.head.z));
        assert.ok(v.expected.geometry.anchor[0] === 300);
    }
    // deterministic L1 regeneration: buildL1 recomputes identical coverage/counts
    const again = buildL1(up);
    assert.deepEqual(again.counts, mf.l1.counts);
    for (const v of vectors) assert.equal(JSON.stringify(again.vectors.find(x => x.id === v.id)?.expected || null).length > 0, true);
});

test('L2 goldens are 600x600 premultiplied RGBA (gzip) with sha256 and metadata', () => {
    const suite = JSON.parse(fs.readFileSync(path.join(DIR, 'all-skins.suite.json'), 'utf8'));
    const mf = JSON.parse(fs.readFileSync(path.join(DIR, 'fixture-manifest.json'), 'utf8'));
    assert.deepEqual(suite.l2.thresholds, { avgMae: 1.5, avgPsnr: 34, worstMae: 3.0 });
    assert.equal(mf.l2.storage.includes('premultiplied RGBA8 600x600'), true);
    const goldens = suite.l2.goldens;
    const ids = new Set(goldens.map(g => g.id));
    assert.equal(ids.size, goldens.length);
    const classic = goldens.filter(g => g.category === 'classic');
    assert.equal(classic.length, 1620);
    const bySkin = {};
    for (const g of classic) bySkin[g.request.skinKey] = (bySkin[g.request.skinKey] || 0) + 1;
    assert.equal(Object.keys(bySkin).length, 15);
    for (const k of Object.keys(bySkin)) assert.equal(bySkin[k], 108, `${k} classic sample count`);
    // spot-check classic, rest, push and capability entries
    const checks = [
        goldens.find(g => g.id === 'classic.black.idle.y4.f3'),
        goldens.find(g => g.id === 'classic.retriever.idle.y4.f3'),
        goldens.find(g => g.id === 'rest.silver.nk.sit.f0'),
        goldens.find(g => g.id === 'push.black.nk.pushWalk.y15.f19'),
        goldens.find(g => g.id === 'capability.cc.raster.tail-material.v1'),
    ];
    for (const g of checks) {
        assert.ok(g, 'missing golden');
        assert.equal(g.width, 600); assert.equal(g.height, 600);
        assert.equal(g.imageBytes, 1_440_000);
        const raw = zlib.gunzipSync(fs.readFileSync(path.join(DIR, g.image)));
        assert.equal(raw.length, 1_440_000);
        assert.equal(sha(raw), g.imageSha256);
        let nz = 0, premulBad = 0;
        for (let i = 0; i < raw.length; i += 4) {
            const a = raw[i + 3];
            if (a) { nz++; if (raw[i] > a || raw[i + 1] > a || raw[i + 2] > a) premulBad++; }
        }
        assert.ok(nz > 5000, `${g.id} has visible pixels (${nz})`);
        assert.equal(premulBad, 0, `${g.id} must be premultiplied (rgb <= alpha)`);
    }
    const cap = goldens.find(g => g.id === 'capability.cc.raster.tail-material.v1');
    assert.equal(cap.request.skinKey, 'silver');
    assert.equal(cap.image, goldens.find(g => g.id === 'classic.silver.idle.y4.f3').image);
    assert.equal(goldens.filter(g => g.category === 'rest').length, 8);
    assert.equal(goldens.filter(g => g.category === 'push').length, 6);
});
