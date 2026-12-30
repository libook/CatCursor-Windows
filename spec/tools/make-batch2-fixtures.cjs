#!/usr/bin/env node
'use strict';

// #31 batch-2 conformance fixtures: L1 contract vectors for every clip on the
// four pure-core skins (dog/pug/dachshund/hamster), hook/event/capability
// vectors, plus L2 classic goldens reused from the shared conformance library
// and new rest/push goldens rendered from the upstream JS truth rig.

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..', '..');
const CONFORMANCE = path.join(ROOT, 'spec', 'fixtures', 'conformance');
const OUT = path.join(ROOT, 'spec', 'fixtures', 'batch2');
const IMAGES = path.join(OUT, 'images');
const GENERATED = path.join(ROOT, 'spec', 'generated');
const SKINS = ['dog', 'pug', 'dachshund', 'hamster'];

const ref = require('./lib/ref-eval.cjs');
const { loadUpstream } = require('./lib/upstream-vm.cjs');

const sha = b => crypto.createHash('sha256').update(b).digest('hex');
function roundFloats(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 1e6) / 1e6 : 0;
    if (Array.isArray(v)) return v.map(roundFloats);
    if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v)) o[k] = roundFloats(v[k]); return o; }
    return v;
}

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
    require(path.join(SRC, 'breed_rest.cjs'));
    const local = { CatRig: globalThis.CatRig, CatClips: globalThis.CatClips, CatPose: globalThis.CatPose };
    const upstreamAnim = { console };
    upstreamAnim.globalThis = upstreamAnim;
    vm.createContext(upstreamAnim);
    vm.runInContext(fs.readFileSync(path.join(SRC, 'animals.js'), 'utf8'), upstreamAnim, { filename: 'animals.js' });
    const skins = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'rig', 'skins.json'), 'utf8'));
    return { createCanvas, stylePose, local, upstreamAnim, skins };
}

function renderPackPose(env, skinDef, poseArray) {
    const animal = env.local.CatRig.ANIMALS[skinDef.animal] || env.local.CatRig.ANIMALS[skinDef.coat];
    const animalScale = Number(animal && animal.scale) || 1;
    const canvas = env.createCanvas(600, 600);
    const ctx = canvas.getContext('2d');
    ctx.resetTransform();
    ctx.clearRect(0, 0, 600, 600);
    ctx.save();
    ctx.translate(300, 300);
    ctx.scale(2 * animalScale, 2 * animalScale);
    const pose = ref.reconstructPose(poseArray);
    const P = env.local.CatPose.make ? env.local.CatPose.make(pose) : pose;
    env.local.CatRig.coat = skinDef.coat;
    env.local.CatRig.draw(ctx, P, { coat: skinDef.coat });
    ctx.restore();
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
}

// Shared rest/push clip geometry (see spec/tools/lib/extract-clips.cjs).
const REST_CASES = [
    ['nk.pushIdle', 16, 1, 'push'],
    ['nk.idle', 16, 37, 'rest'],
    ['nk.slowWalk', 16, 16, 'rest'],
    ['nk.lastStep', 16, 16, 'rest'],
    ['nk.pushLastStep', 16, 12, 'push'],
    ['nk.pushSlowWalk', 16, 16, 'push'],
    ['nk.pushWalk', 16, 20, 'push'],
    ['nk.pushRun', 16, 20, 'push'],
    ['nk.roll', 8, 26, 'rest'],
    ['nk.spinFall', 8, 64, 'rest'],
];

function main() {
    fs.mkdirSync(IMAGES, { recursive: true });
    const packPath = path.join(GENERATED, 'batch2.ccpack');
    const manifestPath = path.join(GENERATED, 'batch2.manifest.json');
    const packBuf = fs.readFileSync(packPath);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (sha(packBuf) !== manifest.pack.sha256) throw new Error('batch2 pack/manifest sha mismatch');
    const model = ref.readPack(packBuf);
    const upstream = loadUpstream(ROOT);
    const env = loadRenderers();
    const allSuite = JSON.parse(fs.readFileSync(path.join(CONFORMANCE, 'all-skins.suite.json'), 'utf8'));

    // ---- L1: every clip contract for all four skins + hooks + event chains + capability.
    const vectors = [];
    for (const skinKey of SKINS) {
        const skin = model.skinByKey.get(skinKey);
        if (!skin) throw new Error(`missing skin ${skinKey}`);
        for (const clip of skin.clips) {
            const frame = clip.frameCount > 1 ? Math.floor(clip.frameCount * 0.37) : 0;
            const req = { skinKey, clipId: clip.contract, yawIndex: 0, direction: 1, frame };
            const r = ref.evalRequest(model, manifest, req, { upstream });
            vectors.push({
                id: `contract.${skinKey}.${clip.contract}`,
                request: req,
                coverage: { kind: 'contract', contract: clip.contract, skinKey },
                expected: roundFloats(r.result),
            });
        }
    }
    for (const [family, skinKey] of [['canine', 'dog'], ['hamster', 'hamster']]) {
        const req = { skinKey, clipId: 'clip.idle', yawIndex: 3, direction: 16, frame: 2 };
        const r = ref.evalRequest(model, manifest, req, { upstream });
        const ms = manifest.skins.find(s => s.key === skinKey);
        vectors.push({
            id: `hook.${family}`, request: req,
            coverage: { kind: 'hook-family', family, skinKey, hooks: ms.hooks.map(h => h.name) },
            expected: roundFloats(r.result),
        });
    }
    for (const id of ['event.preferred', 'event.fallback', 'event.none', 'event.empty']) {
        const src = allSuite.l1.vectors.find(v => v.id === id);
        if (!src) throw new Error(`missing event vector ${id}`);
        const req = { ...src.request, packPath: '../conformance/event-props.ccpack' };
        vectors.push({ ...src, request: req });
    }
    {
        const skinKey = 'dog';
        const cap = 'cc.vector.canine-paint.v1';
        const req = { skinKey, clipId: 'clip.idle', yawIndex: 4, direction: 16, frame: 3 };
        const full = ref.evalRequest(model, manifest, req, { upstream });
        if (!full.result.drawCommands.some(c => c.op === 'capability' && c.capability === cap))
            throw new Error(`capability ${cap} missing from dog draw commands`);
        const skin = model.skinByKey.get(skinKey);
        const remaining = skin.capabilities.filter(id => id !== cap);
        const degReq = { ...req, useCapabilities: remaining };
        const deg = ref.evalRequest(model, manifest, degReq, { upstream });
        if (!deg.skippedCapabilities.includes(cap)) throw new Error(`degrade for ${cap} missing skip`);
        vectors.push({
            id: `capability.${cap}`, request: req, requires: [cap],
            coverage: { kind: 'capability', capability: cap, skinKey, degraded: true },
            expected: roundFloats(full.result), expectedWhenMissing: roundFloats(deg.result),
        });
    }

    // ---- L2: reuse classic/capability goldens for the four skins.
    const goldens = [];
    for (const g of allSuite.l2.goldens) {
        if (!SKINS.includes(g.request.skinKey)) continue;
        if (!g.id.startsWith('classic.') && g.category !== 'capability') continue;
        const image = g.image.replace(/^images\//, '../conformance/images/');
        goldens.push({ ...g, image });
    }
    const classicCount = goldens.filter(g => g.category === 'classic').length;
    if (classicCount !== 432) throw new Error(`expected 432 classic goldens, got ${classicCount}`);

    // ---- L2: new rest/push goldens from the upstream JS truth rig.
    let newCount = 0;
    for (const skinKey of SKINS) {
        const skinDef = env.skins.find(s => s.key === skinKey);
        const skin = model.skinByKey.get(skinKey);
        for (const [cid, dirs, count, category] of REST_CASES) {
            const clip = skin.clips.find(c => c.contract === cid);
            if (!clip) throw new Error(`skin ${skinKey} missing ${cid}`);
            if (clip.frameCount !== dirs * count)
                throw new Error(`clip shape mismatch ${skinKey}.${cid}: ${clip.frameCount} != ${dirs * count}`);
            const yi = dirs > 1 ? Math.floor(dirs / 4) : 0;
            const f = count > 1 ? Math.floor(count * 0.5) : 0;
            const abs = ref.resolveFrameIndex(clip, yi, dirs, f);
            const fr = ref.frameAt(model, clip, abs);
            const raw = renderPackPose(env, skinDef, fr.pose);
            let nz = 0;
            for (let i = 3; i < raw.length; i += 4) if (raw[i]) nz++;
            if (!nz) throw new Error(`empty golden ${skinKey}.${cid}`);
            const prefix = category === 'push' ? 'push' : 'rest';
            const id = `${prefix}.${skinKey}.${cid}.y${yi}.f${f}`;
            const gz = zlib.gzipSync(raw, { level: 9 });
            const file = `${id}.rgba.gz`;
            fs.writeFileSync(path.join(IMAGES, file), gz);
            goldens.push({
                id, image: `images/${file}`, width: 600, height: 600, imageBytes: raw.length,
                imageSha256: sha(raw), imageCompressedBytes: gz.length,
                request: { skinKey, clipId: cid, yawIndex: yi, direction: dirs, frame: f, width: 600, height: 600 },
                category, skipCount: 0, nonEmptyPixels: nz,
            });
            newCount++;
        }
    }

    const suite = {
        schemaVersion: 1,
        name: 'catcursor-conformance-batch2-v1',
        description: 'Batch 2 (#31) L1 contract/hook/event/capability vectors + L2 classic and new rest/push goldens for dog/pug/dachshund/hamster.',
        packPath: '../../generated/batch2.ccpack',
        l1: { vectors },
        l2: { thresholds: { avgMae: 1.5, avgPsnr: 34, worstMae: 3.0 }, goldens },
    };
    fs.writeFileSync(path.join(OUT, 'batch2.suite.json'), JSON.stringify(suite) + '\n');
    console.log(`wrote spec/fixtures/batch2/batch2.suite.json L1=${vectors.length} L2=${goldens.length} (new rest/push ${newCount})`);
}

if (require.main === module) main();
