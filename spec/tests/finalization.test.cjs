'use strict';
// #35 finalization gates: v1.0 deliverables, validator flags alignment,
// license/NOTICE, release packaging, handoff docs, tag annotation, audit report.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const cp = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const P = (...parts) => path.join(ROOT, ...parts);
const readText = rel => fs.readFileSync(P(...rel.split('/')), 'utf8');
const readJson = rel => JSON.parse(readText(rel));
const exists = rel => fs.existsSync(P(...rel.split('/')));
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');

const PINNED_PACK_SHA = 'ee308dd4f1e6eba407d1772a8059b5c6f21d306ec557a9655b1f90bc3854894f';
const PINNED_MANIFEST_SHA = 'a7ed028af34ba1af144cd7e534b052933ee01b6b09b3bf974f8c9af37dd3d14c';

test('v1.0 deliverables, handoff packs and ADR 0008 exist', () => {
    const required = [
        'spec/SPEC.md', 'spec/DELIVERABLES.md', 'spec/handoff/README.md', 'spec/handoff/rust-m2.md',
        'spec/handoff/mac-js-m3.md', 'docs/adr/0008-animal-asset-spec-v1.md',
        'spec/schemas/pack.schema.json', 'spec/schemas/manifest.schema.json',
        'spec/schemas/adapter.schema.json', 'spec/schemas/suite.schema.json',
        'spec/schemas/bench.schema.json', 'spec/schemas/report.schema.json', 'spec/schemas/size.schema.json',
        'spec/reports/v1.0-audit.json', 'spec/reports/v1.0-audit.md', 'spec/tools/audit-v1.cjs',
    ];
    for (const rel of required) assert.equal(exists(rel), true, `missing ${rel}`);
    const spec = readText('spec/SPEC.md');
    assert.match(spec, /spec-v1\.0/);
    assert.match(spec, /0x000F/);
    assert.match(spec, /skinSpecs/);
    assert.ok(spec.includes(PINNED_PACK_SHA), 'SPEC.md missing pinned pack sha256');
    assert.ok(spec.includes(PINNED_MANIFEST_SHA), 'SPEC.md missing pinned manifest sha256');
    const adr = readText('docs/adr/0008-animal-asset-spec-v1.md');
    for (const n of ['0001', '0002', '0003', '0004', '0005', '0006', '0007']) assert.ok(adr.includes(n), `ADR 0008 missing ${n}`);
    const rust = readText('spec/handoff/rust-m2.md');
    for (const token of ['Direct2D 软件光栅', 'D2D1_RENDER_TARGET_TYPE_SOFTWARE', 'BGRA8', '600×600', 'tiny-skia', '缓存 PNG 编解码', '不是实时矢量光栅', 'Win32', 'Direct2D', 'conformance-runner.cjs']) assert.ok(rust.includes(token), `rust-m2 missing ${token}`);
    assert.ok(!rust.includes('使用 `tiny-skia` 做 600×600 软件光栅'), 'rust-m2 still describes tiny-skia as the live software rasterizer');
    const mac = readText('spec/handoff/mac-js-m3.md');
    for (const token of ['Mac', 'Canvas', 'conformance-runner.cjs', '预乘']) assert.ok(mac.includes(token), `mac-js-m3 missing ${token}`);
});

test('pack schema and validator enforce v1.0 section flags (0/1/15, compressed only FRAMES/TAILS)', () => {
    const schema = readJson('spec/schemas/pack.schema.json');
    const enums = [];
    const walk = o => {
        if (!o || typeof o !== 'object') return;
        if (o.flags && Array.isArray(o.flags.enum)) enums.push(o.flags.enum);
        for (const v of Object.values(o)) walk(v);
    };
    walk(schema);
    assert.ok(enums.some(e => JSON.stringify(e) === '[0,1,15]'), 'pack schema flags enum must be [0,1,15]');
    assert.ok(JSON.stringify(schema).includes('skinSpecs'));

    // Mutate a valid fixture: set compressed flag on a non-pool section and
    // refresh contentDigest (header[0:32] + bytes from offset 64).
    const validDir = P('spec', 'fixtures', 'valid');
    const packName = fs.readdirSync(validDir).find(n => n.endsWith('.ccpack'));
    assert.ok(packName, 'no valid .ccpack fixture');
    const buf = Buffer.from(fs.readFileSync(path.join(validDir, packName)));
    assert.equal(buf.subarray(0, 6).toString('latin1'), 'CCPACK');
    const tocOffset = 64;
    const flagsOffset = tocOffset + 6;
    buf.writeUInt16LE(0x0001, flagsOffset);
    const digest = crypto.createHash('sha256').update(buf.subarray(0, 32)).update(buf.subarray(64)).digest();
    digest.copy(buf, 32);
    const tmp = path.join(ROOT, 'spec', 'tests', `.tmp-finalization-${process.pid}.ccpack`);
    fs.writeFileSync(tmp, buf);
    try {
        const r = cp.spawnSync(process.execPath, [P('spec', 'tools', 'validate-pack.cjs'), tmp], { encoding: 'utf8' });
        assert.notEqual(r.status, 0, 'validator should reject compressed non-pool section');
        assert.match(r.stderr + r.stdout, /unsupported_section_flags|flags|FRAMES\/TAILS/i);
    } finally {
        fs.rmSync(tmp, { force: true });
    }
});

test('license, NOTICE, derived-truth notice and release packaging include NOTICE only', () => {
    assert.match(readText('LICENSE'), /MIT License/i);
    assert.match(readText('spec/LICENSE'), /MIT License/i);
    const notice = readText('NOTICE.md');
    for (const token of ['SpaceX-Vision/CatCursor', 'ICLiuLi/CatCursor4Win', 'miniz', 'MIT', '派生']) {
        assert.ok(notice.includes(token), `NOTICE.md missing ${token}`);
    }
    const buildPs1 = readText('tools/build.ps1');
    assert.ok(buildPs1.includes('$root/NOTICE.md'), 'build.ps1 zip must include NOTICE.md');
    const specNotice = readText('spec/NOTICE.md');
    for (const token of ['SpaceX-Vision/CatCursor', 'ICLiuLi/CatCursor4Win', 'miniz', '派生']) {
        assert.ok(specNotice.includes(token), `spec/NOTICE.md missing ${token}`);
    }
    const zipPath = P('tests', 'native', 'build', 'appcheck', 'CatCursor-Windows-x64.zip');
    if (fs.existsSync(zipPath)) {
        const r = cp.spawnSync('tar', ['-tf', zipPath], { encoding: 'utf8' });
        assert.equal(r.status, 0, 'tar -tf failed on release zip');
        const entries = r.stdout.trim().split(/\r?\n/).map(s => s.replace(/\\/g, '/')).sort();
        assert.deepEqual(entries, ['CatCursor.exe', 'LICENSE', 'NOTICE.md', 'README.en.md', 'README.md']);
        assert.equal(entries.some(e => /\.ccpack$|\.rgba(\.gz)?$|^spec\//.test(e)), false, 'release zip must not contain assets or goldens');
    }
});

test('v1.0 audit report is green and lock values match generated pack/manifest', () => {
    const audit = readJson('spec/reports/v1.0-audit.json');
    assert.equal(audit.ok, true);
    assert.equal(audit.specVersion, '1.0');
    assert.equal(audit.tag, 'spec-v1.0');
    assert.equal(audit.lock.formatVersion.major, 1);
    assert.equal(audit.lock.formatVersion.minor, 0);
    assert.equal(audit.lock.converter.version, '0.2.0');
    assert.equal(audit.lock.hookCompiler, '0.2.0');
    assert.equal(audit.lock.asset.pack.sha256, PINNED_PACK_SHA);
    assert.equal(audit.lock.asset.manifest.sha256, PINNED_MANIFEST_SHA);
    assert.equal(audit.lock.asset.embedded.bytes, 413437);
    assert.equal(audit.lock.asset.skins, 15);
    assert.equal(audit.lock.asset.pool.frames, 18258);
    assert.equal(audit.lock.asset.pool.clips, 493);
    assert.equal(audit.lock.asset.pool.hookPrograms, 45);
    assert.equal(audit.lock.asset.pool.capabilities, 7);
    assert.equal(audit.errors.length, 0);
    assert.ok(audit.checks.every(c => c.ok), 'all audit checks must pass');
    const pack = fs.readFileSync(P('spec', 'generated', 'animals.ccpack'));
    const manifestBuf = fs.readFileSync(P('spec', 'generated', 'animals.manifest.json'));
    assert.ok(exists('.gitattributes') && readText('.gitattributes').includes('spec/generated/*.json text eol=lf'), '.gitattributes must keep generated manifests LF for byte-stable hashes');
    assert.equal(sha256(pack), PINNED_PACK_SHA);
    assert.equal(sha256(manifestBuf), PINNED_MANIFEST_SHA);
    assert.equal(fs.statSync(P('spec', 'generated', 'embedded', 'animals.ccpack.deflate')).size, 413437);
});

test('spec-v1.0 annotated tag records format/converter/compiler/pack hashes when present', t => {
    const r = cp.spawnSync('git', ['for-each-ref', 'refs/tags/spec-v1.0', '--format=%(objecttype) %(contents)'], { cwd: ROOT, encoding: 'utf8' });
    if (r.status !== 0 || !r.stdout.trim()) {
        t.skip('spec-v1.0 tag not present in this checkout');
        return;
    }
    assert.ok(r.stdout.startsWith('tag '), 'spec-v1.0 must be an annotated tag');
    for (const token of ['format=1.0', 'converter=0.2.0', 'hookCompiler=0.2.0', PINNED_PACK_SHA, PINNED_MANIFEST_SHA]) {
        assert.ok(r.stdout.includes(token), `tag annotation missing ${token}`);
    }
});

test('audit-v1.cjs runs clean in this checkout (skip-recompute for speed)', () => {
    const tmp = path.join(ROOT, 'spec', 'tests', `.tmp-audit-${process.pid}.json`);
    const tmpMd = path.join(ROOT, 'spec', 'tests', `.tmp-audit-${process.pid}.md`);
    const r = cp.spawnSync(process.execPath, [P('spec', 'tools', 'audit-v1.cjs'), '--skip-recompute', '--out', tmp, '--markdown', tmpMd], {
        cwd: ROOT, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
    });
    try {
        assert.equal(r.status, 0, `audit failed: ${r.stderr || r.stdout}`);
        const j = JSON.parse(fs.readFileSync(tmp, 'utf8'));
        assert.equal(j.ok, true);
    } finally {
        fs.rmSync(tmp, { force: true });
        fs.rmSync(tmpMd, { force: true });
    }
});
