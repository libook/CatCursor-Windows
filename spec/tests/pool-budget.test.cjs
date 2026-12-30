'use strict';
// #26 acceptance: full 15-skin pool, tail-curve dedup semantics, optional
// capability registry is covered by validator/hook tests, and the converter
// size-budget gate (raw <= 2.8 MB, DEFLATE <= 700 KB) with composition report.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');

const catpack = require('../tools/lib/catpack.cjs');
const { validatePackBuffer } = require('../tools/validate-pack.cjs');
const { checkPackBudget, formatBudgetReport, BUDGETS } = require('../tools/lib/size.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const GENERATED = path.join(ROOT, 'spec', 'generated');
const CONVERTER = path.join(ROOT, 'spec', 'tools', 'convert-assets.cjs');

const EXPECTED_CLIP_COUNTS = {
    black: 39, orange: 39, calico: 26, golden: 26, panda: 26, maodie: 26,
    dog: 26, pug: 26, dachshund: 26, retriever: 26, hamster: 26, rabbit: 26,
    silver: 54, devon: 48, longhair: 53,
};

function readSections(buf) {
    const header = catpack.decodeHeader(buf);
    const sections = new Map();
    for (let i = 0; i < header.sectionCount; i++) {
        const e = catpack.decodeTocEntry(buf, header.tocOffset + i * catpack.TOC_ENTRY_SIZE);
        sections.set(e.type, { ...e, data: buf.subarray(e.offset, e.offset + e.length) });
    }
    return { header, sections };
}

function parseClips(sections) {
    const sec = sections.get(catpack.SECTION.CLIPS);
    const clips = [];
    for (let i = 0; i < sec.itemCount; i++) {
        const b = sec.data.subarray(i * 32, i * 32 + 32);
        clips.push({
            frameStart: b.readUInt32LE(8),
            frameCount: b.readUInt32LE(12),
        });
    }
    return clips;
}

function parseSkinRanges(sections) {
    const sec = sections.get(catpack.SECTION.SKINS);
    const skins = [];
    for (let i = 0; i < sec.itemCount; i++) {
        const b = sec.data.subarray(i * 64, i * 64 + 64);
        skins.push({ clipStart: b.readUInt32LE(40), clipCount: b.readUInt32LE(44) });
    }
    return skins;
}

test('all-skins pack matches full 15-skin pool and deduplicated tail-curve accounting', () => {
    const buf = fs.readFileSync(path.join(GENERATED, 'all-skins.ccpack'));
    const manifest = JSON.parse(fs.readFileSync(path.join(GENERATED, 'all-skins.manifest.json'), 'utf8'));
    const validation = validatePackBuffer(buf, { manifest });
    assert.equal(validation.ok, true, validation.errors.map(e => e.message).join('\n'));
    assert.deepEqual(validation.warnings, []);

    assert.equal(manifest.skins.length, 15);
    assert.deepEqual(manifest.pool, {
        frames: 7952, clips: 493, tailRefs: 3051, uniqueTailCurves: 1685, hookPrograms: 45, capabilities: 7,
    });

    const { sections } = readSections(buf);
    assert.equal(sections.get(catpack.SECTION.CONTRACTS).itemCount, 68);
    assert.equal(sections.get(catpack.SECTION.SKINS).itemCount, 15);
    assert.equal(sections.get(catpack.SECTION.FRAMES).itemCount, 7952);
    assert.equal(sections.get(catpack.SECTION.CLIPS).itemCount, 493);
    assert.equal(sections.get(catpack.SECTION.TAILS).itemCount, 1685);
    assert.equal(sections.get(catpack.SECTION.HOOK_PROGRAMS).itemCount, 45);
    assert.equal(sections.get(catpack.SECTION.CAPABILITIES).itemCount, 7);

    const clips = parseClips(sections);
    const ranges = parseSkinRanges(sections);
    assert.equal(ranges.length, manifest.skins.length);
    const frames = sections.get(catpack.SECTION.FRAMES);
    let logicalTailRefs = 0;
    const usedTailCurves = new Set();
    for (let si = 0; si < manifest.skins.length; si++) {
        const s = manifest.skins[si];
        assert.equal(s.clips.length, EXPECTED_CLIP_COUNTS[s.key], `${s.key} clip count`);
        assert.equal(ranges[si].clipCount, EXPECTED_CLIP_COUNTS[s.key], `${s.key} pack clip range`);
        let skinTails = 0;
        for (let ci = ranges[si].clipStart; ci < ranges[si].clipStart + ranges[si].clipCount; ci++) {
            const c = clips[ci];
            for (let f = 0; f < c.frameCount; f++) {
                const ti = frames.data.readInt32LE((c.frameStart + f) * 296 + 292);
                if (ti >= 0) {
                    skinTails++;
                    usedTailCurves.add(ti);
                }
            }
        }
        // Only the five coats with a dedicated rest recipe carry tail curves;
        // the remaining skins share the 10 tail-less rest clips.
        if (['black', 'orange', 'silver', 'devon', 'longhair'].includes(s.key)) {
            assert.ok(skinTails > 0, `${s.key} dedicated rest has tail frames`);
        }
        logicalTailRefs += skinTails;
    }
    assert.equal(logicalTailRefs, 3051, 'logical tail references across 15 skins (rest pool)');
    assert.equal(manifest.pool.tailRefs, logicalTailRefs);
    assert.equal(usedTailCurves.size, 1685, 'every stored tail curve is referenced at least once');
    // Silver/devon/longhair gained full breed rest recipes on top of shared rest.
    assert.ok(EXPECTED_CLIP_COUNTS.silver > 26 && EXPECTED_CLIP_COUNTS.devon > 26 && EXPECTED_CLIP_COUNTS.longhair > 26);
});

test('size budget helper enforces raw and DEFLATE caps and emits section composition', () => {
    const breakdown = [
        { type: 1, byteLength: 1_000_000, paddedLength: 1_000_000, itemCount: 10, stride: 100 },
        { type: 2, byteLength: 1_900_000, paddedLength: 1_900_008, itemCount: 20, stride: 50 },
    ];
    const overRaw = checkPackBudget(Buffer.alloc(2_800_001), breakdown);
    assert.equal(overRaw.ok, false);
    assert.equal(overRaw.rawBytes, 2_800_001);
    const rawCheck = overRaw.checks.find(c => c.id === 'pack.rawBytes');
    assert.equal(rawCheck.pass, false);
    assert.equal(rawCheck.limit, BUDGETS.packRawBytes);
    const report = formatBudgetReport(overRaw, 'synthetic-raw');
    assert.match(report, /size report: synthetic-raw/);
    assert.match(report, /raw=2800001\/2800000/);
    assert.match(report, /FAIL/);
    assert.match(report, /section\s+rawBytes/);
    assert.match(report, /sections total raw=2900000/);

    // Incompressible ~800 KB data fits raw but exceeds the 700 KB DEFLATE cap.
    const noise = require('node:crypto').randomBytes(800_000);
    const overDeflate = checkPackBudget(noise, breakdown);
    assert.equal(overDeflate.ok, false);
    assert.equal(overDeflate.checks.find(c => c.id === 'pack.rawBytes').pass, true);
    const defCheck = overDeflate.checks.find(c => c.id === 'pack.deflateBytes');
    assert.equal(defCheck.pass, false);
    assert.ok(overDeflate.deflateBytes > BUDGETS.packDeflateBytes);
    assert.match(formatBudgetReport(overDeflate, 'synthetic-deflate'), /pack\.deflateBytes=\d+\/700000\(FAIL\)/);

    const small = checkPackBudget(Buffer.alloc(1024), []);
    assert.equal(small.ok, true);
});

test('converter --check cold run passes for full 15-skin production pack (including budget gate)', () => {
    const r = cp.spawnSync(process.execPath, [
        CONVERTER, '--check', '--no-cache', '--skins', 'all',
        '--classic-variants', 'rabbit,dog,pug,dachshund,hamster,panda,maodie,retriever',
        '--out', GENERATED, '--name', 'animals',
    ], { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(r.stdout, /^OK: animals up to date \(\d+ B/);
    assert.doesNotMatch(r.stderr, /BUDGET FAIL/);
});

