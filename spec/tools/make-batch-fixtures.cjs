#!/usr/bin/env node
'use strict';

// Generic per-batch conformance fixture generator (used by #31+ migration
// batches). Usage:
//   node spec/tools/make-batch-fixtures.cjs --name batch3 --skins calico,panda,maodie,retriever
// Produces spec/fixtures/<name>/<name>.suite.json:
//   - L1 vectors for every clip contract of every selected skin, hook families,
//     the four event-slot candidate-chain vectors, and each skin capability
//     (including per-capability missing degrade semantics)
//   - L2 classic/capability goldens reused from the shared conformance library
//     plus fresh rest/push goldens rendered from the upstream JS truth rig for
//     every nk.* clip present on the selected skins.

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..', '..');
const CONFORMANCE = path.join(ROOT, 'spec', 'fixtures', 'conformance');
const GENERATED = path.join(ROOT, 'spec', 'generated');
const args = process.argv.slice(2);
const opt = (name, fallback) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : fallback;
};
const NAME = opt('--name', 'batch');
const SKINS = opt('--skins', '').split(',').map(s => s.trim()).filter(Boolean);
if (!SKINS.length) throw new Error('usage: make-batch-fixtures.cjs --name <base> --skins a,b');
const OUT = path.join(ROOT, 'spec', 'fixtures', NAME);
const IMAGES = path.join(OUT, 'images');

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
    const breedRest = require(path.join(SRC, 'breed_rest.cjs'));
    const local = { CatRig: globalThis.CatRig, CatClips: globalThis.CatClips, CatPose: globalThis.CatPose };
    const upstreamAnim = { console };
    upstreamAnim.globalThis = upstreamAnim;
    vm.createContext(upstreamAnim);
    vm.runInContext(fs.readFileSync(path.join(SRC, 'animals.js'), 'utf8'), upstreamAnim, { filename: 'animals.js' });
    const skins = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'rig', 'skins.json'), 'utf8'));
    return { createCanvas, stylePose, local, upstreamAnim, skins, breedRest };
}

const CE = Math.cos(22 * Math.PI / 180);

function renderPackPose(env, skinDef, poseArray, frameGeom) {
    const isUp = skinDef.rig === 'upstream';
    const rig = isUp ? env.upstreamAnim : env.local;
    const animal = rig.CatRig.ANIMALS[skinDef.animal] || rig.CatRig.ANIMALS[skinDef.coat];
    const animalScale = Number(animal && animal.scale) || 1;
    const board = Number(frameGeom && frameGeom.board) || 0;
    const liftHeight = Number(frameGeom && frameGeom.height) || 0;
    const canvas = env.createCanvas(600, 600);
    const ctx = canvas.getContext('2d');
    ctx.resetTransform();
    ctx.clearRect(0, 0, 600, 600);
    ctx.save();
    ctx.translate(300, 300);
    ctx.scale(2 * animalScale, 2 * animalScale);
    if (board > 0 && env.breedRest && env.breedRest.drawBoard) env.breedRest.drawBoard(ctx, board);
    ctx.save();
    if (liftHeight !== 0) ctx.translate(0, -CE * liftHeight);
    const pose = ref.reconstructPose(poseArray);
    const P = rig.CatPose.make ? rig.CatPose.make(pose) : pose;
    rig.CatRig.coat = skinDef.coat;
    rig.CatRig.draw(ctx, P, { coat: skinDef.coat });
    ctx.restore();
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

// Shared rest/push clip geometry (spec/tools/lib/extract-clips.cjs).
const SHARED_SHAPES = {
    'nk.pushIdle': [16, 1], 'nk.idle': [16, 37], 'nk.slowWalk': [16, 16], 'nk.lastStep': [16, 16],
    'nk.pushLastStep': [16, 12], 'nk.pushSlowWalk': [16, 16], 'nk.pushWalk': [16, 20], 'nk.pushRun': [16, 20],
    'nk.roll': [8, 26], 'nk.spinFall': [8, 64],
};

function main() {
    fs.mkdirSync(IMAGES, { recursive: true });
    const packPath = path.join(GENERATED, `${NAME}.ccpack`);
    const manifestPath = path.join(GENERATED, `${NAME}.manifest.json`);
    const packBuf = fs.readFileSync(packPath);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (sha(packBuf) !== manifest.pack.sha256) throw new Error(`${NAME} pack/manifest sha mismatch`);
    const model = ref.readPack(packBuf);
    const upstream = loadUpstream(ROOT);
    const env = loadRenderers();
    const allSuite = JSON.parse(fs.readFileSync(path.join(CONFORMANCE, 'all-skins.suite.json'), 'utf8'));

    const vectors = [];
    for (const skinKey of SKINS) {
        const skin = model.skinByKey.get(skinKey);
        if (!skin) throw new Error(`missing skin ${skinKey} in ${NAME}`);
        for (const clip of skin.clips) {
            const frame = clip.frameCount > 1 ? Math.floor(clip.frameCount * 0.37) : 0;
            const req = { skinKey, clipId: clip.contract, yawIndex: 0, direction: 1, frame };
            const r = ref.evalRequest(model, manifest, req, { upstream });
            vectors.push({
                id: `contract.${skinKey}.${clip.contract}`, request: req,
                coverage: { kind: 'contract', contract: clip.contract, skinKey }, expected: roundFloats(r.result),
            });
            // Extra L1 vector at the highest board/lift frame of any rest clip
            // that carries non-zero rest geometry (batch-4 high-board cat).
            let bestAbs = -1, bestScore = 0, bestBoard = 0, bestHeight = 0;
            for (let abs = 0; abs < clip.frameCount; abs++) {
                const fr = ref.frameAt(model, clip, abs);
                const score = Math.abs(fr.board) + Math.abs(fr.height);
                if ((fr.board > 0 || fr.height > 0) && score > bestScore) {
                    bestScore = score; bestAbs = abs; bestBoard = fr.board; bestHeight = fr.height;
                }
            }
            if (bestAbs >= 0) {
                const count = SHARED_SHAPES[clip.contract] ? SHARED_SHAPES[clip.contract][1] : clip.frameCount;
                const dirs = clip.frameCount / count;
                const yi = Math.floor(bestAbs / count);
                const fi = bestAbs % count;
                const greq = { skinKey, clipId: clip.contract, yawIndex: yi, direction: dirs, frame: fi };
                const gr = ref.evalRequest(model, manifest, greq, { upstream });
                vectors.push({
                    id: `geometry.${skinKey}.${clip.contract}.f${fi}`,
                    request: greq,
                    coverage: {
                        kind: 'geometry', skinKey, contract: clip.contract,
                        board: bestBoard, height: bestHeight, frame: bestAbs,
                    },
                    expected: roundFloats(gr.result),
                });
            }
        }
    }
    const seenFamilies = new Set();
    for (const ms of manifest.skins) {
        if (!SKINS.includes(ms.key) || seenFamilies.has(ms.hookFamily)) continue;
        seenFamilies.add(ms.hookFamily);
        const req = { skinKey: ms.key, clipId: 'clip.idle', yawIndex: 3, direction: 16, frame: 2 };
        const r = ref.evalRequest(model, manifest, req, { upstream });
        vectors.push({
            id: `hook.${ms.hookFamily}`, request: req,
            coverage: { kind: 'hook-family', family: ms.hookFamily, skinKey: ms.key, hooks: ms.hooks.map(h => h.name) },
            expected: roundFloats(r.result),
        });
    }
    for (const id of ['event.preferred', 'event.fallback', 'event.none', 'event.empty']) {
        const src = allSuite.l1.vectors.find(v => v.id === id);
        if (!src) throw new Error(`missing event vector ${id}`);
        vectors.push({ ...src, request: { ...src.request, packPath: '../conformance/event-props.ccpack' } });
    }
    for (const ms of manifest.skins) {
        if (!SKINS.includes(ms.key)) continue;
        for (const cap of ms.capabilities || []) {
            const req = { skinKey: ms.key, clipId: 'clip.idle', yawIndex: 4, direction: 16, frame: 3 };
            const full = ref.evalRequest(model, manifest, req, { upstream });
            if (!full.result.drawCommands.some(c => c.op === 'capability' && c.capability === cap))
                throw new Error(`capability ${cap} missing from ${ms.key} draw commands`);
            const skin = model.skinByKey.get(ms.key);
            const remaining = skin.capabilities.filter(id => id !== cap);
            const deg = ref.evalRequest(model, manifest, { ...req, useCapabilities: remaining }, { upstream });
            if (!deg.skippedCapabilities.includes(cap)) throw new Error(`degrade for ${cap}/${ms.key} missing skip`);
            vectors.push({
                id: `capability.${cap}.${ms.key}`, request: req, requires: [cap],
                coverage: { kind: 'capability', capability: cap, skinKey: ms.key, degraded: true },
                expected: roundFloats(full.result), expectedWhenMissing: roundFloats(deg.result),
            });
        }
    }

    const goldens = [];
    for (const g of allSuite.l2.goldens) {
        if (!SKINS.includes(g.request.skinKey)) continue;
        if (!g.id.startsWith('classic.') && g.category !== 'capability') continue;
        goldens.push({ ...g, image: g.image.replace(/^images\//, '../conformance/images/') });
    }
    // Ensure every skin with a single full-paint capability has an L2 capability entry.
    const haveCap = new Set(goldens.filter(g => g.category === 'capability').map(g => `${g.request.skinKey}:${g.capability}`));
    for (const ms of manifest.skins) {
        if (!SKINS.includes(ms.key)) continue;
        for (const cap of ms.capabilities || []) {
            if (haveCap.has(`${ms.key}:${cap}`)) continue;
            const base = allSuite.l2.goldens.find(g => g.id === `classic.${ms.key}.idle.y4.f3`);
            if (!base) continue;
            goldens.push({
                id: `capability.${cap}.${ms.key}`, capability: cap, category: 'capability',
                request: { ...base.request },
                image: base.image.replace(/^images\//, '../conformance/images/'),
                width: base.width, height: base.height, imageBytes: base.imageBytes, imageSha256: base.imageSha256,
            });
            haveCap.add(`${ms.key}:${cap}`);
        }
    }

    let newCount = 0;
    for (const skinKey of SKINS) {
        const skinDef = env.skins.find(s => s.key === skinKey);
        const skin = model.skinByKey.get(skinKey);
        for (const clip of skin.clips) {
            if (!clip.contract.startsWith('nk.')) continue;
            const shape = SHARED_SHAPES[clip.contract];
            const dirs = shape ? shape[0] : 1;
            const count = shape ? shape[1] : clip.frameCount;
            if (shape && clip.frameCount !== dirs * count)
                throw new Error(`clip shape mismatch ${skinKey}.${clip.contract}: ${clip.frameCount} != ${dirs * count}`);
            if (!shape && clip.frameCount !== count)
                throw new Error(`non-shared clip shape mismatch ${skinKey}.${clip.contract}`);
            const yi = dirs > 1 ? Math.floor(dirs / 4) : 0;
            const f = count > 1 ? Math.floor(count * 0.5) : 0;
            const abs = ref.resolveFrameIndex(clip, yi, dirs, f);
            const fr = ref.frameAt(model, clip, abs);
            const geom = fr.geometry || fr.geom || fr;
            const raw = renderPackPose(env, skinDef, fr.pose, geom);
            let nz = 0;
            for (let i = 3; i < raw.length; i += 4) if (raw[i]) nz++;
            if (!nz) throw new Error(`empty golden ${skinKey}.${clip.contract}`);
            const category = /push/i.test(clip.contract) ? 'push' : 'rest';
            const id = `${category}.${skinKey}.${clip.contract}.y${yi}.f${f}`;
            const gz = zlib.gzipSync(raw, { level: 9 });
            const file = `${id}.rgba.gz`;
            fs.writeFileSync(path.join(IMAGES, file), gz);
            goldens.push({
                id, image: `images/${file}`, width: 600, height: 600, imageBytes: raw.length,
                imageSha256: sha(raw), imageCompressedBytes: gz.length,
                request: { skinKey, clipId: clip.contract, yawIndex: yi, direction: dirs, frame: f, width: 600, height: 600 },
                category, skipCount: 0, nonEmptyPixels: nz,
            });
            newCount++;
            // Ensure high-board / lifted rest frames get their own visual golden
            // (mid-frame sampling alone misses the board perch / ascent frames).
            let bestAbs = -1, bestScore = 0;
            for (let fi = 0; fi < clip.frameCount; fi++) {
                const fr2 = ref.frameAt(model, clip, fi);
                const score = Math.abs(fr2.board) + Math.abs(fr2.height);
                if ((fr2.board > 0 || fr2.height > 0) && score > bestScore) { bestScore = score; bestAbs = fi; }
            }
            if (bestAbs >= 0 && bestAbs !== abs) {
                const nf = bestAbs % count;
                const ny = Math.floor(bestAbs / count);
                const fr2 = ref.frameAt(model, clip, bestAbs);
                const geom2 = fr2.geometry || fr2.geom || fr2;
                const raw2 = renderPackPose(env, skinDef, fr2.pose, geom2);
                let nz2 = 0;
                for (let i = 3; i < raw2.length; i += 4) if (raw2[i]) nz2++;
                if (!nz2) throw new Error(`empty highboard golden ${skinKey}.${clip.contract}`);
                const hid = `highboard.${skinKey}.${clip.contract}.y${ny}.f${nf}`;
                const gz2 = zlib.gzipSync(raw2, { level: 9 });
                const hfile = `${hid}.rgba.gz`;
                fs.writeFileSync(path.join(IMAGES, hfile), gz2);
                goldens.push({
                    id: hid, image: `images/${hfile}`, width: 600, height: 600, imageBytes: raw2.length,
                    imageSha256: sha(raw2), imageCompressedBytes: gz2.length,
                    request: { skinKey, clipId: clip.contract, yawIndex: ny, direction: dirs, frame: nf, width: 600, height: 600 },
                    category, skipCount: 0, nonEmptyPixels: nz2,
                });
                newCount++;
            }
        }
    }

    const suite = {
        schemaVersion: 1,
        name: `catcursor-conformance-${NAME}-v1`,
        description: `${NAME} conformance suite generated by make-batch-fixtures.cjs.`,
        packPath: `../../generated/${NAME}.ccpack`,
        l1: { vectors },
        l2: { thresholds: { avgMae: 1.5, avgPsnr: 34, worstMae: 3.0 }, goldens },
    };
    fs.writeFileSync(path.join(OUT, `${NAME}.suite.json`), JSON.stringify(suite) + '\n');
    console.log(`wrote spec/fixtures/${NAME}/${NAME}.suite.json L1=${vectors.length} L2=${goldens.length} (new rest/push ${newCount})`);
}

main();
