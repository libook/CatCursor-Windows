'use strict';

// Tooling-only JS reference evaluator for CatPack v1 (#27 fixture truth).
// It defines the exact L1 geometry-bridge and hook-command semantics locked by
// the fixture library; it is NOT part of the release runtime. C++/Rust engines
// implement the same contract and are checked against generated L1 vectors.

const cp = require('./catpack.cjs');
const ir = require('./hook-ir.cjs');
const { loadUpstream } = require('./upstream-vm.cjs');

const TAU = Math.PI * 2;
const SIN_E = Math.sin(22 * Math.PI / 180);
const COS_E = Math.cos(22 * Math.PI / 180);
const COAT_FALLBACK = {
    pink: '#F2A79BFF', light: '#FFF3DCFF', cream: '#FFF3DCFF', back: '#C4A486FF', tip: '#927460FF',
    nose: '#17100DFF', stripe: '#00000000', ear: '#56331EFF',
};
const INPUT_BY_ID = new Map(Object.entries(ir.INPUT_FIELDS).map(([n, f]) => [f.id, n]));
const OUTPUT_BY_ID = new Map(Object.entries(ir.OUTPUT_FIELDS).map(([n, f]) => [f.id, n]));

function parseHex(s, fallback = '#000000FF') {
    if (typeof s !== 'string') s = fallback;
    let h = s.replace('#', '');
    if (h.length === 6) h += 'FF';
    if (h.length !== 8) h = fallback.replace('#', '');
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: parseInt(h.slice(6, 8), 16) };
}
function intToHex(v) {
    const h = n => n.toString(16).padStart(2, '0').toUpperCase();
    const u = v >>> 0;
    return '#' + h((u >>> 24) & 255) + h((u >>> 16) & 255) + h((u >>> 8) & 255) + h(u & 255);
}
function rgbaInt(c) { return ((c.r << 24) | (c.g << 16) | (c.b << 8) | c.a) >>> 0; }

function readPack(buf) {
    const header = cp.decodeHeader(buf);
    const sec = new Map();
    for (let i = 0; i < header.sectionCount; i++) {
        const e = cp.decodeTocEntry(buf, header.tocOffset + i * 32);
        const stored = buf.subarray(e.offset, e.offset + e.length);
        const decoded = e.flags === 0 ? stored : cp.decodeSectionData(stored, e).data;
        sec.set(e.type, { ...e, storedLength: e.length, rawLength: decoded.length, data: decoded });
    }
    const st = cp.parseStringTable(sec.get(cp.SECTION.STRINGS).data);
    const smap = new Map(st.entries.map(e => [e.offset, e.value]));
    const str = o => smap.get(o) || '';
    const skins = [];
    const sk = sec.get(cp.SECTION.SKINS);
    for (let i = 0; i < sk.itemCount; i++) {
        const b = sk.data.subarray(i * 64, i * 64 + 64);
        skins.push({
            key: str(b.readUInt32LE(0)), title: str(b.readUInt32LE(4)), rig: str(b.readUInt32LE(8)),
            animal: str(b.readUInt32LE(12)), coat: str(b.readUInt32LE(16)), owner: str(b.readUInt32LE(20)),
            family: str(b.readUInt32LE(24)), hookFamily: str(b.readUInt32LE(28)),
            animalScale: b.readDoubleLE(32), clipStart: b.readUInt32LE(40), clipCount: b.readUInt32LE(44),
            capabilityStart: b.readUInt32LE(48), capabilityCount: b.readUInt32LE(52),
            clips: [], capabilities: [],
        });
    }
    const contracts = [];
    const cs = sec.get(cp.SECTION.CONTRACTS);
    for (let i = 0; i < cs.itemCount; i++) {
        const b = cs.data.subarray(i * 32, i * 32 + 32);
        contracts.push({ id: str(b.readUInt32LE(0)), role: str(b.readUInt32LE(4)), placement: str(b.readUInt32LE(8)), gaitFamily: str(b.readUInt32LE(12)), transition: str(b.readUInt32LE(16)), version: b.readUInt16LE(20) });
    }
    const clips = [];
    const cl = sec.get(cp.SECTION.CLIPS);
    for (let i = 0; i < cl.itemCount; i++) {
        const b = cl.data.subarray(i * 32, i * 32 + 32);
        const contractIndex = b.readUInt32LE(4);
        clips.push({ id: str(b.readUInt32LE(0)), contractIndex, contract: contracts[contractIndex] && contracts[contractIndex].id, frameStart: b.readUInt32LE(8), frameCount: b.readUInt32LE(12), duration: b.readDoubleLE(16), loop: b.readUInt8(24) !== 0 });
    }
    const capRefs = [];
    const cr = sec.get(cp.SECTION.CAPABILITY_REFS);
    for (let i = 0; i < cr.itemCount; i++) capRefs.push(str(cr.data.readUInt32LE(i * 4)));
    const caps = [];
    const capSec = sec.get(cp.SECTION.CAPABILITIES);
    for (let i = 0; i < capSec.itemCount; i++) {
        const b = capSec.data.subarray(i * 16, i * 16 + 16);
        caps.push({ id: str(b.readUInt32LE(0)), version: b.readUInt16LE(4), flags: b.readUInt16LE(6) });
    }
    for (const s of skins) {
        s.clips = clips.slice(s.clipStart, s.clipStart + s.clipCount);
        s.capabilities = capRefs.slice(s.capabilityStart, s.capabilityStart + s.capabilityCount);
    }
    const hookCodeSec = sec.get(cp.SECTION.HOOK_CODE);
    const hookCode = hookCodeSec ? hookCodeSec.data : Buffer.alloc(0);
    const hooks = new Map();
    const hp = sec.get(cp.SECTION.HOOK_PROGRAMS);
    for (let i = 0; hp && i < hp.itemCount; i++) {
        const b = hp.data.subarray(i * 24, i * 24 + 24);
        const name = str(b.readUInt32LE(0));
        const off = b.readUInt32LE(8), len = b.readUInt32LE(12);
        hooks.set(name, { name, kind: str(b.readUInt32LE(4)), code: hookCode.subarray(off, off + len), stepLimit: b.readUInt32LE(16) });
    }
    const eventSlots = [];
    const es = sec.get(cp.SECTION.EVENT_SLOTS);
    for (let i = 0; es && i < es.itemCount; i++) {
        const b = es.data.subarray(i * 24, i * 24 + 24);
        eventSlots.push({ slot: str(b.readUInt32LE(0)), role: str(b.readUInt32LE(4)), candidateStart: b.readUInt32LE(8), candidateCount: b.readUInt32LE(12) });
    }
    const eventCandidates = [];
    const ec = sec.get(cp.SECTION.EVENT_CANDIDATES);
    for (let i = 0; ec && i < ec.itemCount; i++) {
        const b = ec.data.subarray(i * 16, i * 16 + 16);
        eventCandidates.push({ clipId: str(b.readUInt32LE(0)), role: str(b.readUInt32LE(4)), priority: b.readUInt32LE(8) });
    }
    const specsSec = sec.get(cp.SECTION.SPECS);
    const specs = specsSec ? JSON.parse(specsSec.data.toString('utf8')) : { animals: {}, coats: {} };
    return {
        header, sec, skins, contracts, clips, caps, capRefs, hooks,
        frames: sec.get(cp.SECTION.FRAMES), tails: sec.get(cp.SECTION.TAILS),
        eventSlots, eventCandidates, specs, skinByKey: new Map(skins.map(s => [s.key, s])),
    };
}

function frameAt(model, clip, absIndex) {
    if (absIndex < 0 || absIndex >= clip.frameCount) throw new Error(`frame ${absIndex} out of range for ${clip.id}`);
    const f = clip.frameStart + absIndex;
    const b = model.frames.data.subarray(f * 296, f * 296 + 296);
    const pose = [];
    for (let i = 0; i < 73; i++) pose.push(b.readFloatLE(i * 4));
    const tailIndex = b.readInt32LE(292);
    let tail = null;
    if (tailIndex >= 0 && model.tails.data.length >= (tailIndex + 1) * 156) {
        tail = [];
        const tb = model.tails.data.subarray(tailIndex * 156, tailIndex * 156 + 156);
        for (let i = 0; i < 39; i++) tail.push(tb.readFloatLE(i * 4));
    }
    return { pose: pose.slice(0, 70), board: pose[70], height: pose[71], fold: pose[72], tail, tailIndex };
}

// direction = number of sampled yaw directions in the clip (1/8/16); absolute
// frame = yawIndex * (frameCount / direction) + frame.
function resolveFrameIndex(clip, yawIndex, direction, frame) {
    const dirs = Math.max(1, direction | 0);
    if (clip.frameCount % dirs !== 0) throw new Error(`clip ${clip.id}: frameCount ${clip.frameCount} not divisible by direction ${dirs}`);
    const count = clip.frameCount / dirs;
    const yi = yawIndex | 0, fi = frame | 0;
    if (yi < 0 || yi >= dirs) throw new Error(`yawIndex ${yi} out of range 0..${dirs - 1}`);
    if (fi < 0 || fi >= count) throw new Error(`frame ${fi} out of range 0..${count - 1}`);
    return yi * count + fi;
}

function reconstructPose(a) {
    return {
        root: { x: a[0], y: a[1], z: a[2], yaw: a[3], pitch: a[4], roll: a[5], pivotY: a[6], squash: a[7] },
        pelvis: { x: a[8], y: a[9], z: a[10], roll: a[11] },
        chest: { x: a[12], y: a[13], z: a[14], roll: a[15] },
        head: { x: a[16], y: a[17], z: a[18], yaw: a[19], pitch: a[20], roll: a[21] },
        earL: { pitch: a[22], splay: a[23] }, earR: { pitch: a[24], splay: a[25] },
        legFL: { x: a[26], y: a[27], z: a[28], curl: a[29] },
        legFR: { x: a[30], y: a[31], z: a[32], curl: a[33] },
        legBL: { x: a[34], y: a[35], z: a[36], curl: a[37] },
        legBR: { x: a[38], y: a[39], z: a[40], curl: a[41] },
        tail: { lift: a[42], side: a[43], curlUp: a[44], curlSide: a[45], wave: a[46], phase: a[47], ground: a[48] },
        eyes: { open: a[49], lookX: a[50], lookY: a[51], happy: a[52], dizzy: a[53], phase: a[54] },
        mouth: { open: a[55] }, spinner: { alpha: a[56], phase: a[57] }, shadow: { alpha: a[58], scale: a[59] },
        fx: { zzz: a[60], hearts: a[61], stars: a[62], impactL: a[63], impactR: a[64], purr: a[65], meow: a[66], loud: a[67], boil: a[68], phase: a[69] },
    };
}

const v3 = p => ({ x: p && p.x || 0, y: p && p.y || 0, z: p && p.z || 0 });
const project = v => ({ x: v.x, y: v.z * SIN_E - v.y * COS_E, z: v.z * COS_E + v.y * SIN_E });
function smooth(a, b, x) {
    if (a === b) return x < a ? 0 : 1;
    let t = (x - a) / (b - a);
    t = Math.max(0, Math.min(1, t));
    return t * t * (3 - 2 * t);
}
function normalize(v) {
    const l = Math.hypot(v.x, v.y, v.z);
    return l > 1e-12 ? { x: v.x / l, y: v.y / l, z: v.z / l } : { x: 0, y: 0, z: 0 };
}

function buildInputs(model, skin, frame, upstream) {
    const { CatRig, CatPose } = upstream;
    const poseObjRaw = reconstructPose(frame.pose);
    const poseObj = CatPose.make ? CatPose.make(poseObjRaw) : poseObjRaw;
    const prevCoat = CatRig.coat;
    CatRig.coat = skin.coat || skin.key;
    let sk;
    try { sk = CatRig.solve(poseObj); } finally { CatRig.coat = prevCoat; }
    if (frame.tail) {
        for (let i = 0; i < 13; i++) sk['tail' + i] = { x: frame.tail[i * 3], y: frame.tail[i * 3 + 1], z: frame.tail[i * 3 + 2] };
        sk.tail = Array.from({ length: 13 }, (_, i) => sk['tail' + i]);
    }
    const perSkin = model.specs.skinSpecs && model.specs.skinSpecs[skin.key];
    const palette = Object.assign({}, (perSkin ? perSkin.coat : model.specs.coats[skin.coat]) || {});
    for (const [k, v] of Object.entries(COAT_FALLBACK)) if (!palette[k]) palette[k] = v;
    const coat = {};
    for (const k of ['fur', 'rim', 'light', 'pink', 'nose', 'cream', 'back', 'tip', 'ear', 'stripe', 'eye', 'lid', 'pupil', 'mouth']) coat[k] = parseHex(palette[k], COAT_FALLBACK[k] || '#000000FF');
    const animal = (perSkin ? perSkin.animal : null) || model.specs.animals[skin.animal] || model.specs.animals.cat || { dim: {}, scale: 1 };
    const dim = animal.dim || {};
    const inputs = {
        ctx: { globalAlpha: 1 }, coat,
        rig: {
            head: v3(sk.head), pelvis: v3(sk.pelvis), spine: v3(sk.spine), chest: v3(sk.chest),
            headAxisX: v3(sk.headAxes && sk.headAxes.x), headAxisY: v3(sk.headAxes && sk.headAxes.y), headAxisZ: v3(sk.headAxes && sk.headAxes.z),
            legFL: { foot: v3(sk.legFL.foot), knee: v3(sk.legFL.knee), paw: v3(sk.legFL.paw) },
            legFR: { foot: v3(sk.legFR.foot), knee: v3(sk.legFR.knee), paw: v3(sk.legFR.paw) },
            legBL: { foot: v3(sk.legBL.foot), knee: v3(sk.legBL.knee), paw: v3(sk.legBL.paw) },
            legBR: { foot: v3(sk.legBR.foot), knee: v3(sk.legBR.knee), paw: v3(sk.legBR.paw) },
            earL: { tip: v3(sk.earL.tip), base: v3(sk.earL.base) }, earR: { tip: v3(sk.earR.tip), base: v3(sk.earR.base) },
            tail0: v3(sk.tail0), tail3: v3(sk.tail3), tail6: v3(sk.tail6), tail12: v3(sk.tail12), scale: skin.animalScale || 1,
        },
        g: {
            TAU, SE: SIN_E, CE: COS_E, DIM: dim, DIM_skullX: dim.skull ? dim.skull[0] : 26, DIM_skullY: dim.skull ? dim.skull[1] : 20,
            DIM_skullZ: dim.skull ? dim.skull[2] : 21.5, DIM_tailN: dim.tailN || 12, DIM_tailLen: dim.tailLen || 52,
            DIM_tailR0: dim.tailR0 || 4.5, DIM_tailR1: dim.tailR1 || 1.7,
        },
        pose: {
            root: { x: frame.pose[0], y: frame.pose[1], z: frame.pose[2], yaw: frame.pose[3], pitch: frame.pose[4], roll: frame.pose[5] },
            head: { x: frame.pose[16], y: frame.pose[17], z: frame.pose[18], yaw: frame.pose[19], pitch: frame.pose[20], roll: frame.pose[21] },
            pelvis: { y: frame.pose[9] }, chest: { y: frame.pose[13] },
            earL: { pitch: frame.pose[22], splay: frame.pose[23] }, earR: { pitch: frame.pose[24], splay: frame.pose[25] },
            tail: { lift: frame.pose[42], side: frame.pose[43], curlUp: frame.pose[44], curlSide: frame.pose[45], wave: frame.pose[46], phase: frame.pose[47], ground: frame.pose[48] },
            eyes: { open: frame.pose[49] },
            legFL: { x: frame.pose[26], y: frame.pose[27], z: frame.pose[28], curl: frame.pose[29] },
            legFR: { x: frame.pose[30], y: frame.pose[31], z: frame.pose[32], curl: frame.pose[33] },
            legBL: { x: frame.pose[34], y: frame.pose[35], z: frame.pose[36], curl: frame.pose[37] },
            legBR: { x: frame.pose[38], y: frame.pose[39], z: frame.pose[40], curl: frame.pose[41] },
        },
        sk, animal,
    };
    return inputs;
}

function inputField(inputs, name) {
    const [a, b, c] = name.split('.');
    if (a === 'ctx') return inputs.ctx[b];
    if (a === 'coat') return rgbaInt(inputs.coat[b]);
    if (a === 'rig') {
        if (b === 'scale') return inputs.rig.scale;
        if (b.startsWith('leg') || b.startsWith('ear')) return inputs.rig[b][c];
        return inputs.rig[b];
    }
    if (a === 'g') {
        if (b === 'DIM') return inputs.g.DIM[c];
        return inputs.g[b];
    }
    if (a === 'pose') return inputs.pose[b][c];
    throw new Error('unknown input ' + name);
}

function runProgram(program, inputs, ctx) {
    const code = ir.decodeProgram(program.code).instructions;
    const stack = [], locals = new Map(), grads = [];
    const outputs = {};
    let hops = 0, curPc = -1, curOp = '';
    const pop = () => { if (!stack.length) throw new Error('stack underflow'); return stack.pop(); };
    const num = v => { if (typeof v !== 'number') throw new Error(`expected number at pc=${curPc} op=${curOp} got ${typeof v}`); return v; };
    for (let pc = 0; pc < code.length; pc++) {
        if (++hops > program.stepLimit) throw new Error('step limit exceeded');
        const ins = code[pc], op = ins.op;
        curPc = pc; curOp = op;
        const bin = fn => { const b = num(pop()), a = num(pop()); stack.push(fn(a, b)); };
        const cmp = fn => { const b = num(pop()), a = num(pop()); stack.push(fn(a, b)); };        switch (op) {
            case 'PUSH_NUM': stack.push(ins.imm); break;
            case 'PUSH_RGBA': stack.push(ins.operand >>> 0); break;
            case 'PUSH_BOOL': stack.push(!!(ins.operand & 255)); break;
            case 'LOAD_INPUT': stack.push(inputField(inputs, INPUT_BY_ID.get(ins.operand))); break;
            case 'LOAD_LOCAL': stack.push(locals.get(ins.operand)); break;
            case 'STORE_LOCAL': locals.set(ins.operand, pop()); break;
            case 'RETURN_NUM': case 'RETURN_VEC': { const v = pop(); return { outputs }; }
            case 'RETURN_VOID': return { outputs };
            case 'OUTPUT': outputs[OUTPUT_BY_ID.get(ins.operand)] = num(pop()); break;
            case 'ADD': bin((a, b) => a + b); break;
            case 'SUB': bin((a, b) => a - b); break;
            case 'MUL': bin((a, b) => a * b); break;
            case 'DIV': bin((a, b) => a / b); break;
            case 'MOD': bin((a, b) => a % b); break;
            case 'NEG': stack.push(-num(pop())); break;
            case 'ABS': stack.push(Math.abs(num(pop()))); break;
            case 'SQRT': stack.push(Math.sqrt(num(pop()))); break;
            case 'FLOOR': stack.push(Math.floor(num(pop()))); break;
            case 'ROUND': stack.push(Math.round(num(pop()))); break;
            case 'SIN': stack.push(Math.sin(num(pop()))); break;
            case 'COS': stack.push(Math.cos(num(pop()))); break;
            case 'ATAN2': { const b = num(pop()), a = num(pop()); stack.push(Math.atan2(a, b)); break; }
            case 'MIN': bin((a, b) => Math.min(a, b)); break;
            case 'MAX': bin((a, b) => Math.max(a, b)); break;
            case 'LT': cmp((a, b) => a < b); break;
            case 'LE': cmp((a, b) => a <= b); break;
            case 'GT': cmp((a, b) => a > b); break;
            case 'GE': cmp((a, b) => a >= b); break;
            case 'EQ': cmp((a, b) => a === b); break;
            case 'NE': cmp((a, b) => a !== b); break;
            case 'AND': { const b = !!pop(), a = !!pop(); stack.push(a && b); break; }
            case 'OR': { const b = !!pop(), a = !!pop(); stack.push(a || b); break; }
            case 'NOT': stack.push(!pop()); break;
            case 'JMP': pc = ins.operand - 1; break;
            case 'JZ': if (!pop()) pc = ins.operand - 1; break;
            case 'JNZ': if (pop()) pc = ins.operand - 1; break;
            case 'MAKE_VEC': { const z = num(pop()), y = num(pop()), x = num(pop()); stack.push({ x, y, z }); break; }
            case 'VEC_X': stack.push(pop().x); break;
            case 'VEC_Y': stack.push(pop().y); break;
            case 'VEC_Z': stack.push(pop().z); break;
            case 'VEC_ADD': { const b = pop(), a = pop(); stack.push({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z }); break; }
            case 'VEC_SUB': { const b = pop(), a = pop(); stack.push({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }); break; }
            case 'VEC_MUL': { const s = num(pop()), a = pop(); stack.push({ x: a.x * s, y: a.y * s, z: a.z * s }); break; }
            case 'VEC_DOT': { const b = pop(), a = pop(); stack.push(a.x * b.x + a.y * b.y + a.z * b.z); break; }
            case 'VEC_CROSS': { const b = pop(), a = pop(); stack.push({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x }); break; }
            case 'VEC_LEN': { const a = pop(); stack.push(Math.hypot(a.x, a.y, a.z)); break; }
            case 'VEC_NRM': stack.push(normalize(pop())); break;
            case 'VEC_LERP': { const t = num(pop()), b = pop(), a = pop(); stack.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t }); break; }
            case 'GEO_PROJECT': stack.push(project(pop())); break;
            case 'GEO_SMOOTH': { const x = num(pop()), b = num(pop()), a = num(pop()); stack.push(smooth(a, b, x)); break; }
            case 'GEO_DEPTH_AT': { pop(); pop(); pop(); stack.push(0); break; }
            case 'GEO_BACK': stack.push(normalize({ x: inputs.rig.tail0.x - inputs.rig.chest.x, y: inputs.rig.tail0.y - inputs.rig.chest.y, z: inputs.rig.tail0.z - inputs.rig.chest.z })); break;
            case 'GEO_SPINE': { pop(); stack.push(inputs.rig.spine); break; }
            case 'GEO_HP': { const z = num(pop()), y = num(pop()), x = num(pop()); const h = inputs.rig.head; stack.push({ x: h.x + x, y: h.y + y, z: h.z + z }); break; }
            case 'DRAW': draw(ins.operand, stack, ctx, grads); break;
            case 'CALL_CAP': {
                const pcap = ctx.packCaps[ins.operand];
                const id = pcap ? pcap.id : null;
                if (id && ctx.skin.capabilities.includes(id) && (ctx.enabledCapabilities === null || ctx.enabledCapabilities.has(id))) {
                    ctx.commands.push({ op: 'capability', capability: id });
                } else {
                    ctx.skippedCapabilities.add(id || `unknown#${ins.operand}`);
                }
                break;
            }
            default: throw new Error('ref-eval unsupported op ' + op);
        }
    }
    throw new Error('program fell off end');
}

function draw(subCode, stack, ctx, grads) {
    const sub = subCode & 0xff;
    const def = ir.DRAW_BY_CODE.get(sub);
    if (!def) throw new Error('bad DRAW sub-op ' + subCode);
    const name = def.name;
    const pop = () => stack.pop();
    const num = () => { const v = stack.pop(); if (typeof v !== 'number') throw new Error(name + ' expects N'); return v; };
    const st = ctx.state, cmds = ctx.commands;
    switch (name) {
        case 'SAVE': st.stack.push({ fill: st.fill, stroke: st.stroke, alpha: st.alpha, lw: st.lw, fillGrad: st.fillGrad }); cmds.push({ op: 'save' }); break;
        case 'RESTORE': { const s = st.stack.pop(); if (!s) throw new Error('restore underflow'); st.fill = s.fill; st.stroke = s.stroke; st.alpha = s.alpha; st.lw = s.lw; st.fillGrad = s.fillGrad; cmds.push({ op: 'restore' }); break; }
        case 'BEGIN_PATH': cmds.push({ op: 'begin_path' }); break;
        case 'CLOSE_PATH': cmds.push({ op: 'close_path' }); break;
        case 'MOVE_TO': { const y = num(), x = num(); cmds.push({ op: 'move_to', x, y }); break; }
        case 'LINE_TO': { const y = num(), x = num(); cmds.push({ op: 'line_to', x, y }); break; }
        case 'QUAD_TO': { const y = num(), x = num(), cy = num(), cx = num(); cmds.push({ op: 'quad_to', cx, cy, x, y }); break; }
        case 'ARC': { const a1 = num(), a0 = num(), r = num(), y = num(), x = num(); cmds.push({ op: 'arc', x, y, radius: r, startAngle: a0, endAngle: a1, counterclockwise: false }); break; }
        case 'FILL': { const paint = st.fillGrad ? { gradient: st.fillGrad } : { color: st.fill }; cmds.push({ op: 'fill', ...paint, alpha: st.alpha }); break; }
        case 'STROKE': cmds.push({ op: 'stroke', color: st.stroke, alpha: st.alpha, lineWidth: st.lw }); break;
        case 'FILL_RECT': { const h = num(), w = num(), y = num(), x = num(); const paint = st.fillGrad ? { gradient: st.fillGrad } : { color: st.fill }; cmds.push({ op: 'fill_rect', x, y, width: w, height: h, ...paint, alpha: st.alpha }); break; }
        case 'CLIP': cmds.push({ op: 'clip' }); break;
        case 'SET_FILL_RGBA': { st.fill = intToHex(pop()); st.fillGrad = null; cmds.push({ op: 'set_fill', color: st.fill }); break; }
        case 'SET_STROKE_RGBA': { st.stroke = intToHex(pop()); cmds.push({ op: 'set_stroke', color: st.stroke }); break; }
        case 'SET_LINE_WIDTH': st.lw = num(); cmds.push({ op: 'set_line_width', width: st.lw }); break;
        case 'SET_ALPHA': st.alpha = Math.max(0, Math.min(1, num())); cmds.push({ op: 'set_alpha', alpha: st.alpha }); break;
        case 'GRAD_LINEAR': { const y1 = num(), x1 = num(), y0 = num(), x0 = num(); const g = { type: 'linear', x0, y0, x1, y1, stops: [] }; grads.push(g); stack.push(g); break; }
        case 'GRAD_RADIAL': { const r1 = num(), y1 = num(), x1 = num(), r0 = num(), y0 = num(), x0 = num(); const g = { type: 'radial', x0, y0, r0, x1, y1, r1, stops: [] }; grads.push(g); stack.push(g); break; }
        case 'GRAD_ADD_STOP': { const c = pop(); const t = num(); const g = pop(); if (!g || !g.stops) throw new Error('grad add stop without grad'); g.stops.push({ offset: Math.max(0, Math.min(1, t)), color: intToHex(c) }); break; }
        case 'SET_FILL_GRAD': { const g = pop(); if (!g || !g.stops) throw new Error('set fill grad without grad'); st.fillGrad = JSON.parse(JSON.stringify(g)); cmds.push({ op: 'set_fill_gradient', gradient: st.fillGrad }); break; }
        default: throw new Error('unhandled DRAW ' + name);
    }
}

function resolveEventSlot(model, skin, slotName) {
    const slot = model.eventSlots.find(s => s.slot === slotName);
    if (!slot) return null;
    const cands = model.eventCandidates.slice(slot.candidateStart, slot.candidateStart + slot.candidateCount);
    for (let idx = 0; idx < cands.length; idx++) {
        const c = cands[idx];
        if (c.role !== slot.role) continue;
        const clip = skin.clips.find(cl => cl.id === c.clipId || cl.contract === c.clipId);
        if (!clip) continue;
        return { slot: slot.slot, role: c.role, clipId: clip.id, candidateIndex: slot.candidateStart + idx, priority: c.priority };
    }
    return null;
}

function evalRequest(model, manifest, req, opts = {}) {
    const upstream = opts.upstream || loadUpstream(process.cwd());
    const skin = model.skinByKey.get(req.skinKey);
    if (!skin) throw new Error(`unknown skin ${req.skinKey}`);
    const clip = skin.clips.find(c => c.contract === req.clipId) || skin.clips.find(c => c.id === req.clipId);
    if (!clip) throw new Error(`clip ${req.clipId} not found for skin ${req.skinKey}`);
    const yawIndex = req.yawIndex === undefined ? 0 : req.yawIndex;
    const direction = req.direction === undefined ? 1 : req.direction;
    const frameNo = req.frame === undefined ? 0 : req.frame;
    const abs = resolveFrameIndex(clip, yawIndex, direction, frameNo);
    const frame = frameAt(model, clip, abs);
    const inputs = buildInputs(model, skin, frame, upstream);
    const enabled = Array.isArray(req.useCapabilities)
        ? new Set(req.useCapabilities.filter(id => model.caps.some(c => c.id === id))) : null;
    const ctx = {
        skin, packCaps: model.caps.map(c => ({ id: c.id })), commands: [],
        state: { fill: '#000000FF', stroke: '#000000FF', alpha: 1, lw: 1, stack: [], fillGrad: null },
        skippedCapabilities: new Set(), enabledCapabilities: enabled,
    };
    const ms = manifest && manifest.skins ? manifest.skins.find(s => s.key === skin.key) : null;
    let hookEntries = ms ? ms.hooks : null;
    if (!hookEntries) {
        // Fallback: prefix by hookFamily; order by canonical kind order.
        const kinds = ['face', 'faceUnder', 'ears', 'skull', 'paint', 'pose', 'lumps', 'tailPaint', 'tailShape', 'tailRadius'];
        hookEntries = [...model.hooks.values()].filter(h => h.name.startsWith(skin.hookFamily + '.'))
            .sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind)).map(h => ({ name: h.name }));
    }
    const hookOutputs = {};
    for (const h of hookEntries) {
        const prog = model.hooks.get(h.name);
        if (!prog) throw new Error(`hook program ${h.name} missing`);
        const r = runProgram(prog, inputs, ctx);
        if (Object.keys(r.outputs).length) hookOutputs[h.name] = r.outputs;
    }
    const sk = inputs.sk;
    const skeleton = {
        root: v3(sk.root), pelvis: v3(sk.pelvis), spine: v3(sk.spine), chest: v3(sk.chest), head: v3(sk.head),
        earL: { base: v3(sk.earL.base), tip: v3(sk.earL.tip) }, earR: { base: v3(sk.earR.base), tip: v3(sk.earR.tip) },
        legFL: { knee: v3(sk.legFL.knee), paw: v3(sk.legFL.paw), foot: v3(sk.legFL.foot) },
        legFR: { knee: v3(sk.legFR.knee), paw: v3(sk.legFR.paw), foot: v3(sk.legFR.foot) },
        legBL: { knee: v3(sk.legBL.knee), paw: v3(sk.legBL.paw), foot: v3(sk.legBL.foot) },
        legBR: { knee: v3(sk.legBR.knee), paw: v3(sk.legBR.paw), foot: v3(sk.legBR.foot) },
        tail: { t0: v3(sk.tail[0]), t3: v3(sk.tail[3]), t6: v3(sk.tail[6]), t12: v3(sk.tail[12]) },
        headAxisX: v3(sk.headAxes.x), headAxisY: v3(sk.headAxes.y), headAxisZ: v3(sk.headAxes.z),
    };
    const result = {
        skinKey: skin.key, clipId: req.clipId, yawIndex, direction, frame: frameNo,
        pose: frame.pose.slice(), skeleton,
        geometry: {
            width: 600, height: 600, anchor: [300, 300], scale: 2 * (skin.animalScale || 1), elevationDeg: 22,
            frame: { board: frame.board, height: frame.height, fold: frame.fold },
        },
        drawCommands: ctx.commands,
    };
    if (Object.keys(hookOutputs).length) result.hookOutputs = hookOutputs;
    if (req.eventSlot) result.selectedSlot = resolveEventSlot(model, skin, req.eventSlot);
    return {
        result,
        skippedCapabilities: [...ctx.skippedCapabilities],
        warnings: [...ctx.skippedCapabilities].map(capability => ({ code: 'capability_skipped', capability })),
    };
}

function sha256(buf) { return require('node:crypto').createHash('sha256').update(buf).digest('hex'); }

module.exports = { readPack, frameAt, resolveFrameIndex, reconstructPose, buildInputs, runProgram, evalRequest, resolveEventSlot, parseHex, intToHex, sha256, project, smooth, TAU };
