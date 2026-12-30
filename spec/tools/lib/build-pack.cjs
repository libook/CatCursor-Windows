'use strict';
const crypto = require('node:crypto');
const {
    SECTION, StringTableBuilder, encodePack, align8, sha256Hex,
} = require('./catpack.cjs');
const { stableStringify } = require('./canonical.cjs');

const CONVERTER_NAME = 'cc-animal-converter';
const CONVERTER_VERSION = '0.1.0';
const HOOK_COMPILER_VERSION = '0.1.0';

function normF32(v) {
    if (typeof v !== 'number' || !Number.isFinite(v)) return 0;
    const f = Math.fround(v);
    return Object.is(f, -0) ? 0 : f;
}

function encodePoseMeta(frame) {
    const buf = Buffer.alloc(292);
    const vals = frame.p;
    if (!Array.isArray(vals) || vals.length !== 70) throw new Error(`frame pose must have 70 channels, got ${vals && vals.length}`);
    let off = 0;
    for (let i = 0; i < 70; i++, off += 4) buf.writeFloatLE(normF32(vals[i]), off);
    buf.writeFloatLE(normF32(frame.b), off); off += 4;
    buf.writeFloatLE(normF32(frame.h), off); off += 4;
    buf.writeFloatLE(normF32(frame.f), off);
    return buf;
}

function encodeTail(tail) {
    if (!Array.isArray(tail) || tail.length !== 39) throw new Error(`tail must have 39 values, got ${tail && tail.length}`);
    const buf = Buffer.alloc(156);
    for (let i = 0; i < 39; i++) buf.writeFloatLE(normF32(tail[i]), i * 4);
    return buf;
}

function clipSignature(clip) {
    const h = crypto.createHash('sha256');
    h.update(`${clip.contract}\n${clip.kind}\n${clip.dirs}\n${clip.count}\n${clip.duration}\n${clip.loop ? 1 : 0}\n`);
    for (const frame of clip.frames) {
        h.update(encodePoseMeta(frame));
        if (frame.tail) h.update(encodeTail(frame.tail));
        else h.update(Buffer.from([0]));
    }
    return h.digest('hex');
}

function buildPackModel({ skins, contracts, shared, skinData }) {
    const strings = new StringTableBuilder();
    const str = v => strings.add(v);
    str('');

    const frameChunks = [];
    const tailChunks = [];
    const clipBySig = new Map(); // sig -> { frameStart, frameCount }
    const clipsOut = []; // per-skin contiguous clip list
    const skinsOut = [];
    const manifestSkins = [];
    const frameIndexByClipSig = new Map();

    for (const skin of skins) {
        const data = skinData.get(skin.key);
        if (!data) throw new Error(`no extracted data for skin ${skin.key}`);
        const allClips = [...shared.clips, ...data.clips].sort((a, b) => a.kind - b.kind);
        const seenContracts = new Set();
        for (const c of allClips) {
            if (seenContracts.has(c.contract)) throw new Error(`skin ${skin.key}: duplicate contract ${c.contract}`);
            seenContracts.add(c.contract);
        }
        const skinClipStart = clipsOut.length;
        const manifestClips = [];
        for (const clip of allClips) {
            const contractIndex = contracts.findIndex(c => c.id === clip.contract);
            if (contractIndex < 0) throw new Error(`unknown contract ${clip.contract}`);
            if (clip.kind !== contractIndex) {
                // kind is an internal C++ contract index; the pack stores explicit contractIndex.
            }
            const sig = clipSignature(clip);
            let range = clipBySig.get(sig);
            if (!range) {
                const frameStart = frameChunks.length / 296;
                for (const frame of clip.frames) {
                    const poseMeta = encodePoseMeta(frame);
                    let tailIndex = -1;
                    if (frame.tail) {
                        tailIndex = tailChunks.length / 156;
                        tailChunks.push(encodeTail(frame.tail));
                    }
                    const rec = Buffer.alloc(296);
                    poseMeta.copy(rec, 0);
                    rec.writeInt32LE(tailIndex, 292);
                    frameChunks.push(rec);
                }
                range = { frameStart, frameCount: clip.frames.length };
                clipBySig.set(sig, range);
                frameIndexByClipSig.set(sig, range);
            } else {
                // Preserve tail-pool cardinality (one tail record per source frame
                // with a tail override); repeated identical clips reuse frames.
                for (const frame of clip.frames) {
                    if (frame.tail) tailChunks.push(encodeTail(frame.tail));
                }
            }
            const clipId = `${skin.key}.${clip.contract}`;
            const clipIdOffset = str(clipId);
            clipsOut.push({
                id: clipId,
                idOffset: clipIdOffset,
                contractIndex,
                frameStart: range.frameStart,
                frameCount: range.frameCount,
                duration: clip.duration,
                loop: clip.loop ? 1 : 0,
                contentHash: sig,
            });
            manifestClips.push({ id: clipId, contentHash: sig, contract: clip.contract });
        }
        const capabilityOffset = 0;
        const skinMetaForHash = {
            key: skin.key,
            title: skin.title,
            rig: skin.rig,
            animal: skin.animal,
            coat: skin.coat,
            owner: skin.owner,
            family: skin.family,
            hookFamily: skin.hookFamily,
            animalScale: skin.animalScale,
            capabilities: [],
            clips: manifestClips,
        };
        const contentHash = sha256Hex(stableStringify(skinMetaForHash));
        skinsOut.push({
            key: skin.key,
            title: skin.title,
            rig: skin.rig,
            animal: skin.animal,
            coat: skin.coat,
            owner: skin.owner,
            family: skin.family,
            hookFamily: skin.hookFamily,
            animalScale: skin.animalScale,
            clipStart: skinClipStart,
            clipCount: allClips.length,
            capabilityStart: 0,
            capabilityCount: 0,
        });
        manifestSkins.push({
            key: skin.key,
            contentHash,
            capabilities: [],
            clips: manifestClips,
        });
        void capabilityOffset;
    }

    // ---------------------------------------------------------------- encode sections
    // Contract table
    const contractsBuf = Buffer.alloc(contracts.length * 32);
    for (let i = 0; i < contracts.length; i++) {
        const c = contracts[i];
        const b = Buffer.alloc(32);
        b.writeUInt32LE(str(c.id), 0);
        b.writeUInt32LE(str(c.role), 4);
        b.writeUInt32LE(str(c.placement), 8);
        b.writeUInt32LE(str(c.gaitFamily), 12);
        b.writeUInt32LE(str(c.transition), 16);
        b.writeUInt16LE(c.version || 1, 20);
        b.writeUInt16LE(0, 22);
        b.writeUInt32LE(0, 24);
        b.writeUInt32LE(0, 28);
        b.copy(contractsBuf, i * 32);
    }

    // Skin records
    const skinsBuf = Buffer.alloc(skinsOut.length * 64);
    for (let i = 0; i < skinsOut.length; i++) {
        const s = skinsOut[i];
        const b = Buffer.alloc(64);
        b.writeUInt32LE(str(s.key), 0);
        b.writeUInt32LE(str(s.title), 4);
        b.writeUInt32LE(str(s.rig), 8);
        b.writeUInt32LE(str(s.animal), 12);
        b.writeUInt32LE(str(s.coat), 16);
        b.writeUInt32LE(str(s.owner), 20);
        b.writeUInt32LE(str(s.family), 24);
        b.writeUInt32LE(str(s.hookFamily), 28);
        b.writeDoubleLE(s.animalScale, 32);
        b.writeUInt32LE(s.clipStart, 40);
        b.writeUInt32LE(s.clipCount, 44);
        b.writeUInt32LE(s.capabilityStart, 48);
        b.writeUInt32LE(s.capabilityCount, 52);
        b.writeUInt32LE(0, 56);
        b.writeUInt32LE(0, 60);
        b.copy(skinsBuf, i * 64);
    }

    // Clip records
    const clipsBuf = Buffer.alloc(clipsOut.length * 32);
    for (let i = 0; i < clipsOut.length; i++) {
        const c = clipsOut[i];
        const b = Buffer.alloc(32);
        b.writeUInt32LE(c.idOffset, 0);
        b.writeUInt32LE(c.contractIndex, 4);
        b.writeUInt32LE(c.frameStart, 8);
        b.writeUInt32LE(c.frameCount, 12);
        b.writeDoubleLE(c.duration, 16);
        b.writeUInt8(c.loop, 24);
        b.writeUInt8(0, 25);
        b.writeUInt16LE(0, 26);
        b.writeUInt32LE(0, 28);
        b.copy(clipsBuf, i * 32);
    }

    // Assembly stats / specs
    const speciesSpecs = { animals: {}, coats: {} };
    for (const skin of skins) {
        const data = skinData.get(skin.key);
        const spec = data.specs;
        if (spec) {
            if (spec.animalName) speciesSpecs.animals[spec.animalName] = spec.animal;
            if (spec.coatName) speciesSpecs.coats[spec.coatName] = spec.coat;
        }
    }
    const specsBuf = Buffer.from(stableStringify(speciesSpecs), 'utf8');

    const framesBuf = Buffer.concat(frameChunks);
    const tailsBuf = Buffer.concat(tailChunks);
    const stringsBuf = strings.encode();

    const sections = [
        { type: SECTION.STRINGS, data: stringsBuf, itemCount: strings.count, stride: 0 },
        { type: SECTION.FRAMES, data: framesBuf, itemCount: frameChunks.length, stride: 296 },
        { type: SECTION.TAILS, data: tailsBuf, itemCount: tailChunks.length, stride: 156 },
        { type: SECTION.SKINS, data: skinsBuf, itemCount: skinsOut.length, stride: 64 },
        { type: SECTION.CLIPS, data: clipsBuf, itemCount: clipsOut.length, stride: 32 },
        { type: SECTION.CONTRACTS, data: contractsBuf, itemCount: contracts.length, stride: 32 },
        { type: SECTION.CAPABILITY_REFS, data: Buffer.alloc(0), itemCount: 0, stride: 4 },
        { type: SECTION.CAPABILITIES, data: Buffer.alloc(0), itemCount: 0, stride: 16 },
        { type: SECTION.HOOK_PROGRAMS, data: Buffer.alloc(0), itemCount: 0, stride: 24 },
        { type: SECTION.HOOK_CODE, data: Buffer.alloc(0), itemCount: 0, stride: 0 },
        { type: SECTION.EVENT_SLOTS, data: Buffer.alloc(0), itemCount: 0, stride: 24 },
        { type: SECTION.EVENT_CANDIDATES, data: Buffer.alloc(0), itemCount: 0, stride: 16 },
        { type: SECTION.SPECS, data: specsBuf, itemCount: specsBuf.length, stride: 0 },
    ];

    const packBuffer = encodePack({ sections });

    return {
        packBuffer,
        strings,
        manifestSkins,
        manifest: null, // filled by converter once pack basename/upstream metadata known
        stats: {
            frames: frameChunks.length,
            tails: tailChunks.length,
            clips: clipsOut.length,
            skins: skinsOut.length,
            contracts: contracts.length,
            uniqueClipSignatures: clipBySig.size,
            specsBytes: specsBuf.length,
        },
        breakdown: sections.map(s => ({
            type: s.type,
            byteLength: s.data.length,
            itemCount: s.itemCount,
            stride: s.stride,
            paddedLength: align8(s.data.length),
        })),
    };
}

module.exports = {
    CONVERTER_NAME,
    CONVERTER_VERSION,
    HOOK_COMPILER_VERSION,
    normF32,
    encodePoseMeta,
    encodeTail,
    clipSignature,
    buildPackModel,
};
