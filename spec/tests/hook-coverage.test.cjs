'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');

const { FAMILY_HOOKS, compileHookForFamily } = require('../tools/lib/hook-lowerings.cjs');
const { CAPABILITY_IDS, CAPABILITY_BY_ID } = require('../tools/lib/capabilities.cjs');
const { buildHookPrograms, resolveSkinMeta } = require('../tools/lib/extract-clips.cjs');
const { validateProgramBuffer } = require('../tools/lib/hook-ir.cjs');
const catpack = require('../tools/lib/catpack.cjs');
const { validatePackBuffer } = require('../tools/validate-pack.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const CONVERTER = path.join(ROOT, 'spec', 'tools', 'convert-assets.cjs');
const EXPECTED_CAPS = {
    black: [],
    orange: [],
    calico: ['cc.raster.coat-calico.v1'],
    golden: [],
    panda: ['cc.raster.coat-mask.v1'],
    maodie: ['cc.raster.coat-mask.v1'],
    dog: ['cc.vector.canine-paint.v1'],
    pug: ['cc.vector.canine-paint.v1'],
    dachshund: ['cc.vector.canine-paint.v1'],
    retriever: ['cc.raster.fur-shade.v1'],
    hamster: [],
    rabbit: [],
    silver: ['cc.raster.leg-shade.v1', 'cc.raster.ear-lining.v1', 'cc.raster.tail-material.v1'],
    devon: ['cc.raster.leg-shade.v1', 'cc.raster.ear-lining.v1'],
    longhair: ['cc.raster.leg-shade.v1', 'cc.raster.ear-lining.v1'],
};

test('all 11 hook-bearing families compile deterministically to core programs or registered capabilities', () => {
    let total = 0;
    const familyNames = Object.keys(FAMILY_HOOKS);
    assert.equal(familyNames.length, 12); // standard + 11 hook-bearing families
    assert.deepEqual(FAMILY_HOOKS.standard, []);
    for (const family of familyNames) {
        for (const kind of FAMILY_HOOKS[family]) {
            total += 1;
            const a = compileHookForFamily(family, kind);
            const b = compileHookForFamily(family, kind);
            assert.equal(a.name, `${family}.${kind}`);
            assert.equal(a.sourceHash, b.sourceHash);
            assert.equal(a.programHash, b.programHash);
            assert.equal(a.codeBase64, b.codeBase64);
            assert.equal(a.stepLimit, b.stepLimit);
            assert.ok(a.stepLimit >= 1 && a.stepLimit <= 100000);
            const check = validateProgramBuffer(Buffer.from(a.codeBase64, 'base64'));
            assert.equal(check.ok, true, `${family}.${kind}: ${check.errors.join('; ')}`);
            assert.equal(check.instructionCount, a.instructionCount);
            for (const cap of a.capabilities) assert.ok(CAPABILITY_BY_ID.has(cap), `${family}.${kind}: unregistered ${cap}`);
            if (kind !== 'paint') {
                if (family === 'silver' && kind === 'tailPaint') {
                    assert.equal(a.mode, 'capability:cc.raster.tail-material.v1');
                    assert.deepEqual(a.capabilities, ['cc.raster.tail-material.v1']);
                } else {
                    assert.equal(a.mode, 'core', `${family}.${kind} must be core primitives, got ${a.mode}`);
                    assert.deepEqual(a.capabilities, []);
                }
            } else {
                const allowed = new Set(['core', 'core+capability', ...CAPABILITY_IDS.map(id => `capability:${id}`)]);
                assert.ok(allowed.has(a.mode), `${family}.${kind}: unexpected mode ${a.mode}`);
                assert.deepEqual([...a.capabilities].sort(), [...a.capabilities].sort());
                if (a.mode === 'core') assert.deepEqual(a.capabilities, []);
                else assert.ok(a.capabilities.length > 0);
            }
        }
    }
    assert.equal(total, 45);
    // Dog/pug/dachshund vector paint is explicitly mapped to the registered vector capability.
    const caninePaint = compileHookForFamily('canine', 'paint');
    assert.equal(caninePaint.mode, 'capability:cc.vector.canine-paint.v1');
    assert.deepEqual(caninePaint.capabilities, ['cc.vector.canine-paint.v1']);
    assert.match(CAPABILITY_BY_ID.get('cc.vector.canine-paint.v1').description, /helper stack/);
    // Core+capability paint (silver/devon/longhair) keeps core drawing plus in-paint capability calls.
    for (const family of ['silver', 'devon', 'longhair']) {
        const p = compileHookForFamily(family, 'paint');
        assert.equal(p.mode, 'core+capability');
        assert.deepEqual(p.capabilities, ['cc.raster.leg-shade.v1', 'cc.raster.ear-lining.v1']);
    }
});

test('unregistered hook families and undeclared upstream hooks fail closed with diagnostics', () => {
    const fakeUpstream = { CatRig: { ANIMALS: {} } };
    assert.throws(
        () => buildHookPrograms(fakeUpstream, { key: 'bad', animal: 'cat' }, { family: 'unknown_family', owner: 'cat', hooks: ['paint'] }),
        (err) => {
            assert.equal(err.failClosed, true);
            assert.match(err.message, /hook compile failed: animal=cat skin=bad family=unknown_family hook=paint owner=cat upstreamHash=none/);
            assert.match(err.message, /code=unknown_family/);
            return true;
        },
    );
    const upstream = {
        CatRig: {
            ANIMALS: { cat: { paint() {}, ears() {} } },
            COATS: { gold: { animal: 'cat' } },
        },
    };
    assert.throws(
        () => resolveSkinMeta(upstream, { key: 'golden', animal: 'cat', rig: 'local', coat: 'gold' }),
        /upstream hooks \[ears\] not declared by hook family "golden_shaded" \(fail-closed\)/,
    );
    // A family can also reject an unsupported kind.
    assert.throws(() => buildHookPrograms(upstream, { key: 'golden', animal: 'cat' }, { family: 'golden_shaded', owner: 'cat', hooks: ['ears'] }),
        (err) => err.failClosed === true && /code=unregistered_hook/.test(err.message));
});

test('all 15 skins build one valid pack with complete hook metadata, capabilities, and family coverage report', (t) => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-allhooks-'));
    t.after(() => fs.rmSync(out, { recursive: true, force: true }));
    const run = (args) => cp.spawnSync(process.execPath, [CONVERTER, ...args], { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
    let r = run(['--no-cache', '--skins', 'all', '--out', out, '--name', 'all-skins']);
    assert.equal(r.status, 0, r.stderr);
    const pack = fs.readFileSync(path.join(out, 'all-skins.ccpack'));
    const manifest = JSON.parse(fs.readFileSync(path.join(out, 'all-skins.manifest.json'), 'utf8'));
    const coverage = JSON.parse(fs.readFileSync(path.join(out, 'all-skins.hook-coverage.json'), 'utf8'));
    assert.equal(manifest.skins.length, 15);
    assert.deepEqual(manifest.skins.map(s => s.key),
        ['black', 'orange', 'calico', 'golden', 'panda', 'maodie', 'dog', 'pug', 'dachshund', 'retriever', 'hamster', 'rabbit', 'silver', 'devon', 'longhair']);
    for (const s of manifest.skins) {
        assert.deepEqual(s.capabilities, EXPECTED_CAPS[s.key], `skin ${s.key} capabilities`);
        for (const cap of s.capabilities) assert.ok(CAPABILITY_BY_ID.has(cap));
        for (const h of s.hooks || []) {
            assert.ok(h.programHash && h.sourceHash && h.stepLimit >= 1 && h.instructionCount >= 1);
            assert.ok(Array.isArray(h.capabilities));
        }
        if (s.key === 'black' || s.key === 'orange') {
            assert.equal(s.hooks.length, 0);
            assert.equal(s.clips.length, 39);
        } else if (s.key === 'silver') {
            assert.equal(s.clips.length, 54);
        } else if (s.key === 'devon') {
            assert.equal(s.clips.length, 48);
        } else if (s.key === 'longhair') {
            assert.equal(s.clips.length, 53);
        } else {
            assert.equal(s.clips.length, 26);
        }
    }
    assert.deepEqual(manifest.skins.find(s => s.key === 'dog').hooks.map(h => `${h.kind}:${h.mode}`),
        ['pose:core', 'ears:core', 'skull:core', 'paint:capability:cc.vector.canine-paint.v1']);
    assert.deepEqual(manifest.skins.find(s => s.key === 'golden').hooks.map(h => `${h.kind}:${h.mode}`), ['paint:core']);
    assert.deepEqual(manifest.skins.find(s => s.key === 'rabbit').hooks.map(h => h.mode), ['core', 'core', 'core', 'core', 'core', 'core']);
    assert.deepEqual(manifest.skins.find(s => s.key === 'devon').hooks.find(h => h.kind === 'paint').capabilities,
        ['cc.raster.leg-shade.v1', 'cc.raster.ear-lining.v1']);

    const validation = validatePackBuffer(pack, { manifest });
    assert.equal(validation.ok, true, validation.errors.map(e => e.message).join('\n'));
    assert.deepEqual(validation.warnings, []);
    assert.equal(validation.stats.skins, 15);
    assert.equal(validation.stats.clips, 493);
    assert.equal(validation.stats.frames, 7952);
    assert.equal(validation.stats.tails, 1685);
    assert.equal(validation.stats.hookPrograms, 45);
    assert.equal(validation.stats.capabilities, 7);
    assert.equal(manifest.pool.frames, 7952);
    assert.equal(manifest.pool.clips, 493);
    assert.equal(manifest.pool.tailRefs, 3051);
    assert.equal(manifest.pool.uniqueTailCurves, 1685);
    const header = catpack.decodeHeader(pack);
    const tocTypes = [];
    for (let i = 0; i < header.sectionCount; i++) tocTypes.push(catpack.decodeTocEntry(pack, header.tocOffset + i * 32).type);
    assert.ok(tocTypes.includes(catpack.SECTION.HOOK_PROGRAMS));
    assert.ok(tocTypes.includes(catpack.SECTION.HOOK_CODE));
    assert.ok(tocTypes.includes(catpack.SECTION.CAPABILITIES));

    // Coverage report enumerates every family and function with its lowering mode, helpers, hashes, and applied skins.
    assert.equal(coverage.families.length, 12);
    const famEntries = coverage.families.flatMap(f => f.hooks.map(h => ({ family: f.family, ...h })));
    assert.equal(famEntries.length, 45);
    for (const e of famEntries) {
        assert.ok(['core', 'core+capability'].includes(e.mode) || e.mode.startsWith('capability:'));
        assert.ok(e.entry && typeof e.entry === 'string');
        assert.ok(Array.isArray(e.helpers));
        assert.match(e.note, /core CCIR primitives|registered capability/);
        assert.match(e.sourceHash, /^[0-9a-f]{64}$/);
        assert.match(e.programHashFullRegistry, /^[0-9a-f]{64}$/);
    }
    const dogEntry = famEntries.find(e => e.family === 'canine' && e.kind === 'paint');
    assert.deepEqual(dogEntry.appliedSkins, ['dog', 'pug', 'dachshund']);
    assert.match(dogEntry.note, /cc\.vector\.canine-paint\.v1/);
    assert.match(dogEntry.note, /registered capability/);
    const silverPaint = famEntries.find(e => e.family === 'silver' && e.kind === 'paint');
    assert.equal(silverPaint.mode, 'core+capability');
    assert.deepEqual(silverPaint.capabilities, ['cc.raster.leg-shade.v1', 'cc.raster.ear-lining.v1']);
    const goldenPaint = famEntries.find(e => e.family === 'golden_shaded' && e.kind === 'paint');
    assert.equal(goldenPaint.mode, 'core');
    assert.ok(goldenPaint.helpers.length >= 2, 'golden paint helpers must be listed for batch acceptance');
    const allCovered = coverage.skins.flatMap(s => s.hooks.map(h => `${s.key}:${h.name}`));
    assert.equal(allCovered.length, manifest.skins.reduce((n, s) => n + s.hooks.length, 0));
    assert.equal(coverage.capabilities.length, 7);

    r = run(['--check', '--skins', 'all', '--out', out, '--name', 'all-skins']);
    assert.equal(r.status, 0, r.stderr);
});
