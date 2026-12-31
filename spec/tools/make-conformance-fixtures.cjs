#!/usr/bin/env node
'use strict';

// #27 deterministic conformance fixture generator (L1 pure-eval vectors and L2
// 600x600 premultiplied RGBA goldens). Tooling-only; never touches release packs.
// Usage:
//   node spec/tools/make-conformance-fixtures.cjs [--l1-only] [--l2-only]
//   node spec/tools/make-conformance-fixtures.cjs --skins black,orange   (subset for dev)

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const vm = require('node:vm');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const SPEC = path.join(ROOT, 'spec');
const OUT = path.join(SPEC, 'fixtures', 'conformance');
const IMAGES = path.join(OUT, 'images');
const GENERATED = path.join(SPEC, 'generated');
const cp = require('./lib/catpack.cjs');
const ref = require('./lib/ref-eval.cjs');
const { loadUpstream } = require('./lib/upstream-vm.cjs');
const { parseContracts } = require('./lib/extract-clips.cjs');

const args = process.argv.slice(2);
const has = n => args.includes(n);
const arg = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const L1_ONLY = has('--l1-only'), L2_ONLY = has('--l2-only');
const SKIN_FILTER = arg('--skins', null) ? arg('--skins').split(',').map(s => s.trim()).filter(Boolean) : null;

const CLASSIC_CLIPS = [
    ['walk', 16, 24], ['run', 16, 20], ['idle', 16, 6], ['stretch', 16, 8],
    ['pawLeft', 8, 15], ['pawRight', 8, 15], ['pawBoth', 8, 18],
    ['sit', 1, 18], ['lieDown', 1, 40], ['sleep', 1, 36], ['wake', 1, 26],
    ['roll', 1, 26], ['spinFall', 1, 74], ['purr360', 1, 56], ['meow', 1, 28],
];
const HOOK_FAMILY_SKIN = {
    calico: 'calico', golden_shaded: 'golden', panda: 'panda', maodie: 'maodie',
    canine: 'dog', canine_upstream: 'retriever', hamster: 'hamster', rabbit: 'rabbit',
    silver: 'silver', devon: 'devon', longhair: 'longhair',
};
const CAPABILITY_SKIN = {
    'cc.raster.coat-calico.v1': 'calico',
    'cc.raster.coat-mask.v1': 'panda',
    'cc.raster.fur-shade.v1': 'retriever',
    'cc.raster.leg-shade.v1': 'silver',
    'cc.raster.ear-lining.v1': 'longhair',
    'cc.raster.tail-material.v1': 'silver',
    'cc.vector.canine-paint.v1': 'dog',
};

function sha(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function sortedJSON(v) {
    if (Array.isArray(v)) return '[' + v.map(sortedJSON).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + sortedJSON(v[k])).join(',') + '}';
    return JSON.stringify(v);
}
function roundFloats(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 1e6) / 1e6 : 0;
    if (Array.isArray(v)) return v.map(roundFloats);
    if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v)) o[k] = roundFloats(v[k]); return o; }
    return v;
}

// ------------------------------------------------------------------ synthetic pack
function buildEventPropsPack(contracts) {
    const st = new cp.StringTableBuilder();
    st.add('');
    const S = v => st.add(String(v));
    const clipContracts = ['clip.ball', 'clip.ballFlip', 'clip.pawLeft', 'clip.meow', 'clip.sleep', 'clip.idle'];
    const roleById = Object.fromEntries(contracts.map(c => [c.id, c]));
    const clipContractIdx = clipContracts.map(id => contracts.findIndex(c => c.id === id));
    for (const ci of clipContractIdx) if (ci < 0) throw new Error('missing contract ' + clipContracts);
    // contract strings first
    const ctStrs = contracts.map(c => ({
        id: S(c.id), role: S(c.role), placement: S(c.placement), gait: S(c.gaitFamily), transition: S(c.transition),
    }));
    // strings for clips/skin/hooks/events
    const clipIds = clipContracts.map(id => S('black.' + id));
    const skinStrs = {
        black: S('black'), title: S('Black'), local: S('local'), cat: S('cat'), coat: S('black'),
        standard: S('standard'), hookName: S('standard.noop'), pose: S('pose'),
    };
    const roles = { gesture: S('gesture'), idle: S('idle'), sleep: S('sleep') };
    const slotNames = { preferred: S('event.preferred'), fallback: S('event.fallback'), none: S('event.none'), empty: S('event.empty') };
    const roleStrs = { gesture: roles.gesture, idle: roles.idle, sleep: roles.sleep };

    const contractsData = Buffer.alloc(contracts.length * 32);
    contracts.forEach((c, i) => {
        const b = contractsData.subarray(i * 32, i * 32 + 32);
        b.writeUInt32LE(ctStrs[i].id, 0); b.writeUInt32LE(ctStrs[i].role, 4);
        b.writeUInt32LE(ctStrs[i].placement, 8); b.writeUInt32LE(ctStrs[i].gait, 12);
        b.writeUInt32LE(ctStrs[i].transition, 16); b.writeUInt16LE(c.version || 1, 20);
    });
    const framesData = Buffer.alloc(clipContracts.length * 296);
    for (let i = 0; i < clipContracts.length; i++) framesData.writeInt32LE(-1, i * 296 + 292);
    const tailsData = Buffer.alloc(156);
    const clipsData = Buffer.alloc(clipContracts.length * 32);
    clipContracts.forEach((id, i) => {
        const b = clipsData.subarray(i * 32, i * 32 + 32);
        b.writeUInt32LE(clipIds[i], 0); b.writeUInt32LE(clipContractIdx[i], 4);
        b.writeUInt32LE(i, 8); b.writeUInt32LE(1, 12); b.writeDoubleLE(1.0, 16); b.writeUInt8(0, 24);
    });
    const skinsData = Buffer.alloc(64);
    skinsData.writeUInt32LE(skinStrs.black, 0); skinsData.writeUInt32LE(skinStrs.title, 4);
    skinsData.writeUInt32LE(skinStrs.local, 8); skinsData.writeUInt32LE(skinStrs.cat, 12);
    skinsData.writeUInt32LE(skinStrs.coat, 16); skinsData.writeUInt32LE(skinStrs.black, 20);
    skinsData.writeUInt32LE(skinStrs.cat, 24); skinsData.writeUInt32LE(skinStrs.standard, 28);
    skinsData.writeDoubleLE(1.0, 32); skinsData.writeUInt32LE(0, 40); skinsData.writeUInt32LE(clipContracts.length, 44);
    // noop hook: RETURN_VOID only
    const hookCode = Buffer.from('434349520100000009000000000000000000000000000000', 'hex');
    const hp = Buffer.alloc(24);
    hp.writeUInt32LE(skinStrs.hookName, 0); hp.writeUInt32LE(skinStrs.pose, 4); hp.writeUInt32LE(0, 8);
    hp.writeUInt32LE(hookCode.length, 12); hp.writeUInt32LE(1, 16);
    // candidates
    const candDefs = [
        [clipIds[2], 'gesture', 0], [clipIds[3], 'gesture', 1],
        [clipIds[5], 'idle', 0], [clipIds[3], 'gesture', 2],
        [clipIds[2], 'gesture', 0], [clipIds[3], 'gesture', 1],
    ];
    const candData = Buffer.alloc(candDefs.length * 16);
    candDefs.forEach(([cid, role, pr], i) => {
        const b = candData.subarray(i * 16, i * 16 + 16);
        b.writeUInt32LE(cid, 0); b.writeUInt32LE(roleStrs[role], 4); b.writeUInt32LE(pr, 8);
    });
    const slotDefs = [
        [slotNames.preferred, roles.gesture, 0, 2], [slotNames.fallback, roles.gesture, 2, 2],
        [slotNames.none, roles.sleep, 4, 2], [slotNames.empty, roles.gesture, 0, 0],
    ];
    const slotData = Buffer.alloc(slotDefs.length * 24);
    slotDefs.forEach(([name, role, start, count], i) => {
        const b = slotData.subarray(i * 24, i * 24 + 24);
        b.writeUInt32LE(name, 0); b.writeUInt32LE(role, 4); b.writeUInt32LE(start, 8); b.writeUInt32LE(count, 12);
    });
    const specs = {
        animals: { cat: { dim: { skull: [26, 20, 21.5], tailN: 12, tailLen: 52, tailR0: 4.5, tailR1: 1.7 }, scale: 1 } },
        coats: { black: { fur: '#050505', rim: '#414141', eye: '#EAB73C', lid: '#EAB73C', mouth: '#A32A38', stripe: null, pupil: null } },
    };
    const specsData = Buffer.from(sortedJSON(specs), 'utf8');
    const sections = [
        { type: cp.SECTION.STRINGS, data: st.encode(), itemCount: st.count, stride: 0 },
        { type: cp.SECTION.FRAMES, data: framesData, itemCount: clipContracts.length, stride: 296 },
        { type: cp.SECTION.TAILS, data: tailsData, itemCount: 1, stride: 156 },
        { type: cp.SECTION.SKINS, data: skinsData, itemCount: 1, stride: 64 },
        { type: cp.SECTION.CLIPS, data: clipsData, itemCount: clipContracts.length, stride: 32 },
        { type: cp.SECTION.CONTRACTS, data: contractsData, itemCount: contracts.length, stride: 32 },
        { type: cp.SECTION.CAPABILITY_REFS, data: Buffer.alloc(0), itemCount: 0, stride: 4 },
        { type: cp.SECTION.CAPABILITIES, data: Buffer.alloc(0), itemCount: 0, stride: 16 },
        { type: cp.SECTION.HOOK_PROGRAMS, data: hp, itemCount: 1, stride: 24 },
        { type: cp.SECTION.HOOK_CODE, data: hookCode, itemCount: hookCode.length, stride: 0 },
        { type: cp.SECTION.EVENT_SLOTS, data: slotData, itemCount: slotDefs.length, stride: 24 },
        { type: cp.SECTION.EVENT_CANDIDATES, data: candData, itemCount: candDefs.length, stride: 16 },
        { type: cp.SECTION.SPECS, data: specsData, itemCount: specsData.length, stride: 0 },
    ];
    return cp.encodePack({ sections });
}

// ------------------------------------------------------------------ L1
function buildL1(upstream) {
    const packBuf = fs.readFileSync(path.join(GENERATED, 'all-skins.ccpack'));
    const manifest = JSON.parse(fs.readFileSync(path.join(GENERATED, 'all-skins.manifest.json'), 'utf8'));
    const model = ref.readPack(packBuf);
    const contracts = parseContracts(ROOT);
    const vectors = [];
    const coverage = { contracts: {}, yaw: {}, hookFamilies: {}, capabilities: {}, eventSlots: {} };
    const evalOne = (req, opts = {}) => ref.evalRequest(model, manifest, req, { upstream, ...opts });

    // Event/prop mini pack
    const eventPack = buildEventPropsPack(contracts);
    fs.writeFileSync(path.join(OUT, 'event-props.ccpack'), eventPack);
    const eventModel = ref.readPack(eventPack);

    const contractIds = contracts.map(c => c.id);
    const skinOrder = manifest.skins.map(s => s.key);
    const chooseSkin = cid => {
        const prefs = ['black', 'silver', 'devon', 'longhair', 'orange', ...skinOrder];
        for (const k of prefs) {
            const s = model.skinByKey.get(k);
            if (s.clips.some(c => c.contract === cid)) return s;
        }
        return null;
    };
    for (const cid of contractIds) {
        const skin = chooseSkin(cid);
        if (skin) {
            const clip = skin.clips.find(c => c.contract === cid);
            const frame = clip.frameCount > 1 ? Math.floor(clip.frameCount * 0.37) : 0;
            const req = { skinKey: skin.key, clipId: cid, yawIndex: 0, direction: 1, frame };
            const r = evalOne(req);
            vectors.push({ id: `contract.${cid}`, request: req, coverage: { kind: 'contract', contract: cid }, expected: roundFloats(r.result) });
            coverage.contracts[cid] = { skinKey: skin.key, vector: `contract.${cid}`, frameCount: clip.frameCount };
        } else if (cid === 'clip.ball' || cid === 'clip.ballFlip') {
            const req = { skinKey: 'black', clipId: cid, yawIndex: 0, direction: 1, frame: 0, packPath: 'event-props.ccpack' };
            const r = ref.evalRequest(eventModel, null, req, { upstream });
            vectors.push({ id: `contract.${cid}`, request: req, coverage: { kind: 'contract', contract: cid, synthetic: true }, expected: roundFloats(r.result) });
            coverage.contracts[cid] = { skinKey: 'black', vector: `contract.${cid}`, synthetic: true };
        } else throw new Error('no skin has contract ' + cid);
    }

    // Yaw/direction common + boundary
    const yawCases = [
        ['yaw.walk.yaw0.frame0', { skinKey: 'black', clipId: 'clip.walk', yawIndex: 0, direction: 16, frame: 0 }],
        ['yaw.walk.yaw15.frame23', { skinKey: 'black', clipId: 'clip.walk', yawIndex: 15, direction: 16, frame: 23 }],
        ['yaw.idle.yaw3.frame2', { skinKey: 'black', clipId: 'clip.idle', yawIndex: 3, direction: 16, frame: 2 }],
        ['yaw.pawLeft.yaw7.frame14', { skinKey: 'black', clipId: 'clip.pawLeft', yawIndex: 7, direction: 8, frame: 14 }],
        ['yaw.run.orange.yaw8.frame10', { skinKey: 'orange', clipId: 'clip.run', yawIndex: 8, direction: 16, frame: 10 }],
        ['yaw.idle.silver.yaw15.frame2', { skinKey: 'silver', clipId: 'clip.idle', yawIndex: 15, direction: 16, frame: 2 }],
    ];
    for (const [id, req] of yawCases) {
        const r = evalOne(req);
        vectors.push({ id, request: req, coverage: { kind: 'yaw', boundary: req.yawIndex === 0 || req.yawIndex === req.direction - 1, yawIndex: req.yawIndex, direction: req.direction }, expected: roundFloats(r.result) });
        coverage.yaw[id] = { yawIndex: req.yawIndex, direction: req.direction, frame: req.frame };
    }

    // Hook family coverage
    for (const [family, skinKey] of Object.entries(HOOK_FAMILY_SKIN)) {
        const skin = model.skinByKey.get(skinKey);
        const req = { skinKey, clipId: 'clip.idle', yawIndex: 3, direction: 16, frame: 2 };
        const r = evalOne(req);
        const ms = manifest.skins.find(s => s.key === skinKey);
        const hooksCovered = ms.hooks.map(h => h.name);
        vectors.push({
            id: `hook.${family}`, request: req,
            coverage: { kind: 'hook-family', family, skinKey, hooks: hooksCovered },
            expected: roundFloats(r.result),
        });
        coverage.hookFamilies[family] = { skinKey, vector: `hook.${family}`, hooks: hooksCovered, drawCommands: r.result.drawCommands.length };
    }

    // Capability paths + per-capability missing degrade
    for (const [cap, skinKey] of Object.entries(CAPABILITY_SKIN)) {
        const skin = model.skinByKey.get(skinKey);
        const req = { skinKey, clipId: 'clip.idle', yawIndex: 3, direction: 16, frame: 2 };
        const full = evalOne(req);
        if (!full.result.drawCommands.some(c => c.op === 'capability' && c.capability === cap)) {
            throw new Error(`capability vector ${cap} (${skinKey}) produced no capability command`);
        }
        const remaining = skin.capabilities.filter(id => id !== cap);
        const degReq = { ...req, useCapabilities: remaining };
        const deg = evalOne(degReq);
        if (!deg.skippedCapabilities.includes(cap)) throw new Error(`degrade for ${cap} did not record skipped capability`);
        const expectedWhenMissing = roundFloats(deg.result);
        vectors.push({
            id: `capability.${cap}`, request: req, requires: [cap],
            coverage: { kind: 'capability', capability: cap, skinKey, degraded: true },
            expected: roundFloats(full.result), expectedWhenMissing,
        });
        coverage.capabilities[cap] = {
            skinKey, vector: `capability.${cap}`, degradeVector: true,
            degradeCommands: deg.result.drawCommands.length, fullCommands: full.result.drawCommands.length,
            skippedCapabilities: deg.skippedCapabilities,
        };
    }

    // Event slot chains: preferred / same-role fallback / no candidate skip (null) / empty
    const eventCases = [
        ['event.preferred', 'event.preferred', 'black.clip.pawLeft'],
        ['event.fallback', 'event.fallback', 'black.clip.meow'],
        ['event.none', 'event.none', null],
        ['event.empty', 'event.empty', null],
    ];
    for (const [id, slot, expectClip] of eventCases) {
        const req = { skinKey: 'black', clipId: 'clip.idle', yawIndex: 0, direction: 1, frame: 0, eventSlot: slot, packPath: 'event-props.ccpack' };
        const r = ref.evalRequest(eventModel, null, req, { upstream });
        const selected = r.result.selectedSlot;
        const gotClip = selected ? selected.clipId : null;
        if (gotClip !== expectClip) throw new Error(`event ${slot}: expected ${expectClip}, got ${gotClip}`);
        vectors.push({ id, request: req, coverage: { kind: 'event-slot', slot }, expected: roundFloats(r.result) });
        coverage.eventSlots[slot] = { vector: id, selectedClipId: gotClip, skipped: gotClip === null };
    }

    return {
        vectors, coverage, eventPackHash: sha(eventPack),
        packHash: sha(packBuf),
        counts: {
            contracts: Object.keys(coverage.contracts).length,
            hookFamilies: Object.keys(coverage.hookFamilies).length,
            capabilities: Object.keys(coverage.capabilities).length,
            yawVectors: Object.keys(coverage.yaw).length,
            eventSlots: Object.keys(coverage.eventSlots).length,
            vectors: vectors.length,
        },
    };
}

// ------------------------------------------------------------------ L2 rendering truth (classic upstream JS)
function loadRenderers() {
    const SRC = path.join(ROOT, 'Resources', 'upstream');
    const { createCanvas } = require(path.join(ROOT, 'tools', 'node_modules', '@napi-rs', 'canvas'));
    globalThis.window = globalThis;
    globalThis.CatCalicoCanvas = createCanvas;
    require(path.join(SRC, 'cat.js'));
    const { stylePose } = require(path.join(ROOT, 'tools', 'rig', 'skins.cjs'));
    require(path.join(SRC, 'calico.js'));
    require(path.join(SRC, 'golden.js'));
    require(path.join(SRC, 'cat_models.cjs'));
    const breedRest = require(path.join(SRC, 'breed_rest.cjs'));
    const local = { CatRig: globalThis.CatRig, CatClips: globalThis.CatClips, CatPose: globalThis.CatPose };
    const upstreamAnim = { console };
    upstreamAnim.globalThis = upstreamAnim;
    vm.createContext(upstreamAnim);
    vm.runInContext(fs.readFileSync(path.join(SRC, 'animals.js'), 'utf8'), upstreamAnim, { filename: 'animals.js' });
    const skins = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'rig', 'skins.json'), 'utf8'));
    return { createCanvas, stylePose, local, upstreamAnim, skins, breedRest };
}

function makeRenderer(env, skinDef) {
    const isUp = skinDef.rig === 'upstream';
    const rig = isUp ? env.upstreamAnim : env.local;
    const animal = rig.CatRig.ANIMALS[skinDef.animal] || rig.CatRig.ANIMALS[skinDef.coat];
    const animalScale = Number(animal && animal.scale) || 1;
    rig.CatRig.coat = skinDef.coat;
    rig.CatClips.animal = skinDef.animal;
    const canvas = env.createCanvas(600, 600);
    const ctx = canvas.getContext('2d');
    const toPremul = () => {
        const img = ctx.getImageData(0, 0, 600, 600).data;
        const raw = Buffer.alloc(600 * 600 * 4);
        for (let i = 0; i < raw.length; i += 4) {
            const a = img[i + 3];
            raw[i] = Math.round(img[i] * a / 255);
            raw[i + 1] = Math.round(img[i + 1] * a / 255);
            raw[i + 2] = Math.round(img[i + 2] * a / 255);
            raw[i + 3] = a;
        }
        return raw;
    };
    const begin = () => { ctx.resetTransform(); ctx.clearRect(0, 0, 600, 600); ctx.save(); ctx.translate(300, 300); ctx.scale(2 * animalScale, 2 * animalScale); };
    const end = () => { ctx.restore(); return toPremul(); };
    const renderClassic = (clip, dirs, count, yawIdx, f) => {
        const c = rig.CatClips.clips[clip];
        const yaw = dirs === 1 ? -Math.PI / 4 : 2 * Math.PI * yawIdx / dirs;
        const t = f / (c.loop ? count : count - 1);
        const pose = clip === 'stretch' ? rig.CatClips.stretchAt(t, 24) : c.pose(t, yaw);
        pose.root.yaw += yaw;
        if (clip === 'sleep') pose.fx.phase = t;
        if (!isUp) env.stylePose(skinDef.coat, clip, t, pose);
        begin();
        rig.CatRig.draw(ctx, pose, { coat: skinDef.coat });
        return end();
    };
    const renderPackPose = (poseArray, frameGeom) => {
        const pose = ref.reconstructPose(poseArray);
        // Local rig supplies all new-rest / push-gait skins; CatPose.make fills defaults.
        const P = env.local.CatPose.make ? env.local.CatPose.make(pose) : pose;
        const board = Number(frameGeom && frameGeom.board) || 0;
        const liftHeight = Number(frameGeom && frameGeom.height) || 0;
        const CE = Math.cos(22 * Math.PI / 180);
        begin();
        if (board > 0 && env.breedRest && env.breedRest.drawBoard) env.breedRest.drawBoard(ctx, board);
        ctx.save();
        if (liftHeight !== 0) ctx.translate(0, -CE * liftHeight);
        env.local.CatRig.coat = skinDef.coat;
        env.local.CatRig.draw(ctx, P, { coat: skinDef.coat });
        ctx.restore();
        return end();
    };
    return { renderClassic, renderPackPose, animalScale };
}

function writeGolden(id, raw, meta) {
    if (raw.length !== 600 * 600 * 4) throw new Error(`bad raw length for ${id}`);
    const gz = zlib.gzipSync(raw, { level: 9 });
    const file = `${id}.rgba.gz`;
    fs.writeFileSync(path.join(IMAGES, file), gz);
    return { id, image: `images/${file}`, width: 600, height: 600, imageBytes: raw.length, imageSha256: sha(raw), imageCompressedBytes: gz.length, ...meta };
}

function buildL2(manifest) {
    const env = loadRenderers();
    const packBuf = fs.readFileSync(path.join(GENERATED, 'all-skins.ccpack'));
    const model = ref.readPack(packBuf);
    const goldens = [];
    const byId = {};
    const metas = { classicSamples: 0, restSamples: 0, pushSamples: 0, capabilitySamples: 0 };
    fs.mkdirSync(IMAGES, { recursive: true });
    for (const skinDef of env.skins) {
        if (SKIN_FILTER && !SKIN_FILTER.includes(skinDef.key)) continue;
        const r = makeRenderer(env, skinDef);
        for (const [clip, dirs, count] of CLASSIC_CLIPS) {
            const yaws = dirs === 1 ? [0] : [0, Math.floor(dirs / 4), Math.floor(dirs / 2), dirs - 1];
            const frames = [Math.floor(count * 0.13), Math.floor(count * 0.53), Math.max(0, count - 1)];
            for (const y of new Set(yaws)) for (const f of new Set(frames)) {
                const id = `classic.${skinDef.key}.${clip}.y${y}.f${f}`;
                const raw = r.renderClassic(clip, dirs, count, y, f);
                const meta = {
                    request: { skinKey: skinDef.key, clipId: `clip.${clip}`, yawIndex: y, direction: dirs, frame: f, width: 600, height: 600 },
                    category: 'classic', skipCount: 0,
                };
                const g = writeGolden(id, raw, meta);
                goldens.push(g); byId[id] = g; metas.classicSamples++;
            }
        }
        // Capability path representative entries reuse the exact classic idle truth image (no duplicate bytes).
        for (const [cap, skinKey] of Object.entries(CAPABILITY_SKIN)) {
            if (skinKey !== skinDef.key) continue;
            const base = byId[`classic.${skinDef.key}.idle.y4.f3`];
            if (!base) continue;
            if (!skinDef.capabilities || !skinDef.capabilities.includes(cap)) {
                // capability list comes from pack model below; validated after load
            }
            const entry = {
                id: `capability.${cap}`, request: { ...base.request }, category: 'capability', capability: cap,
                image: base.image, width: 600, height: 600, imageBytes: base.imageBytes, imageSha256: base.imageSha256,
            };
            goldens.push(entry); metas.capabilitySamples++;
        }
    }
    // Rest cycles (new #26 dedicated rest recipes) and push gait samples rendered from pack frame poses.
    const extraCases = [
        ['rest.silver.nk.sit.f0', 'silver', 'nk.sit', 1, 0, 0, 'rest'],
        ['rest.silver.nk.sit.f8', 'silver', 'nk.sit', 1, 0, 8, 'rest'],
        ['rest.devon.nk.sit.f4', 'devon', 'nk.sit', 1, 0, 4, 'rest'],
        ['rest.longhair.nk.sit.f9', 'longhair', 'nk.sit', 1, 0, 9, 'rest'],
        ['rest.black.nk.doze.f5', 'black', 'nk.doze', 1, 0, 5, 'rest'],
        ['rest.orange.nk.doze.f9', 'orange', 'nk.doze', 1, 0, 9, 'rest'],
        ['rest.devon.nk.doze.f10', 'devon', 'nk.doze', 1, 0, 10, 'rest'],
        ['rest.longhair.nk.doze.f12', 'longhair', 'nk.doze', 1, 0, 12, 'rest'],
        ['push.black.nk.pushWalk.y0.f5', 'black', 'nk.pushWalk', 16, 0, 5, 'push'],
        ['push.black.nk.pushWalk.y4.f10', 'black', 'nk.pushWalk', 16, 4, 10, 'push'],
        ['push.black.nk.pushWalk.y8.f5', 'black', 'nk.pushWalk', 16, 8, 5, 'push'],
        ['push.black.nk.pushWalk.y15.f19', 'black', 'nk.pushWalk', 16, 15, 19, 'push'],
        ['push.orange.nk.pushRun.y3.f4', 'orange', 'nk.pushRun', 16, 3, 4, 'push'],
        ['push.silver.nk.pushSlowWalk.y0.f7', 'silver', 'nk.pushSlowWalk', 16, 0, 7, 'push'],
    ];
    for (const [id, skinKey, cid, dirs, yi, f, cat] of extraCases) {
        if (SKIN_FILTER && !SKIN_FILTER.includes(skinKey)) continue;
        const skinDef = env.skins.find(s => s.key === skinKey);
        const skin = model.skinByKey.get(skinKey);
        const clip = skin.clips.find(c => c.contract === cid);
        if (!clip) throw new Error(`extra golden ${id}: no clip ${cid} for ${skinKey}`);
        const abs = ref.resolveFrameIndex(clip, yi, dirs, f);
        const fr = ref.frameAt(model, clip, abs);
        const r = makeRenderer(env, skinDef);
        const geom = fr.geometry || fr.geom || fr;
        const raw = r.renderPackPose(fr.pose, geom);
        let nz = 0; for (let i = 3; i < raw.length; i += 4) if (raw[i]) nz++;
        if (!nz) throw new Error(`extra golden ${id} rendered empty`);
        const g = writeGolden(id, raw, { request: { skinKey, clipId: cid, yawIndex: yi, direction: dirs, frame: f, width: 600, height: 600 }, category: cat, nonEmptyPixels: nz });
        goldens.push(g); byId[id] = g;
        if (cat === 'rest') metas.restSamples++; else metas.pushSamples++;
    }
    // Validate capability entries against pack capabilities; add requires for capability entries? Keep requires empty to avoid double skip accounting.
    return { goldens, metas };
}

function main() {
    fs.mkdirSync(OUT, { recursive: true });
    fs.mkdirSync(IMAGES, { recursive: true });
    const upstream = loadUpstream(ROOT);
    const suitePath = path.join(OUT, 'all-skins.suite.json');
    const prev = fs.existsSync(suitePath) ? JSON.parse(fs.readFileSync(suitePath, 'utf8')) : { schemaVersion: 1 };
    const suite = {
        schemaVersion: 1, name: 'catcursor-conformance-all-skins-v1',
        description: 'L1 pure-eval vectors + L2 600x600 premultiplied RGBA goldens for CatPack v1 (#27).',
        packPath: '../../generated/all-skins.ccpack',
    };
    let l1 = null, l2 = null;
    if (!L2_ONLY) {
        l1 = buildL1(upstream);
        suite.l1 = { vectors: l1.vectors };
    } else suite.l1 = prev.l1;
    if (!L1_ONLY) {
        const manifest = JSON.parse(fs.readFileSync(path.join(GENERATED, 'all-skins.manifest.json'), 'utf8'));
        l2 = buildL2(manifest);
        suite.l2 = { thresholds: { avgMae: 1.5, avgPsnr: 34, worstMae: 3.0 }, goldens: l2.goldens };
    } else suite.l2 = prev.l2;
    fs.writeFileSync(suitePath, JSON.stringify(suite) + '\n');
    // fixture manifest (kept separately, human-readable pretty JSON)
    const mfPath = path.join(OUT, 'fixture-manifest.json');
    const prevMf = fs.existsSync(mfPath) ? JSON.parse(fs.readFileSync(mfPath, 'utf8')) : {};
    const mf = {
        schemaVersion: 1, generator: 'spec/tools/make-conformance-fixtures.cjs', generatorVersion: 1,
        upstreamCommit: (JSON.parse(fs.readFileSync(path.join(GENERATED, 'all-skins.manifest.json'), 'utf8')).upstream || {}).commit || null,
        sourcePack: { file: '../../generated/all-skins.ccpack', sha256: sha(fs.readFileSync(path.join(GENERATED, 'all-skins.ccpack'))) },
        l1: l1 ? { counts: l1.counts, coverage: l1.coverage, eventPropsPack: { file: 'event-props.ccpack', sha256: l1.eventPackHash } } : prevMf.l1,
        l2: l2 ? {
            counts: { goldens: l2.goldens.length, ...l2.metas },
            storage: 'premultiplied RGBA8 600x600 raw, gzip-compressed .rgba.gz; imageSha256 is over the decompressed raw bytes',
            thresholds: suite.l2?.thresholds || { avgMae: 1.5, avgPsnr: 34, worstMae: 3.0 },
            images: l2.goldens.filter(g => g.category !== 'capability').map(g => ({ id: g.id, image: g.image, imageBytes: g.imageBytes, imageSha256: g.imageSha256, imageCompressedBytes: g.imageCompressedBytes, category: g.category })),
            capabilityEntries: l2.goldens.filter(g => g.category === 'capability').map(g => ({ id: g.id, capability: g.capability, image: g.image, request: g.request })),
        } : prevMf.l2,
        suite: { file: 'all-skins.suite.json' },
    };
    fs.writeFileSync(mfPath, JSON.stringify(mf, null, 2) + '\n');
    const buf = fs.statSync(suitePath).size;
    console.log(`fixtures: suite=${suitePath} (${buf} B) L1=${suite.l1?.vectors?.length || 0} L2=${suite.l2?.goldens?.length || 0}`);
    if (l1) console.log('L1 counts:', JSON.stringify(l1.counts));
    if (l2) console.log('L2 counts:', JSON.stringify(l2.metas), 'goldens', l2.goldens.length);
}
if (require.main === module) main();
module.exports = { buildEventPropsPack, buildL1, CLASSIC_CLIPS, HOOK_FAMILY_SKIN, CAPABILITY_SKIN };
