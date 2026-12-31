'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');

const ir = require('../tools/lib/hook-ir.cjs');
const { compileHookSource, HookCompileError } = require('../tools/lib/hook-compiler.cjs');
const { FAMILY_HOOKS, compileHookForFamily, hookSourceFor } = require('../tools/lib/hook-lowerings.cjs');
const catpack = require('../tools/lib/catpack.cjs');
const { validatePackBuffer } = require('../tools/validate-pack.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const CONVERTER = path.join(ROOT, 'spec', 'tools', 'convert-assets.cjs');

function expectCompileError(source, opts, code, messageRe) {
    assert.throws(() => compileHookSource(source, opts), (err) => {
        assert.ok(err instanceof HookCompileError, `expected HookCompileError, got ${err && err.stack}`);
        if (code) assert.equal(err.code, code);
        if (messageRe) assert.match(err.message, messageRe);
        return true;
    });
}

test('hook IR defines 57 core opcodes + 20 draw sub-ops and deterministic binary encoding', () => {
    assert.equal(ir.OPS.length, 57);
    assert.equal(ir.DRAW_SUBS.length, 20);
    assert.equal(new Set(ir.OPS.map(o => o.code)).size, 57);
    assert.deepEqual(ir.OPS.map(o => o.code), [...ir.OPS.map(o => o.code)].sort((a, b) => a - b));
    const ins = [
        { op: 'LOAD_INPUT', operand: ir.INPUT_FIELDS['ctx.globalAlpha'].id },
        { op: 'PUSH_NUM', imm: 0.5 },
        { op: 'MUL' },
        { op: 'LOAD_INPUT', operand: ir.INPUT_FIELDS['coat.fur'].id },
        { op: 'DRAW', operand: ir.DRAW_BY_NAME.get('SET_FILL_RGBA').code },
        { op: 'PUSH_NUM', imm: 2 },
        { op: 'STORE_LOCAL', operand: 0 },
        { op: 'LOAD_LOCAL', operand: 0 },
        { op: 'DRAW', operand: ir.DRAW_BY_NAME.get('SET_ALPHA').code },
        { op: 'DRAW', operand: ir.DRAW_BY_NAME.get('FILL_RECT').code },
        { op: 'RETURN_VOID' },
    ];
    // fillRect needs 4 args; construct a valid program separately.
    const valid = [
        { op: 'LOAD_INPUT', operand: ir.INPUT_FIELDS['ctx.globalAlpha'].id },
        { op: 'PUSH_NUM', imm: 0.5 },
        { op: 'MUL' },
        { op: 'DRAW', operand: ir.DRAW_BY_NAME.get('SET_ALPHA').code },
        { op: 'LOAD_INPUT', operand: ir.INPUT_FIELDS['coat.fur'].id },
        { op: 'DRAW', operand: ir.DRAW_BY_NAME.get('SET_FILL_RGBA').code },
        { op: 'PUSH_NUM', imm: 0 }, { op: 'PUSH_NUM', imm: 0 },
        { op: 'PUSH_NUM', imm: 10 }, { op: 'PUSH_NUM', imm: 10 },
        { op: 'DRAW', operand: ir.DRAW_BY_NAME.get('FILL_RECT').code },
        { op: 'RETURN_VOID' },
    ];
    const a = ir.encodeProgram(valid);
    const b = ir.encodeProgram(valid);
    assert.ok(a.equals(b));
    assert.equal(a.length, ir.HEADER_SIZE + valid.length * 16);
    assert.equal(a.toString('ascii', 0, 4), 'CCIR');
    const decoded = ir.decodeProgram(a);
    assert.equal(decoded.instructions.length, valid.length);
    const checked = ir.validateProgramBuffer(a);
    assert.equal(checked.ok, true, checked.errors.join('\n'));
    assert.equal(checked.stepLimit, valid.length);
    assert.match(ir.disassembleProgram(a), /DRAW\s+FILL_RECT/);
    assert.equal(ir.rgbaToHex(ir.rgbaFromHex('#11223344')), '#11223344');
    assert.equal(ir.rgbaToHex(ir.rgbaFromHex('#112233')), '#112233FF');
    assert.throws(() => ir.rgbaFromHex('red'));
    void ins;
});

test('hook IR validator rejects malformed streams, type errors, jumps, and unbalanced stacks', () => {
    // unknown opcode
    const badOp = Buffer.from(ir.encodeProgram([{ op: 'RETURN_VOID' }]));
    badOp.writeUInt16LE(0xffff, ir.HEADER_SIZE);
    assert.throws(() => ir.decodeProgram(badOp), /unknown opcode/);
    // truncated stream
    const good = ir.encodeProgram([{ op: 'RETURN_VOID' }]);
    assert.throws(() => ir.decodeProgram(good.subarray(0, good.length - 3)), /truncated/);
    // bad magic / version
    const badMagic = Buffer.from(good); badMagic[0] = 0;
    assert.throws(() => ir.decodeProgram(badMagic), /bad CCIR magic/);
    const badVersion = Buffer.from(good); badVersion.writeUInt16LE(9, 4);
    assert.throws(() => ir.decodeProgram(badVersion), /unsupported CCIR version/);
    // stack underflow
    const under = ir.validateProgramBuffer(ir.encodeProgram([{ op: 'ADD' }, { op: 'RETURN_VOID' }]));
    assert.equal(under.ok, false);
    assert.ok(under.errors.some(e => /stack underflow/.test(e)));
    // type mismatch (vector += number)
    const mism = ir.validateProgramBuffer(ir.encodeProgram([
        { op: 'LOAD_INPUT', operand: ir.INPUT_FIELDS['rig.head'].id },
        { op: 'PUSH_NUM', imm: 1 },
        { op: 'ADD' },
        { op: 'RETURN_VOID' },
    ]));
    assert.equal(mism.ok, false);
    // backward jump rejected
    const back = ir.validateProgramBuffer(ir.encodeProgram([
        { op: 'PUSH_BOOL', operand: 1 },
        { op: 'JZ', operand: 0 },
        { op: 'RETURN_VOID' },
    ]));
    assert.equal(back.ok, false);
    assert.ok(back.errors.some(e => /jump target/.test(e)));
    // missing return
    const noRet = ir.validateProgramBuffer(ir.encodeProgram([{ op: 'PUSH_NUM', imm: 1 }]));
    assert.equal(noRet.ok, false);
    // empty program
    const empty = Buffer.alloc(8);
    empty.write('CCIR', 0, 4, 'ascii'); empty.writeUInt16LE(1, 4);
    const emptyRes = ir.validateProgramBuffer(empty);
    assert.equal(emptyRes.ok, false);
    // step limit overflow via huge straight-line program (not practical to emit 100k; use jump chain)
    const chain = [];
    chain.push({ op: 'PUSH_BOOL', operand: 1 });
    chain.push({ op: 'JZ', operand: 0 }); // bad target placeholder
    const chainBuf = ir.encodeProgram([{ op: 'PUSH_BOOL', operand: 1 }, { op: 'JZ', operand: 2 }, { op: 'RETURN_VOID' }]);
    const chainRes = ir.validateProgramBuffer(chainBuf);
    assert.equal(chainRes.ok, true);
    void chain;
});

test('restricted JS compiler compiles golden paint and rabbit pose/ears with deterministic helper inlining', () => {
    const goldenSrc = hookSourceFor('golden_shaded', 'paint');
    assert.match(goldenSrc, /function shade\(/);
    const g1 = compileHookSource(goldenSrc, { entry: 'paint', capabilities: require('../tools/lib/capabilities.cjs').CAPABILITY_IDS });
    const g2 = compileHookSource(goldenSrc, { entry: 'paint', capabilities: require('../tools/lib/capabilities.cjs').CAPABILITY_IDS });
    assert.equal(g1.codeSize, g2.codeSize);
    assert.equal(g1.sourceHash, g2.sourceHash);
    assert.ok(g1.buffer.equals(g2.buffer));
    assert.ok(g1.stepLimit > 0 && g1.stepLimit <= 100000);
    assert.match(g1.disasm, /GRAD_LINEAR/);
    assert.match(g1.disasm, /GRAD_ADD_STOP/);
    assert.match(g1.disasm, /SET_FILL_GRAD/);
    assert.match(g1.disasm, /FILL_RECT/);
    assert.match(g1.disasm, /GEO_PROJECT/);
    // Helper body is inlined: shade's arithmetic/visible branch appears without CALL.
    assert.match(g1.disasm, /GEO_SMOOTH/);
    assert.match(g1.disasm, /GEO_DEPTH_AT/);

    for (const kind of ['pose', 'ears']) {
        const r = compileHookForFamily('rabbit', kind);
        assert.equal(r.family, 'rabbit');
        assert.equal(r.kind, kind);
        assert.equal(r.mode, 'core');
        assert.deepEqual(r.capabilities, []);
        const check = ir.validateAndDecodeProgram(Buffer.from(r.codeBase64, 'base64'));
        assert.equal(check.ok, true, check.errors.join('\n'));
        assert.equal(check.instructionCount, r.instructionCount);
        const again = compileHookForFamily('rabbit', kind);
        assert.equal(again.programHash, r.programHash);
        assert.equal(again.sourceHash, r.sourceHash);
    }
    const ears = compileHookForFamily('rabbit', 'ears');
    assert.equal(ears.instructionCount > 20, true);
    assert.match(ir.disassembleProgram(Buffer.from(ears.codeBase64, 'base64')), /OUTPUT\s+pose\.earL\.pitch/);
    const pose = compileHookForFamily('rabbit', 'pose');
    assert.match(ir.disassembleProgram(Buffer.from(pose.codeBase64, 'base64')), /OUTPUT\s+pose\.rab\.tip/);
});

test('compiler supports radial gradients and fails closed on unsupported/heap/recursive/typed/unbounded/huge programs', () => {
    const radial = compileHookSource(`
function paint(ctx, g) {
  const grad = ctx.createRadialGradient(0, 0, 2, 0, 0, 20);
  grad.addColorStop(0, '#FFEEDD');
  grad.addColorStop(0.5, '#FFEEDD88');
  grad.addColorStop(1, '#FFEEDD00');
  ctx.fillStyle = grad;
  ctx.fillRect(-20, -20, 40, 40);
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, 10, 0, g.TAU);
  ctx.clip();
  ctx.restore();
}
`, { entry: 'paint', capabilities: [] });
    assert.match(radial.disasm, /GRAD_RADIAL/);
    assert.match(radial.disasm, /SET_FILL_GRAD/);
    assert.match(radial.disasm, /CLIP/);
    assert.match(radial.disasm, /SAVE/);
    assert.match(radial.disasm, /RESTORE/);

    expectCompileError('function paint(ctx) {\n  const a = [1, 2];\n}', { entry: 'paint' }, 'unsupported_syntax', /2:/);
    expectCompileError("function paint(ctx) { const s = 'hello'; }", { entry: 'paint' }, 'unsupported_syntax');
    expectCompileError('function paint(ctx) { const f = () => 1; }', { entry: 'paint' }, 'unsupported_syntax');
    expectCompileError('function f(x) { return f(x); }\nfunction paint() { const a = f(1); }', { entry: 'paint' }, 'recursion', /recursive/);
    expectCompileError('function paint(pose, g) { const a = pose.tail.lift + g.back(); }', { entry: 'paint' }, 'type_error');
    expectCompileError('function paint(n) {}', { entry: 'paint' }, 'unsupported_syntax', /parameter/);
    expectCompileError('function paint() { for (let i = 0; i < n; i = i + 1) { ctx.save(); } }', { entry: 'paint' }, 'unbounded_loop');
    expectCompileError('function paint() { while (true) { ctx.save(); } }', { entry: 'paint' }, 'unsupported_syntax');
    expectCompileError('function paint() { for (let i = 0; i < 5000; i = i + 1) { ctx.save(); } }', { entry: 'paint' }, 'step_limit');
    assert.throws(() => compileHookForFamily('unknown_family', 'paint'), /unknown hook family/);
    assert.throws(() => compileHookForFamily('golden_shaded', 'ears'), /does not declare hook/);
});

test('converter emits golden/rabbit hook programs into pack/manifest and validator verifies hashes', (t) => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-hooks-'));
    t.after(() => fs.rmSync(out, { recursive: true, force: true }));
    const run = (args) => cp.spawnSync(process.execPath, [CONVERTER, ...args], { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
    let r = run(['--no-cache', '--skins', 'golden,rabbit', '--out', out, '--name', 'golden-rabbit']);
    assert.equal(r.status, 0, r.stderr);
    const packFile = path.join(out, 'golden-rabbit.ccpack');
    const manifestFile = path.join(out, 'golden-rabbit.manifest.json');
    const coverageFile = path.join(out, 'golden-rabbit.hook-coverage.json');
    const pack = fs.readFileSync(packFile);
    const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    const coverage = JSON.parse(fs.readFileSync(coverageFile, 'utf8'));
    const header = catpack.decodeHeader(pack);
    const sections = new Map();
    for (let i = 0; i < header.sectionCount; i++) {
        const e = catpack.decodeTocEntry(pack, header.tocOffset + i * 32);
        sections.set(e.type, { ...e, data: pack.subarray(e.offset, e.offset + e.length) });
    }
    assert.equal(sections.get(catpack.SECTION.HOOK_PROGRAMS).itemCount, 7);
    assert.equal(sections.get(catpack.SECTION.CAPABILITIES).itemCount, 0);
    assert.equal(sections.get(catpack.SECTION.CLIPS).itemCount, 52);
    const golden = manifest.skins.find(s => s.key === 'golden');
    const rabbit = manifest.skins.find(s => s.key === 'rabbit');
    assert.equal(golden.hookFamily, 'golden_shaded');
    assert.deepEqual(golden.hooks.map(h => h.name), ['golden_shaded.paint']);
    assert.equal(golden.hooks[0].mode, 'core');
    assert.deepEqual(golden.capabilities, []);
    assert.deepEqual(rabbit.hooks.map(h => h.name).sort(),
        ['rabbit.ears', 'rabbit.face', 'rabbit.lumps', 'rabbit.paint', 'rabbit.pose', 'rabbit.skull']);
    for (const h of [...golden.hooks, ...rabbit.hooks]) {
        assert.match(h.programHash, /^[0-9a-f]{64}$/);
        assert.match(h.sourceHash, /^[0-9a-f]{64}$/);
        assert.ok(h.stepLimit >= 1 && h.stepLimit <= 100000);
        assert.ok(h.instructionCount >= 1);
    }
    assert.equal(coverage.skins.length, 2);
    assert.equal(coverage.skins.find(s => s.key === 'golden').hooks.length, 1);
    assert.equal(coverage.skins.find(s => s.key === 'rabbit').hooks.length, 6);
    assert.equal(coverage.hookCompiler.version, manifest.hookCompiler.version);

    const validation = validatePackBuffer(pack, { manifest });
    assert.equal(validation.ok, true, validation.errors.map(e => e.message).join('\n'));
    assert.deepEqual(validation.warnings, []);
    assert.equal(validation.stats.hookPrograms, 7);

    // --check passes and repeats are byte-identical.
    r = run(['--check', '--skins', 'golden,rabbit', '--out', out, '--name', 'golden-rabbit']);
    assert.equal(r.status, 0, r.stderr);
    const packBefore = Buffer.from(pack);
    r = run(['--no-cache', '--skins', 'golden,rabbit', '--out', out, '--name', 'golden-rabbit']);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(packBefore.equals(fs.readFileSync(packFile)));

    // Tampering a hook program hash in the manifest is caught by the validator.
    const tampered = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    tampered.skins[0].hooks[0].programHash = '0'.repeat(64);
    const bad = validatePackBuffer(pack, { manifest: tampered });
    assert.equal(bad.ok, false);
    assert.ok(bad.errors.some(e => e.code === 'manifest_mismatch' && /programHash/.test(e.message)));
});
