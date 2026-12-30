'use strict';
const crypto = require('node:crypto');
const {
    SECTION, StringTableBuilder, encodePack, encodeCompressedPoolSection, align8, sha256Hex,
} = require('./catpack.cjs');
const { stableStringify } = require('./canonical.cjs');
const { CAPABILITIES } = require('./capabilities.cjs');

const CONVERTER_NAME = 'cc-animal-converter';
const CONVERTER_VERSION = '0.2.0';
const HOOK_COMPILER_VERSION = '0.2.0';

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

function remapHookProgramCode(entry, fullCapIndexToPack) {
    const buf = Buffer.from(entry.codeBase64, 'base64');
    for (let off = 8; off < buf.length; off += 16) {
        const op = buf.readUInt16LE(off);
        if (op !== 0x5f) continue; // CALL_CAP
        const fullIdx = buf.readUInt32LE(off + 4);
        if (!fullCapIndexToPack.has(fullIdx)) {
            throw new Error(`hook program ${entry.name}: CALL_CAP references undeclared capability index ${fullIdx}`);
        }
        buf.writeUInt32LE(fullCapIndexToPack.get(fullIdx), off + 4);
    }
    return buf;
}

function buildPackModel({ skins, contracts, shared, skinData, poolCompression = 'auto' }) {
    if (!['auto', 'always', 'never'].includes(poolCompression)) {
        throw new Error(`invalid poolCompression mode: ${poolCompression}`);
    }
    const strings = new StringTableBuilder();
    const str = v => strings.add(v);
    str('');

    // Global capability registry slice: only capabilities referenced by the
    // selected skins are emitted, in canonical registry order. CALL_CAP
    // operands in compiled hook slices are remapped to this pack-local order.
    const usedCapIds = [];
    for (const cap of CAPABILITIES) {
        if (skins.some(skin => (skinData.get(skin.key)?.capabilities || []).includes(cap.id))) usedCapIds.push(cap.id);
    }
    const fullCapIndexToPack = new Map();
    CAPABILITIES.forEach((cap, fullIdx) => {
        if (usedCapIds.includes(cap.id)) fullCapIndexToPack.set(fullIdx, usedCapIds.indexOf(cap.id));
    });
    const capRegistry = CAPABILITIES.filter(c => usedCapIds.includes(c.id));

    // Gather unique hook programs referenced by selected skins (by family+kind).
    const hookEntries = new Map(); // name -> {entry, code, programHash}
    for (const skin of skins) {
        const data = skinData.get(skin.key);
        if (!data) throw new Error(`no extracted data for skin ${skin.key}`);
        const family = skin.hookFamily;
        for (const kind of data.meta.hooks || []) {
            const entry = data.hooks && data.hooks[kind];
            if (!entry) {
                throw new Error(`skin ${skin.key}: hook program ${family}.${kind} is missing (fail-closed)`);
            }
            const name = `${family}.${kind}`;
            if (hookEntries.has(name)) continue;
            const code = remapHookProgramCode({ ...entry, name }, fullCapIndexToPack);
            hookEntries.set(name, { entry: { ...entry, name }, code, programHash: sha256Hex(code) });
        }
    }
    const hookOrder = [...hookEntries.keys()].sort((a, b) => a.localeCompare(b));

    const frameChunks = [];
    const tailChunks = [];
    const tailIndexByContent = new Map(); // unique tail curve bytes -> tail index
    let tailRefs = 0;
    const clipBySig = new Map(); // sig -> { frameStart, frameCount }
    const clipsOut = []; // per-skin contiguous clip list
    const skinsOut = [];
    const manifestSkins = [];
    const capabilityRefsOut = []; // global refs array of string offsets
    const frameIndexByClipSig = new Map();

    for (const skin of skins) {
        const data = skinData.get(skin.key);
        if (!data) throw new Error(`no extracted data for skin ${skin.key}`);
        const sharedClips = data.classic
            ? shared.clips.filter(c => !c.contract.startsWith('clip.'))
            : shared.clips;
        const allClips = [...sharedClips, ...(data.classic || []), ...data.clips].sort((a, b) => a.kind - b.kind);
        const seenContracts = new Set();
        for (const c of allClips) {
            if (seenContracts.has(c.contract)) throw new Error(`skin ${skin.key}: duplicate contract ${c.contract}`);
            seenContracts.add(c.contract);
        }
        const skinCapabilities = (data.capabilities || []).slice();
        const skinCapStart = capabilityRefsOut.length;
        for (const capId of skinCapabilities) {
            if (!usedCapIds.includes(capId)) throw new Error(`skin ${skin.key}: undeclared capability ${capId}`);
            capabilityRefsOut.push(str(capId));
        }
        const skinHookManifest = [];
        for (const kind of data.meta.hooks || []) {
            const name = `${skin.hookFamily}.${kind}`;
            const hp = hookEntries.get(name);
            if (!hp) throw new Error(`skin ${skin.key}: missing compiled hook ${name}`);
            const entry = hp.entry;
            const manifestHook = {
                name,
                kind,
                mode: entry.mode,
                capabilities: entry.capabilities || [],
                programHash: hp.programHash,
                sourceHash: entry.sourceHash,
                stepLimit: entry.stepLimit,
                instructionCount: entry.instructionCount,
            };
            if (entry.upstreamHash) manifestHook.upstreamHash = entry.upstreamHash;
            skinHookManifest.push(manifestHook);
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
                const frameStart = frameChunks.length;
                for (const frame of clip.frames) {
                    const poseMeta = encodePoseMeta(frame);
                    let tailIndex = -1;
                    if (frame.tail) {
                        const tailBuf = encodeTail(frame.tail);
                        const tailKey = tailBuf.toString('latin1');
                        const existing = tailIndexByContent.get(tailKey);
                        if (existing !== undefined) {
                            tailIndex = existing;
                        } else {
                            tailIndex = tailChunks.length;
                            tailChunks.push(tailBuf);
                            tailIndexByContent.set(tailKey, tailIndex);
                        }
                        tailRefs++;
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
                // Repeated identical clips reuse the existing frame range (including tail indices);
                // identical tail curves are already content-addressed in the TAILS pool.
                for (const frame of clip.frames) {
                    if (frame.tail) tailRefs++;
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
        const skinMetaForHash = {
            key: skin.key,
            coat: skin.coat,
            hookFamily: skin.hookFamily,
            capabilities: skinCapabilities,
            hooks: skinHookManifest,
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
            capabilityStart: skinCapStart,
            capabilityCount: skinCapabilities.length,
        });
        manifestSkins.push({
            key: skin.key,
            coat: skin.coat,
            hookFamily: skin.hookFamily,
            contentHash,
            capabilities: skinCapabilities,
            hooks: skinHookManifest,
            clips: manifestClips,
        });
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

    // Capability refs + registry
    const capRefsBuf = Buffer.alloc(capabilityRefsOut.length * 4);
    for (let i = 0; i < capabilityRefsOut.length; i++) capRefsBuf.writeUInt32LE(capabilityRefsOut[i], i * 4);
    const capabilitiesBuf = Buffer.alloc(capRegistry.length * 16);
    for (let i = 0; i < capRegistry.length; i++) {
        const cap = capRegistry[i];
        const b = Buffer.alloc(16);
        b.writeUInt32LE(str(cap.id), 0);
        b.writeUInt16LE(cap.version, 4);
        b.writeUInt16LE(cap.flags || 0, 6);
        b.writeUInt32LE(0, 8);
        b.writeUInt32LE(0, 12);
        b.copy(capabilitiesBuf, i * 16);
    }

    // Hook programs + bytecode
    const hookProgramsBuf = Buffer.alloc(hookOrder.length * 24);
    const hookCodeChunks = [];
    let hookCodeCursor = 0;
    for (let i = 0; i < hookOrder.length; i++) {
        const name = hookOrder[i];
        const hp = hookEntries.get(name);
        const off = hookCodeCursor;
        hookCodeChunks.push(hp.code);
        hookCodeCursor += hp.code.length;
        const pad = align8(hookCodeCursor) - hookCodeCursor;
        if (pad > 0) { hookCodeChunks.push(Buffer.alloc(pad)); hookCodeCursor += pad; }
        const b = Buffer.alloc(24);
        b.writeUInt32LE(str(hp.entry.name), 0);
        b.writeUInt32LE(str(hp.entry.kind), 4);
        b.writeUInt32LE(off, 8);
        b.writeUInt32LE(hp.code.length, 12);
        b.writeUInt32LE(hp.entry.stepLimit, 16);
        b.writeUInt32LE(0, 20);
        b.copy(hookProgramsBuf, i * 24);
    }
    const hookCodeBuf = Buffer.concat(hookCodeChunks);

    // Assembly stats / specs
    // Per-skin exact specs disambiguate upstream names that collide across
    // projects (e.g. local golden-shaded vs retriever golden animal/coat).
    const speciesSpecs = { animals: {}, coats: {}, skinSpecs: {} };
    for (const skin of skins) {
        const data = skinData.get(skin.key);
        const spec = data.specs;
        if (spec) {
            speciesSpecs.skinSpecs[skin.key] = {
                animalName: spec.animalName,
                coatName: spec.coatName,
                animal: spec.animal,
                coat: spec.coat,
            };
            if (spec.animalName && !(spec.animalName in speciesSpecs.animals)) speciesSpecs.animals[spec.animalName] = spec.animal;
            if (spec.coatName && !(spec.coatName in speciesSpecs.coats)) speciesSpecs.coats[spec.coatName] = spec.coat;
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
        { type: SECTION.CAPABILITY_REFS, data: capRefsBuf, itemCount: capabilityRefsOut.length, stride: 4 },
        { type: SECTION.CAPABILITIES, data: capabilitiesBuf, itemCount: capRegistry.length, stride: 16 },
        { type: SECTION.HOOK_PROGRAMS, data: hookProgramsBuf, itemCount: hookOrder.length, stride: 24 },
        { type: SECTION.HOOK_CODE, data: hookCodeBuf, itemCount: hookCodeBuf.length, stride: 0 },
        { type: SECTION.EVENT_SLOTS, data: Buffer.alloc(0), itemCount: 0, stride: 24 },
        { type: SECTION.EVENT_CANDIDATES, data: Buffer.alloc(0), itemCount: 0, stride: 16 },
        { type: SECTION.SPECS, data: specsBuf, itemCount: specsBuf.length, stride: 0 },
    ];

    let finalSections = sections;
    const densePackBuffer = encodePack({ sections });
    const densePackBytes = densePackBuffer.length;
    const usePoolCompression = poolCompression === 'always'
        || (poolCompression === 'auto' && densePackBytes > 2800000);
    if (usePoolCompression) {
        finalSections = sections.map(s => {
            if (s.type === SECTION.FRAMES) {
                return encodeCompressedPoolSection({
                    type: s.type, raw: s.data, itemCount: s.itemCount, stride: s.stride,
                });
            }
            if (s.type === SECTION.TAILS) {
                return encodeCompressedPoolSection({
                    type: s.type, raw: s.data, itemCount: s.itemCount, stride: s.stride,
                });
            }
            return s;
        });
    }
    const packBuffer = encodePack({ sections: finalSections });

    return {
        packBuffer,
        strings,
        manifestSkins,
        manifest: null, // filled by converter once pack basename/upstream metadata known
        stats: {
            frames: frameChunks.length,
            tails: tailChunks.length,
            tailRefs,
            clips: clipsOut.length,
            skins: skinsOut.length,
            contracts: contracts.length,
            uniqueClipSignatures: clipBySig.size,
            specsBytes: specsBuf.length,
            hookPrograms: hookOrder.length,
            hookCodeBytes: hookCodeBuf.length,
            capabilities: capRegistry.length,
            densePackBytes,
            poolCompression: usePoolCompression ? 'deflate-planar-delta32-byteplane' : 'none',
        },
        breakdown: finalSections.map(s => ({
            type: s.type,
            byteLength: s.data.length,
            uncompressedByteLength: s.uncompressedLength !== undefined ? s.uncompressedLength : s.data.length,
            flags: s.flags || 0,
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
