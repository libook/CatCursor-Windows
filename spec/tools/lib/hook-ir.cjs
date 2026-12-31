'use strict';
// Core hook primitive IR: fixed 16-byte instructions, restricted stack typing,
// forward-only control flow (bounded loops are unrolled by the compiler), and
// deterministic binary encoding. Shared by the JS converter and C++ engine.

const MAGIC = 'CCIR';
const VERSION = 1;
const HEADER_SIZE = 8;
const INSN_SIZE = 16;
const MAX_STEP_LIMIT = 100000;

// 57 core opcodes: 10 const/io, 15 scalar, 12 control/bool, 12 vector, 6 geometry,
// 1 DRAW family (20 sub-ops) and 1 CALL_CAP.
const OPS = [
    // const / io (10)
    { code: 0x01, name: 'PUSH_NUM', operand: 'u32', imm: 'f64', pops: [], pushes: ['N'] },
    { code: 0x02, name: 'PUSH_RGBA', operand: 'rgba', imm: 'zero', pops: [], pushes: ['C'] },
    { code: 0x03, name: 'PUSH_BOOL', operand: 'bool', imm: 'zero', pops: [], pushes: ['B'] },
    { code: 0x04, name: 'LOAD_INPUT', operand: 'input', imm: 'zero', pops: [], pushes: ['@input'] },
    { code: 0x05, name: 'LOAD_LOCAL', operand: 'local', imm: 'zero', pops: [], pushes: ['@local'] },
    { code: 0x06, name: 'STORE_LOCAL', operand: 'local', imm: 'zero', pops: ['@local_store'], pushes: [] },
    { code: 0x07, name: 'RETURN_NUM', operand: 'zero', imm: 'zero', pops: ['N'], pushes: [] },
    { code: 0x08, name: 'RETURN_VEC', operand: 'zero', imm: 'zero', pops: ['V'], pushes: [] },
    { code: 0x09, name: 'RETURN_VOID', operand: 'zero', imm: 'zero', pops: [], pushes: [] },
    { code: 0x0a, name: 'OUTPUT', operand: 'output', imm: 'zero', pops: ['@output'], pushes: [] },
    // scalar (15)
    { code: 0x10, name: 'ADD', operand: 'zero', imm: 'zero', pops: ['N', 'N'], pushes: ['N'] },
    { code: 0x11, name: 'SUB', operand: 'zero', imm: 'zero', pops: ['N', 'N'], pushes: ['N'] },
    { code: 0x12, name: 'MUL', operand: 'zero', imm: 'zero', pops: ['N', 'N'], pushes: ['N'] },
    { code: 0x13, name: 'DIV', operand: 'zero', imm: 'zero', pops: ['N', 'N'], pushes: ['N'] },
    { code: 0x14, name: 'MOD', operand: 'zero', imm: 'zero', pops: ['N', 'N'], pushes: ['N'] },
    { code: 0x15, name: 'NEG', operand: 'zero', imm: 'zero', pops: ['N'], pushes: ['N'] },
    { code: 0x16, name: 'ABS', operand: 'zero', imm: 'zero', pops: ['N'], pushes: ['N'] },
    { code: 0x17, name: 'SQRT', operand: 'zero', imm: 'zero', pops: ['N'], pushes: ['N'] },
    { code: 0x18, name: 'SIN', operand: 'zero', imm: 'zero', pops: ['N'], pushes: ['N'] },
    { code: 0x19, name: 'COS', operand: 'zero', imm: 'zero', pops: ['N'], pushes: ['N'] },
    { code: 0x1a, name: 'ATAN2', operand: 'zero', imm: 'zero', pops: ['N', 'N'], pushes: ['N'] },
    { code: 0x1b, name: 'FLOOR', operand: 'zero', imm: 'zero', pops: ['N'], pushes: ['N'] },
    { code: 0x1c, name: 'ROUND', operand: 'zero', imm: 'zero', pops: ['N'], pushes: ['N'] },
    { code: 0x1d, name: 'MIN', operand: 'zero', imm: 'zero', pops: ['N', 'N'], pushes: ['N'] },
    { code: 0x1e, name: 'MAX', operand: 'zero', imm: 'zero', pops: ['N', 'N'], pushes: ['N'] },
    // comparison / bool / control (12)
    { code: 0x20, name: 'LT', operand: 'zero', imm: 'zero', pops: ['N', 'N'], pushes: ['B'] },
    { code: 0x21, name: 'LE', operand: 'zero', imm: 'zero', pops: ['N', 'N'], pushes: ['B'] },
    { code: 0x22, name: 'GT', operand: 'zero', imm: 'zero', pops: ['N', 'N'], pushes: ['B'] },
    { code: 0x23, name: 'GE', operand: 'zero', imm: 'zero', pops: ['N', 'N'], pushes: ['B'] },
    { code: 0x24, name: 'EQ', operand: 'zero', imm: 'zero', pops: ['N', 'N'], pushes: ['B'] },
    { code: 0x25, name: 'NE', operand: 'zero', imm: 'zero', pops: ['N', 'N'], pushes: ['B'] },
    { code: 0x26, name: 'AND', operand: 'zero', imm: 'zero', pops: ['B', 'B'], pushes: ['B'] },
    { code: 0x27, name: 'OR', operand: 'zero', imm: 'zero', pops: ['B', 'B'], pushes: ['B'] },
    { code: 0x28, name: 'NOT', operand: 'zero', imm: 'zero', pops: ['B'], pushes: ['B'] },
    { code: 0x29, name: 'JMP', operand: 'target', imm: 'zero', pops: [], pushes: [] },
    { code: 0x2a, name: 'JZ', operand: 'target', imm: 'zero', pops: ['B'], pushes: [] },
    { code: 0x2b, name: 'JNZ', operand: 'target', imm: 'zero', pops: ['B'], pushes: [] },
    // vector (12)
    { code: 0x30, name: 'MAKE_VEC', operand: 'zero', imm: 'zero', pops: ['N', 'N', 'N'], pushes: ['V'] },
    { code: 0x31, name: 'VEC_X', operand: 'zero', imm: 'zero', pops: ['V'], pushes: ['N'] },
    { code: 0x32, name: 'VEC_Y', operand: 'zero', imm: 'zero', pops: ['V'], pushes: ['N'] },
    { code: 0x33, name: 'VEC_Z', operand: 'zero', imm: 'zero', pops: ['V'], pushes: ['N'] },
    { code: 0x34, name: 'VEC_ADD', operand: 'zero', imm: 'zero', pops: ['V', 'V'], pushes: ['V'] },
    { code: 0x35, name: 'VEC_SUB', operand: 'zero', imm: 'zero', pops: ['V', 'V'], pushes: ['V'] },
    { code: 0x36, name: 'VEC_MUL', operand: 'zero', imm: 'zero', pops: ['V', 'N'], pushes: ['V'] },
    { code: 0x37, name: 'VEC_DOT', operand: 'zero', imm: 'zero', pops: ['V', 'V'], pushes: ['N'] },
    { code: 0x38, name: 'VEC_CROSS', operand: 'zero', imm: 'zero', pops: ['V', 'V'], pushes: ['V'] },
    { code: 0x39, name: 'VEC_LEN', operand: 'zero', imm: 'zero', pops: ['V'], pushes: ['N'] },
    { code: 0x3a, name: 'VEC_NRM', operand: 'zero', imm: 'zero', pops: ['V'], pushes: ['V'] },
    { code: 0x3b, name: 'VEC_LERP', operand: 'zero', imm: 'zero', pops: ['V', 'V', 'N'], pushes: ['V'] },
    // geometry / rig / math bridge (6)
    { code: 0x40, name: 'GEO_PROJECT', operand: 'zero', imm: 'zero', pops: ['V'], pushes: ['V'] },
    { code: 0x41, name: 'GEO_SMOOTH', operand: 'zero', imm: 'zero', pops: ['N', 'N', 'N'], pushes: ['N'] },
    { code: 0x42, name: 'GEO_DEPTH_AT', operand: 'zero', imm: 'zero', pops: ['N', 'N', 'N'], pushes: ['N'] },
    { code: 0x43, name: 'GEO_BACK', operand: 'zero', imm: 'zero', pops: [], pushes: ['V'] },
    { code: 0x44, name: 'GEO_SPINE', operand: 'zero', imm: 'zero', pops: ['N'], pushes: ['V'] },
    { code: 0x45, name: 'GEO_HP', operand: 'zero', imm: 'zero', pops: ['N', 'N', 'N'], pushes: ['V'] },
    // draw family (sub-op in operand low 8 bits, arg count derivable from table)
    { code: 0x50, name: 'DRAW', operand: 'draw', imm: 'zero', pops: ['@draw'], pushes: ['@draw_push'] },
    { code: 0x5f, name: 'CALL_CAP', operand: 'capability', imm: 'zero', pops: [], pushes: [] },
];

const DRAW_SUBS = [
    { code: 0, name: 'SAVE', pops: [], pushes: [] },
    { code: 1, name: 'RESTORE', pops: [], pushes: [] },
    { code: 2, name: 'BEGIN_PATH', pops: [], pushes: [] },
    { code: 3, name: 'CLOSE_PATH', pops: [], pushes: [] },
    { code: 4, name: 'MOVE_TO', pops: ['N', 'N'], pushes: [] },
    { code: 5, name: 'LINE_TO', pops: ['N', 'N'], pushes: [] },
    { code: 6, name: 'QUAD_TO', pops: ['N', 'N', 'N', 'N'], pushes: [] },
    { code: 7, name: 'ARC', pops: ['N', 'N', 'N', 'N', 'N'], pushes: [] },
    { code: 8, name: 'FILL', pops: [], pushes: [] },
    { code: 9, name: 'STROKE', pops: [], pushes: [] },
    { code: 10, name: 'FILL_RECT', pops: ['N', 'N', 'N', 'N'], pushes: [] },
    { code: 11, name: 'CLIP', pops: [], pushes: [] },
    { code: 12, name: 'SET_FILL_RGBA', pops: ['C'], pushes: [] },
    { code: 13, name: 'SET_STROKE_RGBA', pops: ['C'], pushes: [] },
    { code: 14, name: 'SET_LINE_WIDTH', pops: ['N'], pushes: [] },
    { code: 15, name: 'SET_ALPHA', pops: ['N'], pushes: [] },
    { code: 16, name: 'GRAD_LINEAR', pops: ['N', 'N', 'N', 'N'], pushes: ['G'] },
    { code: 17, name: 'GRAD_RADIAL', pops: ['N', 'N', 'N', 'N', 'N', 'N'], pushes: ['G'] },
    { code: 18, name: 'GRAD_ADD_STOP', pops: ['G', 'N', 'C'], pushes: [] },
    { code: 19, name: 'SET_FILL_GRAD', pops: ['G'], pushes: [] },
];

const OP_BY_CODE = new Map(OPS.map(o => [o.code, o]));
const OP_BY_NAME = new Map(OPS.map(o => [o.name, o]));
const DRAW_BY_CODE = new Map(DRAW_SUBS.map(d => [d.code, d]));
const DRAW_BY_NAME = new Map(DRAW_SUBS.map(d => [d.name, d]));
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/;

// Static input table. IDs are stable wire identifiers for LOAD_INPUT.
const INPUT_FIELDS = {};
function addInput(id, type, name) { INPUT_FIELDS[name] = { id, type }; }
let nextInput = 1;
// ctx & coat
addInput(nextInput++, 'N', 'ctx.globalAlpha');
for (const c of ['fur', 'rim', 'light', 'pink', 'nose', 'cream', 'back', 'tip', 'ear', 'stripe', 'eye', 'lid', 'pupil', 'mouth']) {
    addInput(nextInput++, 'C', `coat.${c}`);
}
// rig vectors
for (const v of ['head', 'pelvis', 'chest', 'spine', 'headAxisX', 'headAxisY', 'headAxisZ',
    'legFL.foot', 'legFR.foot', 'legBL.foot', 'legBR.foot',
    'legFL.knee', 'legFR.knee', 'legBL.knee', 'legBR.knee',
    'legFL.paw', 'legFR.paw', 'legBL.paw', 'legBR.paw',
    'earL.tip', 'earR.tip', 'earL.base', 'earR.base', 'tail0', 'tail3', 'tail6', 'tail12']) {
    addInput(nextInput++, 'V', `rig.${v}`);
}
// numeric dims / constants
for (const n of ['skullX', 'skullY', 'skullZ', 'tailN', 'tailLen', 'tailR0', 'tailR1']) {
    addInput(nextInput++, 'N', `g.DIM_${n}`);
}
addInput(nextInput++, 'N', 'g.SE');
addInput(nextInput++, 'N', 'g.CE');
addInput(nextInput++, 'N', 'g.TAU');
addInput(nextInput++, 'N', 'rig.scale');
// pose numeric fields
for (const p of ['root.x', 'root.y', 'root.z', 'root.yaw', 'root.pitch', 'root.roll',
    'head.x', 'head.y', 'head.z', 'head.yaw', 'head.pitch', 'head.roll',
    'pelvis.y', 'chest.y',
    'earL.pitch', 'earL.splay', 'earR.pitch', 'earR.splay',
    'tail.lift', 'tail.side', 'tail.curlUp', 'tail.curlSide', 'tail.wave', 'tail.phase', 'tail.ground',
    'eyes.open',
    'legFL.x', 'legFL.y', 'legFL.z', 'legFL.curl',
    'legFR.x', 'legFR.y', 'legFR.z', 'legFR.curl',
    'legBL.x', 'legBL.y', 'legBL.z', 'legBL.curl',
    'legBR.x', 'legBR.y', 'legBR.z', 'legBR.curl']) {
    addInput(nextInput++, 'N', `pose.${p}`);
}
// animator outputs (numeric)
const OUTPUT_FIELDS = {};
let nextOutput = 1;
for (const name of ['pose.root.x', 'pose.root.y', 'pose.root.z', 'pose.root.yaw', 'pose.root.pitch', 'pose.root.roll',
    'pose.head.x', 'pose.head.y', 'pose.head.z', 'pose.head.yaw', 'pose.head.pitch', 'pose.head.roll',
    'pose.chest.y', 'pose.pelvis.y',
    'pose.earL.pitch', 'pose.earL.splay', 'pose.earR.pitch', 'pose.earR.splay',
    'pose.tail.lift', 'pose.tail.side', 'pose.tail.curlUp', 'pose.tail.curlSide', 'pose.tail.wave', 'pose.tail.phase', 'pose.tail.ground',
    'pose.eyes.open', 'pose.rab.tip', 'pose.rab.nose']) {
    OUTPUT_FIELDS[name] = { id: nextOutput++, type: 'N' };
}

function rgbaFromHex(text) {
    if (!HEX_COLOR_RE.test(text)) throw new Error(`invalid color literal "${text}"`);
    const r = parseInt(text.slice(1, 3), 16);
    const g = parseInt(text.slice(3, 5), 16);
    const b = parseInt(text.slice(5, 7), 16);
    const a = text.length === 9 ? parseInt(text.slice(7, 9), 16) : 255;
    return ((r << 24) | (g << 16) | (b << 8) | a) >>> 0;
}

function rgbaToHex(v) {
    const u = v >>> 0;
    return '#' + [(u >>> 24) & 255, (u >>> 16) & 255, (u >>> 8) & 255, u & 255]
        .map(x => x.toString(16).padStart(2, '0')).join('').toUpperCase();
}

function encodeProgram(instructions) {
    if (!Array.isArray(instructions) || instructions.length === 0) throw new Error('program has no instructions');
    const out = Buffer.alloc(HEADER_SIZE + instructions.length * INSN_SIZE);
    out.write(MAGIC, 0, 4, 'ascii');
    out.writeUInt16LE(VERSION, 4);
    out.writeUInt16LE(0, 6);
    for (let i = 0; i < instructions.length; i++) {
        const ins = instructions[i];
        const def = OP_BY_NAME.get(ins.op);
        if (!def) throw new Error(`unknown op ${ins.op}`);
        const off = HEADER_SIZE + i * INSN_SIZE;
        out.writeUInt16LE(def.code, off);
        out.writeUInt16LE(0, off + 2);
        out.writeUInt32LE((ins.operand || 0) >>> 0, off + 4);
        out.writeDoubleLE(ins.imm === undefined ? 0 : ins.imm, off + 8);
    }
    return out;
}

function decodeProgram(buf) {
    if (buf.length < HEADER_SIZE || buf.toString('ascii', 0, 4) !== MAGIC) throw new Error('bad CCIR magic');
    const version = buf.readUInt16LE(4);
    if (version !== VERSION) throw new Error(`unsupported CCIR version ${version}`);
    if ((buf.length - HEADER_SIZE) % INSN_SIZE !== 0) throw new Error('truncated CCIR instruction stream');
    const instructions = [];
    for (let off = HEADER_SIZE; off < buf.length; off += INSN_SIZE) {
        const code = buf.readUInt16LE(off);
        const def = OP_BY_CODE.get(code);
        if (!def) throw new Error(`unknown opcode 0x${code.toString(16)} at offset ${off}`);
        const operand = buf.readUInt32LE(off + 4);
        const imm = buf.readDoubleLE(off + 8);
        instructions.push({ op: def.name, operand, imm });
    }
    return { version, instructions };
}

function validateProgramBuffer(buf) {
    const errors = [];
    let decoded;
    try { decoded = decodeProgram(buf); } catch (e) { return { ok: false, errors: [e.message] }; }
    const ins = decoded.instructions;
    const n = ins.length;
    if (n === 0) errors.push('empty program');
    const steps = new Array(n + 1).fill(0);
    const stack = [];
    const localTypes = new Map();
    for (let pc = 0; pc < n; pc++) {
        const { op, operand, imm } = ins[pc];
        const def = OP_BY_NAME.get(op);
        if (!def) { errors.push(`unknown op at pc ${pc}`); break; }
        let pops = def.pops;
        let pushes = def.pushes;
        if (op === 'DRAW') {
            const sub = DRAW_BY_CODE.get(operand);
            if (!sub) { errors.push(`pc ${pc}: bad DRAW sub-op ${operand}`); break; }
            pops = sub.pops; pushes = sub.pushes;
        } else if (op === 'LOAD_INPUT') {
            const fld = Object.values(INPUT_FIELDS).find(f => f.id === operand);
            if (!fld) { errors.push(`pc ${pc}: unknown input id ${operand}`); break; }
            pushes = [fld.type];
        } else if (op === 'OUTPUT') {
            const fld = Object.values(OUTPUT_FIELDS).find(f => f.id === operand);
            if (!fld) { errors.push(`pc ${pc}: unknown output id ${operand}`); break; }
            pops = [fld.type];
        }
        // Check + apply pops (note pops listed in push order: first arg pushed first is bottom; pop reverse)
        const need = [];
        for (const p of pops) {
            if (p === '@input' || p === '@output' || p === '@draw' || p === '@draw_push') continue;
            if (p === '@local_store') { need.push(null); continue; }
            need.push(p);
        }
        if (pops[0] === '@local_store') {
            const t = stack.pop();
            if (t === undefined) { errors.push(`pc ${pc}: stack underflow on STORE_LOCAL`); break; }
            const prev = localTypes.get(operand);
            if (prev && prev !== t) errors.push(`pc ${pc}: local ${operand} type changed ${prev}->${t}`);
            localTypes.set(operand, t);
        } else if (op === 'LOAD_LOCAL') {
            const t = localTypes.get(operand);
            if (!t) { errors.push(`pc ${pc}: LOAD_LOCAL ${operand} before store`); break; }
            stack.push(t);
        } else {
            for (let k = need.length - 1; k >= 0; k--) {
                const got = stack.pop();
                if (got === undefined) { errors.push(`pc ${pc} ${op}: stack underflow`); break; }
                if (got !== need[k]) errors.push(`pc ${pc} ${op}: expected ${need[k]} got ${got}`);
            }
            if (errors.length) break;
            for (const p of pushes) {
                if (p === '@draw_push') { /* DRAW pushes handled above already in sub.pushes */ continue; }
                stack.push(p);
            }
        }
        if (op === 'JMP' || op === 'JZ' || op === 'JNZ') {
            if (operand <= pc || operand >= n) errors.push(`pc ${pc}: jump target ${operand} out of forward range`);
            if (stack.length !== 0) errors.push(`pc ${pc}: stack not empty before jump`);
        }
        if ((op === 'RETURN_NUM' || op === 'RETURN_VEC' || op === 'RETURN_VOID') && stack.length !== 0) {
            errors.push(`pc ${pc}: stack not empty at return`);
        }
        if (op === 'CALL_CAP' && operand >= 65535) errors.push(`pc ${pc}: capability index out of range`);
        if (errors.length > 8) break;
    }
    if (!errors.length) {
        const last = ins[n - 1].op;
        if (!(last === 'RETURN_NUM' || last === 'RETURN_VEC' || last === 'RETURN_VOID' || last === 'JMP')) {
            errors.push('program does not terminate with RETURN/JMP');
        }
        if (stack.length !== 0) errors.push(`stack not balanced at end (${stack.join(',')})`);
    }
    // Worst-case dynamic step count over the forward-only CFG.
    for (let pc = n - 1; pc >= 0; pc--) {
        const { op, operand } = ins[pc];
        if (op === 'JMP') steps[pc] = 1 + (steps[operand] || 0);
        else if (op === 'JZ' || op === 'JNZ') steps[pc] = 1 + Math.max(steps[pc + 1] || 0, steps[operand] || 0);
        else if (op === 'RETURN_NUM' || op === 'RETURN_VEC' || op === 'RETURN_VOID') steps[pc] = 1;
        else steps[pc] = 1 + (steps[pc + 1] || 0);
    }
    const stepLimit = steps[0] || 0;
    if (stepLimit > MAX_STEP_LIMIT) errors.push(`step limit ${stepLimit} exceeds ${MAX_STEP_LIMIT}`);
    return { ok: errors.length === 0, errors, stepLimit, instructionCount: n, codeSize: buf.length };
}

function validateAndDecodeProgram(buf) {
    const check = validateProgramBuffer(buf);
    if (!check.ok) return { ...check, instructions: null };
    return { ...check, instructions: decodeProgram(buf).instructions };
}

function disassembleProgram(buf, names = {}) {
    const { instructions } = decodeProgram(buf);
    const lines = [];
    for (let pc = 0; pc < instructions.length; pc++) {
        const ins = instructions[pc];
        let extra = '';
        if (ins.op === 'PUSH_NUM') extra = `${ins.imm}`;
        else if (ins.op === 'PUSH_RGBA') extra = rgbaToHex(ins.operand);
        else if (ins.op === 'PUSH_BOOL') extra = ins.operand ? 'true' : 'false';
        else if (ins.op === 'LOAD_INPUT' || ins.op === 'OUTPUT') {
            const table = ins.op === 'LOAD_INPUT' ? INPUT_FIELDS : OUTPUT_FIELDS;
            const hit = Object.entries(table).find(([, f]) => f.id === ins.operand);
            extra = hit ? hit[0] : `#${ins.operand}`;
        } else if (ins.op === 'DRAW') extra = (DRAW_BY_CODE.get(ins.operand) || { name: '?' }).name;
        else if (ins.op === 'CALL_CAP') extra = names.capabilities ? (names.capabilities[ins.operand] || `cap#${ins.operand}`) : `cap#${ins.operand}`;
        else if (ins.op === 'JMP' || ins.op === 'JZ' || ins.op === 'JNZ') extra = `-> ${ins.operand}`;
        else if (ins.operand) extra = `#${ins.operand}`;
        lines.push(`${String(pc).padStart(4, '0')}: ${ins.op.padEnd(14)} ${extra}`.trimEnd());
    }
    return lines.join('\n');
}

function programHash(buf) {
    return require('node:crypto').createHash('sha256').update(buf).digest('hex');
}

module.exports = {
    MAGIC, VERSION, HEADER_SIZE, INSN_SIZE, MAX_STEP_LIMIT,
    OPS, OP_BY_CODE, OP_BY_NAME, DRAW_SUBS, DRAW_BY_CODE, DRAW_BY_NAME,
    INPUT_FIELDS, OUTPUT_FIELDS, HEX_COLOR_RE,
    rgbaFromHex, rgbaToHex,
    encodeProgram, decodeProgram, validateProgramBuffer, validateAndDecodeProgram,
    disassembleProgram, programHash,
};
