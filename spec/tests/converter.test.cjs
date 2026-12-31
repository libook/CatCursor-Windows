'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');

const cpck = require('../tools/lib/catpack.cjs');
const { validatePackBuffer } = require('../tools/validate-pack.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const CONVERTER = path.join(ROOT, 'spec', 'tools', 'convert-assets.cjs');
const SKINS_JSON = path.join(ROOT, 'src', 'rig', 'skins.json');
const SKINS_CJS = path.join(ROOT, 'tools', 'rig', 'skins.cjs');

function tmpDir(t, prefix = 'cc-conv-') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
}

function runConverter(args) {
    const r = cp.spawnSync(process.execPath, [CONVERTER, ...args], {
        cwd: ROOT, encoding: 'utf8', timeout: 120000,
    });
    return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}

function readPackSections(buf) {
    const header = cpck.decodeHeader(buf);
    const sections = new Map();
    for (let i = 0; i < header.sectionCount; i++) {
        const e = cpck.decodeTocEntry(buf, header.tocOffset + i * cpck.TOC_ENTRY_SIZE);
        sections.set(e.type, {
            ...e,
            data: buf.subarray(e.offset, e.offset + e.length),
        });
    }
    return { header, sections };
}

test('converter cold run writes deterministic valid black/orange pack + manifest', (t) => {
    const outA = tmpDir(t);
    const cacheA = tmpDir(t);
    const r1 = runConverter(['--no-cache', '--out', outA, '--cache-dir', cacheA]);
    assert.equal(r1.status, 0, r1.stderr);
    const packFile = path.join(outA, 'black-orange.ccpack');
    const manifestFile = path.join(outA, 'black-orange.manifest.json');
    assert.ok(fs.existsSync(packFile));
    assert.ok(fs.existsSync(manifestFile));
    assert.equal(fs.readdirSync(cacheA).length, 0, '--no-cache must not write cache entries');

    const buf = fs.readFileSync(packFile);
    const manifestText = fs.readFileSync(manifestFile, 'utf8');
    const manifest = JSON.parse(manifestText);
    const result = validatePackBuffer(buf, { manifest });
    assert.equal(result.ok, true, result.errors.map(e => e.message).join('\n'));
    assert.deepEqual(result.warnings, []);

    // Container layout slices.
    const { header, sections } = readPackSections(buf);
    assert.equal(header.major, 1);
    assert.equal(header.minor, 0);
    const types = [...sections.keys()];
    assert.deepEqual(types, [...types].sort((a, b) => a - b), 'ToC sorted by type');
    assert.equal(sections.get(cpck.SECTION.FRAMES).stride, 296);
    assert.equal(sections.get(cpck.SECTION.TAILS).stride, 156);
    assert.equal(sections.get(cpck.SECTION.FRAMES).data.length, sections.get(cpck.SECTION.FRAMES).itemCount * 296);
    assert.equal(sections.get(cpck.SECTION.TAILS).data.length, sections.get(cpck.SECTION.TAILS).itemCount * 156);
    assert.equal(sections.get(cpck.SECTION.CONTRACTS).itemCount, 68);
    assert.equal(sections.get(cpck.SECTION.SKINS).itemCount, 2);
    assert.equal(sections.get(cpck.SECTION.CLIPS).itemCount, 78);
    assert.equal(sections.get(cpck.SECTION.FRAMES).itemCount, 5225);
    assert.equal(sections.get(cpck.SECTION.TAILS).itemCount, 290);
    assert.equal(manifest.pool.frames, 5225);
    assert.equal(manifest.pool.tailRefs, 604);
    assert.equal(manifest.pool.uniqueTailCurves, 290);

    const specsEntry = sections.get(cpck.SECTION.SPECS);
    assert.ok(specsEntry, 'SPECS optional section present');
    assert.equal(specsEntry.itemCount, specsEntry.data.length);
    const specs = JSON.parse(specsEntry.data.toString('utf8'));
    assert.ok(specs.animals.cat && specs.animals.cat.dim);
    assert.equal(specs.animals.cat.scale, 1);
    assert.equal(specs.coats.black.fur, '#050505');
    assert.equal(specs.coats.orange.fur, '#EE8E35');

    // Manifest contract.
    assert.equal(manifest.schemaVersion, 1);
    assert.deepEqual(manifest.formatVersion, { major: 1, minor: 0 });
    assert.equal(manifest.converter.name, 'cc-animal-converter');
    assert.match(manifest.converter.version, /^\d+\.\d+\.\d+$/);
    assert.match(manifest.hookCompiler.version, /^\d+\.\d+\.\d+$/);
    assert.match(manifest.upstream.commit, /^[0-9a-f]{40}$/);
    assert.ok(manifest.upstream.files.length >= 10);
    for (const f of manifest.upstream.files) assert.match(f.sha256, /^[0-9a-f]{64}$/);
    assert.equal(manifest.pack.file, 'black-orange.ccpack');
    assert.equal(manifest.pack.sha256, cpck.sha256Hex(buf));
    assert.equal(manifest.pack.sizeBytes, buf.length);
    assert.equal(manifest.pack.sectionCount, header.sectionCount);
    assert.equal(manifest.skins.length, 2);
    for (const skin of manifest.skins) {
        assert.match(skin.contentHash, /^[0-9a-f]{64}$/);
        assert.deepEqual(skin.capabilities, []);
        assert.equal(skin.clips.length, 39);
        for (const clip of skin.clips) {
            assert.ok(clip.id.startsWith(`${skin.key}.`));
            assert.match(clip.contentHash, /^[0-9a-f]{64}$/);
            assert.ok(clip.contract.startsWith('clip.') || clip.contract.startsWith('nk.'));
        }
    }
    assert.deepEqual(manifest.skins.map(s => s.key), ['black', 'orange']);

    // Shared clip frames are deduplicated across skins; unique clip ids are namespaced.
    const clipsSec = sections.get(cpck.SECTION.CLIPS);
    const strings = cpck.parseStringTable(sections.get(cpck.SECTION.STRINGS).data);
    assert.equal(strings.ok, true);
    const clipById = new Map();
    for (let i = 0; i < clipsSec.itemCount; i++) {
        const b = clipsSec.data.subarray(i * 32, i * 32 + 32);
        const id = strings.map.get(b.readUInt32LE(0));
        assert.ok(id && !clipById.has(id), `duplicate/empty clip id ${id}`);
        clipById.set(id, {
            contractIndex: b.readUInt32LE(4),
            frameStart: b.readUInt32LE(8),
            frameCount: b.readUInt32LE(12),
        });
    }
    for (const suffix of ['clip.idle', 'clip.walk', 'nk.pushIdle', 'nk.circle', 'nk.sit']) {
        const a = clipById.get(`black.${suffix}`);
        const b = clipById.get(`orange.${suffix}`);
        assert.ok(a && b, `missing shared clip ${suffix}`);
        assert.equal(a.frameStart, b.frameStart, `${suffix} frame range shared`);
        assert.equal(a.frameCount, b.frameCount);
    }
    const blackLie = clipById.get('black.nk.lieDown');
    const orangeLie = clipById.get('orange.nk.lieDown');
    assert.notEqual(blackLie.frameStart, orangeLie.frameStart, 'black-specific lying frames stay distinct');

    // Same input, cold repeat: byte-identical pack and manifest.
    const outB = tmpDir(t);
    const r2 = runConverter(['--no-cache', '--out', outB, '--cache-dir', tmpDir(t)]);
    assert.equal(r2.status, 0, r2.stderr);
    assert.ok(buf.equals(fs.readFileSync(path.join(outB, 'black-orange.ccpack'))));
    assert.equal(manifestText, fs.readFileSync(path.join(outB, 'black-orange.manifest.json'), 'utf8'));
});

test('converter --check cold recompute ignores CRLF/LF and reports pack/manifest diffs', (t) => {
    const out = tmpDir(t);
    assert.equal(runConverter(['--no-cache', '--out', out, '--cache-dir', tmpDir(t)]).status, 0);
    const packFile = path.join(out, 'black-orange.ccpack');
    const manifestFile = path.join(out, 'black-orange.manifest.json');
    const originalPack = fs.readFileSync(packFile);
    const originalManifest = fs.readFileSync(manifestFile, 'utf8');

    let r = runConverter(['--check', '--out', out]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /OK: black-orange up to date/);

    // CRLF line endings must not count as drift.
    fs.writeFileSync(manifestFile, originalManifest.replace(/\n/g, '\r\n'));
    r = runConverter(['--check', '--out', out]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /up to date/);
    fs.writeFileSync(manifestFile, originalManifest);

    // Corrupt generated pack: exit 1 and point at pack difference.
    const corrupt = Buffer.from(originalPack);
    const mid = Math.floor(corrupt.length / 2);
    corrupt[mid] ^= 0xff;
    fs.writeFileSync(packFile, corrupt);
    r = runConverter(['--check', '--out', out]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /STALE: black-orange is out of date/);
    assert.match(r.stderr, /pack: content differs/);
    assert.match(r.stderr, /first_diff_offset/);
    fs.writeFileSync(packFile, originalPack);

    // Edit generated manifest: exit 1 and name the changed field.
    const changed = JSON.parse(originalManifest);
    changed.converter.version = '9.9.9';
    fs.writeFileSync(manifestFile, JSON.stringify(changed, null, 2) + '\n');
    r = runConverter(['--check', '--out', out]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /manifest: content differs/);
    assert.match(r.stderr, /converter\.version/);
    fs.writeFileSync(manifestFile, originalManifest);

    // Missing outputs: exit 1 with explicit missing diagnostic.
    const emptyOut = tmpDir(t);
    r = runConverter(['--check', '--out', emptyOut]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /pack: missing/);
    assert.match(r.stderr, /manifest: missing/);
});

test('converter --check detects changed registry and upstream inputs', (t) => {
    const out = tmpDir(t);
    assert.equal(runConverter(['--no-cache', '--out', out, '--cache-dir', tmpDir(t)]).status, 0);
    const originalRegistry = fs.readFileSync(SKINS_JSON);
    const originalSkinsCjs = fs.readFileSync(SKINS_CJS);
    try {
        // Registry title change changes both pack strings and manifest.
        const registryText = originalRegistry.toString('utf8');
        const mutated = registryText.replace('"title":"黑猫"', '"title":"黑猫-diff"');
        assert.notEqual(mutated, registryText, 'test must actually change registry');
        fs.writeFileSync(SKINS_JSON, mutated);
        let r = runConverter(['--check', '--out', out]);
        assert.equal(r.status, 1);
        assert.match(r.stderr, /pack: content differs/);
        assert.match(r.stderr, /manifest: content differs/);
        fs.writeFileSync(SKINS_JSON, originalRegistry);

        // Upstream input hash change is detected even when the binary pack is unchanged.
        fs.writeFileSync(SKINS_CJS, Buffer.concat([originalSkinsCjs, Buffer.from('\n// cc-converter-drift-test\n')]));
        r = runConverter(['--check', '--out', out]);
        assert.equal(r.status, 1);
        assert.match(r.stderr, /manifest: content differs/);
        assert.match(r.stderr, /upstream\.files.*sha256/);
    } finally {
        fs.writeFileSync(SKINS_JSON, originalRegistry);
        fs.writeFileSync(SKINS_CJS, originalSkinsCjs);
    }
    assert.equal(runConverter(['--check', '--out', out]).status, 0);
});

test('converter incremental cache reuses content-addressed entries and recomputes only affected items', (t) => {
    const out = tmpDir(t);
    const cache = tmpDir(t);
    const packFile = path.join(out, 'black-orange.ccpack');
    const manifestFile = path.join(out, 'black-orange.manifest.json');

    let r = runConverter(['--out', out, '--cache-dir', cache]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /cache\[enabled=true hits=0 misses=3 corrupt=0 writes=3 shared=miss hitSkins=- missSkins=black\|orange\]/);
    const pack1 = fs.readFileSync(packFile);
    const manifest1 = fs.readFileSync(manifestFile, 'utf8');
    assert.equal(fs.readdirSync(cache).length, 3);

    // Pure incremental hit: zero VM extraction, byte-identical artifacts.
    r = runConverter(['--out', out, '--cache-dir', cache]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /cache\[enabled=true hits=3 misses=0 corrupt=0 writes=0 shared=hit hitSkins=black\|orange missSkins=-\]/);
    assert.ok(pack1.equals(fs.readFileSync(packFile)));
    assert.equal(manifest1, fs.readFileSync(manifestFile, 'utf8'));

    // Remove only the black skin cache entry: shared + orange stay hits, black alone recomputes.
    const blackEntry = fs.readdirSync(cache).find(f => f.startsWith('skin-black-') && f.endsWith('.json'));
    assert.ok(blackEntry);
    fs.unlinkSync(path.join(cache, blackEntry));
    r = runConverter(['--out', out, '--cache-dir', cache]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /cache\[enabled=true hits=2 misses=1 corrupt=0 writes=1 shared=hit hitSkins=orange missSkins=black\]/);
    assert.ok(pack1.equals(fs.readFileSync(packFile)));
    assert.equal(manifest1, fs.readFileSync(manifestFile, 'utf8'));

    // Corrupt cache entry digest: counted, ignored, recomputed, identical output.
    const blackEntry2 = fs.readdirSync(cache).find(f => f.startsWith('skin-black-') && f.endsWith('.json'));
    const corrupt = JSON.parse(fs.readFileSync(path.join(cache, blackEntry2), 'utf8'));
    corrupt.data.clips[0].frames[0].p[0] = 12345;
    fs.writeFileSync(path.join(cache, blackEntry2), JSON.stringify(corrupt));
    r = runConverter(['--out', out, '--cache-dir', cache]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /corrupt=1/);
    assert.match(r.stdout, /hitSkins=orange missSkins=black/);
    assert.ok(pack1.equals(fs.readFileSync(packFile)));
    assert.equal(manifest1, fs.readFileSync(manifestFile, 'utf8'));
});

test('converter CLI exit codes and fail-closed unsupported skins', (t) => {
    const out = tmpDir(t);
    const cache = tmpDir(t);
    let r = runConverter(['--help']);
    assert.equal(r.status, 0);
    assert.match(r.stdout, /usage: node spec\/tools\/convert-assets\.cjs/);

    r = runConverter(['--definitely-unknown']);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /ERROR usage/);

    r = runConverter(['--skins', 'tiger', '--no-cache', '--out', out, '--cache-dir', cache]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /not found in src\/rig\/skins\.json/);
});
