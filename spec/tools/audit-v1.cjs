#!/usr/bin/env node
'use strict';
// Spec v1.0 deliverables / license / lock audit. Runs the real independent
// validator, deterministic converter --check, report consistency checks and
// (when present) release zip content inspection. Writes JSON + Markdown.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const cp = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const read = rel => fs.readFileSync(path.join(ROOT, rel));
const text = rel => read(rel).toString('utf8');
const exists = rel => fs.existsSync(path.join(ROOT, rel));
const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
const has = name => args.includes(name);

const EXPECTED = {
    specVersion: '1.0',
    tag: 'spec-v1.0',
    formatVersion: { major: 1, minor: 0 },
    converter: { name: 'cc-animal-converter', version: '0.2.0' },
    hookCompiler: '0.2.0',
    packBytes: 568496,
    packSha256: 'ee308dd4f1e6eba407d1772a8059b5c6f21d306ec557a9655b1f90bc3854894f',
    manifestSha256: 'a7ed028af34ba1af144cd7e534b052933ee01b6b09b3bf974f8c9af37dd3d14c',
    embeddedBytes: 413437,
    embeddedSha256: 'c8bf41104df309bdfb4b149171354d844dea98170bd482b33d5799cd1ffed51f',
    skins: 15,
    frames: 18258,
    clips: 493,
    hookPrograms: 45,
    capabilities: 7,
};
const ALLOWED_ZIP_ENTRIES = ['CatCursor.exe', 'LICENSE', 'NOTICE.md', 'README.en.md', 'README.md'];

const checks = [];
const errors = [];
function check(id, fn) {
    try {
        const detail = fn();
        checks.push({ id, ok: true, detail: detail === undefined ? null : detail });
    } catch (e) {
        const message = e && e.message ? e.message : String(e);
        checks.push({ id, ok: false, error: message });
        errors.push(`${id}: ${message}`);
    }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function fileCount(dir, predicate = () => true) {
    let n = 0;
    const walk = d => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
            const p = path.join(d, e.name);
            if (e.isDirectory()) walk(p);
            else if (predicate(p)) n++;
        }
    };
    walk(path.join(ROOT, dir));
    return n;
}
function runNode(script, extraArgs, timeout = 120000) {
    const r = cp.spawnSync(process.execPath, [path.join(ROOT, script), ...extraArgs], {
        cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout,
    });
    if (r.error) throw new Error(`${script}: ${r.error.message}`);
    return r;
}
function readZipEntries(buf) {
    // Minimal ZIP central-directory reader (no extraction; names only).
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
        if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    assert(eocd >= 0, 'zip: EOCD not found');
    const count = buf.readUInt16LE(eocd + 10);
    const cdOffset = buf.readUInt32LE(eocd + 16);
    let p = cdOffset;
    const names = [];
    for (let i = 0; i < count; i++) {
        assert(buf.readUInt32LE(p) === 0x02014b50, `zip: bad central directory header #${i}`);
        const nameLen = buf.readUInt16LE(p + 28);
        const extraLen = buf.readUInt16LE(p + 30);
        const commentLen = buf.readUInt16LE(p + 32);
        names.push(buf.subarray(p + 46, p + 46 + nameLen).toString('utf8'));
        p += 46 + nameLen + extraLen + commentLen;
    }
    return names.sort();
}

const REQUIRED = [
    'LICENSE', 'NOTICE.md', 'README.md', 'README.en.md', 'GLOSSARY.md',
    'spec/LICENSE', 'spec/NOTICE.md', 'spec/SPEC.md', 'spec/TERMS.md', 'spec/README.md',
    'spec/DELIVERABLES.md', 'spec/ADAPTER_PROTOCOL.md', 'spec/HOOK_IR.md', 'spec/CONVERTER.md',
    'spec/handoff/README.md', 'spec/handoff/rust-m2.md', 'spec/handoff/mac-js-m3.md',
    'docs/adr/0001-port-fork-animations-into-cpp-vector-rig.md',
    'docs/adr/0002-rest-behavior-by-skin-capability.md',
    'docs/adr/0003-install-directory-startup.md',
    'docs/adr/0004-in-app-updater-single-package.md',
    'docs/adr/0005-contract-driven-animation-and-placement.md',
    'docs/adr/0006-software-d2d-render-target.md',
    'docs/adr/0007-multithreaded-local-bake.md',
    'docs/adr/0008-animal-asset-spec-v1.md',
    'spec/schemas/pack.schema.json', 'spec/schemas/manifest.schema.json', 'spec/schemas/adapter.schema.json',
    'spec/schemas/suite.schema.json', 'spec/schemas/bench.schema.json', 'spec/schemas/report.schema.json',
    'spec/schemas/size.schema.json',
    'spec/tools/convert-assets.cjs', 'spec/tools/validate-pack.cjs', 'spec/tools/conformance-runner.cjs',
    'spec/tools/fixture-adapter.cjs', 'spec/tools/measure-size.cjs', 'spec/tools/bench-gate.cjs',
    'spec/tools/bench-baseline.json', 'spec/tools/check-size-gate.cjs', 'spec/tools/verify-compat-gates.cjs',
    'spec/tools/make-hardening-report.cjs', 'spec/tools/audit-v1.cjs',
    'spec/fixtures/conformance/all-skins.suite.json', 'spec/fixtures/conformance/fixture-manifest.json',
    'spec/fixtures/batch4/batch4.suite.json', 'spec/fixtures/batch4/batch4-capability-degrade.suite.json',
    'spec/generated/animals.ccpack', 'spec/generated/animals.manifest.json',
    'spec/generated/all-skins.ccpack', 'spec/generated/batch4.ccpack',
    'spec/generated/embedded/animals.ccpack.deflate',
    'spec/reports/hardening-report.md', 'spec/reports/hardening-report.json',
    'spec/reports/l1-fixture-conformance.json', 'spec/reports/l2-full-conformance.json',
    'spec/reports/batch4-conformance.json', 'spec/reports/batch4-capability-degrade.json',
    'spec/reports/performance-report.md', 'spec/reports/performance-report.json',
    'spec/reports/size-gate.json', 'spec/reports/compatibility-report.json',
    'spec/reports/build-manifest-appcheck.json',
    'src/third_party/miniz-LICENSE.txt',
    'tools/build.ps1', 'tools/write-build-manifest.cjs', '.github/workflows/spec-gates.yml', '.github/workflows/release.yml',
];

check('deliverables.required-files', () => {
    const missing = REQUIRED.filter(rel => !exists(rel));
    assert(missing.length === 0, `missing: ${missing.join(', ')}`);
    const empty = REQUIRED.filter(rel => exists(rel) && fs.statSync(path.join(ROOT, rel)).size === 0);
    assert(empty.length === 0, `empty files: ${empty.join(', ')}`);
    return { files: REQUIRED.length };
});

check('deliverables.fixtures', () => {
    assert(fileCount('spec/fixtures/valid') >= 1, 'spec/fixtures/valid is empty');
    assert(fileCount('spec/fixtures/invalid') >= 1, 'spec/fixtures/invalid is empty');
    const suite = JSON.parse(text('spec/fixtures/conformance/all-skins.suite.json'));
    const l1 = Array.isArray(suite.l1 && suite.l1.vectors) ? suite.l1.vectors.length : 0;
    const l2 = Array.isArray(suite.l2 && suite.l2.goldens) ? suite.l2.goldens.length : 0;
    assert(l1 === 96, `L1 vectors expected 96, got ${l1}`);
    assert(l2 === 1641, `L2 goldens expected 1641, got ${l2}`);
    const images = fileCount('spec/fixtures/conformance/images', p => p.endsWith('.rgba.gz'));
    assert(images >= 1, 'conformance images directory is empty');
    assert(l2 >= images, `goldens ${l2} < unique images ${images}`);
    const b4 = JSON.parse(text('spec/fixtures/batch4/batch4.suite.json'));
    assert(Array.isArray(b4.l2 && b4.l2.goldens) && b4.l2.goldens.length > 0, 'batch4 L2 goldens missing');
    const deg = JSON.parse(text('spec/fixtures/batch4/batch4-capability-degrade.suite.json'));
    assert(Array.isArray(deg.l2 && deg.l2.goldens) && deg.l2.goldens.length === 7, 'capability degrade suite expected 7 entries');
    return { l1, l2, conformanceImages: images, batch4Goldens: b4.l2.goldens.length, degradeEntries: deg.l2.goldens.length };
});

check('schemas.json', () => {
    const names = ['pack', 'manifest', 'adapter', 'suite', 'bench', 'report', 'size'];
    const parsed = {};
    for (const n of names) {
        const rel = `spec/schemas/${n}.schema.json`;
        const j = JSON.parse(text(rel));
        assert(j && typeof j === 'object' && j.$schema && j.type, `${rel}: not a JSON schema object`);
        parsed[n] = j;
    }
    const pack = parsed.pack;
    const enumList = [];
    const walk = o => {
        if (!o || typeof o !== 'object') return;
        if (o.flags && typeof o.flags === 'object' && Array.isArray(o.flags.enum)) enumList.push(o.flags.enum);
        for (const v of Object.values(o)) walk(v);
    };
    walk(pack);
    assert(enumList.some(e => JSON.stringify(e) === '[0,1,15]'), 'pack schema ToC flags enum must be [0,1,15]');
    assert(JSON.stringify(pack).includes('skinSpecs'), 'pack schema SPECS description must document skinSpecs');
    return { schemas: names.length };
});

check('spec.consistency', () => {
    const spec = text('spec/SPEC.md');
    for (const token of ['spec-v1.0', '1.0', '0.2.0', '0x000F', 'skinSpecs', 'protocolVersion', 'spec/generated/animals.ccpack',
        'ee308dd4f1e6eba407d1772a8059b5c6f21d306ec557a9655b1f90bc3854894f',
        'a7ed028af34ba1af144cd7e534b052933ee01b6b09b3bf974f8c9af37dd3d14c']) {
        assert(spec.includes(token), `SPEC.md missing required token: ${token}`);
    }
    const { CAPABILITIES } = require(path.join(ROOT, 'spec/tools/lib/capabilities.cjs'));
    assert(CAPABILITIES.length === EXPECTED.capabilities, `capabilities registry has ${CAPABILITIES.length}, expected ${EXPECTED.capabilities}`);
    for (const c of CAPABILITIES) assert(spec.includes(c.id), `SPEC.md missing capability id ${c.id}`);
    const terms = text('spec/TERMS.md') + '\n' + text('GLOSSARY.md');
    for (const word of ['皮肤', '片段契约', '能力', '稳定碰撞包络']) assert(terms.includes(word), `terms missing "${word}"`);
    return { capabilities: CAPABILITIES.map(c => c.id) };
});

check('license.attribution', () => {
    for (const rel of ['LICENSE', 'spec/LICENSE']) assert(/MIT License/i.test(text(rel)), `${rel} is not MIT`);
    for (const rel of ['NOTICE.md', 'spec/NOTICE.md']) {
        const t = text(rel);
        for (const token of ['SpaceX-Vision/CatCursor', 'ICLiuLi/CatCursor4Win', 'miniz', 'MIT']) {
            assert(t.includes(token), `${rel} missing ${token}`);
        }
    }
    assert(/派生|真值|黄金帧/.test(text('NOTICE.md')), 'NOTICE.md lacks derived-truth notice');
    const adr = text('docs/adr/0008-animal-asset-spec-v1.md');
    for (const n of ['0001', '0002', '0003', '0004', '0005', '0006', '0007']) {
        assert(adr.includes(n), `ADR 0008 does not reference ADR ${n}`);
    }
    return { license: 'MIT', notice: ['NOTICE.md', 'spec/NOTICE.md'], adr: '0008' };
});

let manifestData = null;
check('asset.lock', () => {
    const pack = read('spec/generated/animals.ccpack');
    const manifestBuf = read('spec/generated/animals.manifest.json');
    const manifest = JSON.parse(manifestBuf.toString('utf8'));
    manifestData = manifest;
    const embedded = read('spec/generated/embedded/animals.ccpack.deflate');
    assert(pack.length === EXPECTED.packBytes, `pack bytes ${pack.length} != ${EXPECTED.packBytes}`);
    assert(sha256(pack) === EXPECTED.packSha256, `pack sha ${sha256(pack)} != pinned`);
    assert(sha256(manifestBuf) === EXPECTED.manifestSha256, `manifest sha ${sha256(manifestBuf)} != pinned`);
    assert(manifest.pack.sha256 === EXPECTED.packSha256, 'manifest pack.sha256 mismatch');
    assert(manifest.pack.sizeBytes === EXPECTED.packBytes, 'manifest pack.sizeBytes mismatch');
    assert(JSON.stringify(manifest.formatVersion) === JSON.stringify(EXPECTED.formatVersion), 'manifest formatVersion mismatch');
    assert(manifest.converter.name === EXPECTED.converter.name && manifest.converter.version === EXPECTED.converter.version, 'manifest converter mismatch');
    assert(manifest.hookCompiler.version === EXPECTED.hookCompiler, 'manifest hookCompiler mismatch');
    assert(manifest.skins.length === EXPECTED.skins, `manifest skins ${manifest.skins.length} != ${EXPECTED.skins}`);
    assert(manifest.pool.frames === EXPECTED.frames && manifest.pool.clips === EXPECTED.clips
        && manifest.pool.hookPrograms === EXPECTED.hookPrograms && manifest.pool.capabilities === EXPECTED.capabilities, 'manifest pool summary mismatch');
    assert(embedded.length === EXPECTED.embeddedBytes, `embedded wrapper bytes ${embedded.length} != ${EXPECTED.embeddedBytes}`);
    assert(sha256(embedded) === EXPECTED.embeddedSha256, `embedded wrapper sha ${sha256(embedded)} != pinned`);
    const rawSize = embedded.readUInt32LE(0);
    assert(rawSize === pack.length, `embedded rawSize ${rawSize} != pack ${pack.length}`);
    const inflated = zlib.inflateRawSync(embedded.subarray(4));
    assert(inflated.length === pack.length && sha256(inflated) === sha256(pack), 'embedded wrapper does not round-trip pack bytes');
    return {
        formatVersion: manifest.formatVersion,
        converter: manifest.converter,
        hookCompiler: manifest.hookCompiler,
        pack: { bytes: pack.length, sha256: sha256(pack) },
        manifest: { bytes: manifestBuf.length, sha256: sha256(manifestBuf) },
        embedded: { bytes: embedded.length, sha256: sha256(embedded) },
        pool: manifest.pool,
        skins: manifest.skins.length,
    };
});

check('validator.l0', () => {
    const r = runNode('spec/tools/validate-pack.cjs', [
        'spec/generated/animals.ccpack', '--manifest', 'spec/generated/animals.manifest.json', '--json',
    ]);
    assert(r.status === 0, `validator exit ${r.status}: ${(r.stderr || r.stdout || '').slice(0, 500)}`);
    let j = null;
    try { j = JSON.parse(r.stdout); } catch { throw new Error(`validator --json output not JSON: ${r.stdout.slice(0, 200)}`); }
    assert(j && j.ok === true, 'validator did not report ok:true');
    return j.stats ? { manifestChecked: j.stats.manifestChecked === true, warnings: (j.warnings || []).length } : { ok: true };
});

check('converter.deterministic-check', () => {
    if (has('--skip-recompute')) return { skipped: true };
    const r = runNode('spec/tools/convert-assets.cjs', [
        '--skins', 'all', '--classic-variants', 'rabbit,dog,pug,dachshund,hamster,panda,maodie,retriever',
        '--out', 'spec/generated', '--name', 'animals', '--check',
    ], 180000);
    assert(r.status === 0, `convert-assets --check exit ${r.status}: ${(r.stderr || r.stdout || '').slice(0, 500)}`);
    return { exit: 0 };
});

const reportSummary = {};
check('reports.conformance', () => {
    const l1 = JSON.parse(text('spec/reports/l1-fixture-conformance.json'));
    const l2 = JSON.parse(text('spec/reports/l2-full-conformance.json'));
    const b4 = JSON.parse(text('spec/reports/batch4-conformance.json'));
    const deg = JSON.parse(text('spec/reports/batch4-capability-degrade.json'));
    for (const [name, r] of Object.entries({ l1, l2, b4, deg })) {
        assert(r.ok === true, `${name}: ok != true`);
        assert(r.summary && r.summary.fail === 0 && r.summary.degradedFail === 0, `${name}: has failures`);
        assert(r.summary.stageFailures && r.summary.stageFailures.length === 0, `${name}: stage failures`);
    }
    const l1Results = (l1.stages.l1 && l1.stages.l1.results) || [];
    assert(l1Results.length === 96 && l1Results.every(x => x.status === 'pass'), `l1 vectors ${l1Results.length} not all pass`);
    const l2m = l2.stages.l2 && l2.stages.l2.metrics;
    assert(l2m && l2m.sampleCount === 1641 && l2m.pass === true && l2m.avgMae <= 1.5 && l2m.avgPsnr >= 34 && l2m.worstMae <= 3.0,
        'L2 full metrics do not meet 1641/1641 gates');
    assert(b4.summary.pass === 645 && b4.summary.fail === 0, `batch4 pass ${b4.summary.pass} != 645`);
    assert(deg.summary.skipped === 7 && deg.summary.degradedPass === 7 && deg.summary.degradedFail === 0,
        'capability degrade summary mismatch');
    const hardening = JSON.parse(text('spec/reports/hardening-report.json'));
    assert(hardening.ok === true, 'hardening-report ok != true');
    const compat = JSON.parse(text('spec/reports/compatibility-report.json'));
    assert(compat.ok === true, 'compatibility-report ok != true');
    const size = JSON.parse(text('spec/reports/size-gate.json'));
    assert(size.ok === true && size.failures.length === 0, 'size-gate report not ok');
    const perf = JSON.parse(text('spec/reports/performance-report.json'));
    assert(perf.ok === true, 'performance-report ok != true');
    reportSummary.conformance = {
        l1Vectors: l1Results.length,
        l1Pass: l1.summary.pass,
        l2Samples: l2m.sampleCount,
        l2AvgMae: l2m.avgMae,
        l2AvgPsnr: l2m.avgPsnr,
        l2WorstMae: l2m.worstMae,
        batch4Pass: b4.summary.pass,
        degradeSkipped: deg.summary.skipped,
        degradePass: deg.summary.degradedPass,
        hardeningOk: hardening.ok === true,
        compatibilityOk: compat.ok === true,
        performanceOk: perf.ok === true,
    };
    return reportSummary.conformance;
});

let zipEntries = null;
let zipInfo = null;
check('release.package-contents', () => {
    const buildPs1 = text('tools/build.ps1');
    assert(buildPs1.includes('$root/NOTICE.md'), 'tools/build.ps1 does not include NOTICE.md in release zip');
    const wf = text('.github/workflows/release.yml');
    assert(wf.includes('build.ps1') || wf.includes('build.cmd'), 'release workflow does not invoke build script');
    const wfSpec = text('.github/workflows/spec-gates.yml');
    assert(wfSpec.includes('audit-v1.cjs') || wfSpec.includes('finalization'), 'spec-gates.yml does not include v1 finalization checks');
    assert(wfSpec.includes('validate-pack.cjs') && wfSpec.includes('conformance-runner.cjs'), 'spec-gates.yml missing validator/conformance');
    const zipRel = opt('--zip', 'tests/native/build/appcheck/CatCursor-Windows-x64.zip');
    const zipAbs = path.resolve(ROOT, zipRel);
    if (!fs.existsSync(zipAbs)) {
        if (has('--require-zip')) throw new Error(`zip not found: ${zipRel}`);
        return { zip: null, note: 'zip not present; build.ps1 contents checked' };
    }
    const zb = fs.readFileSync(zipAbs);
    zipEntries = readZipEntries(zb);
    const normalized = zipEntries.map(e => e.replace(/\\/g, '/'));
    assert(JSON.stringify(normalized) === JSON.stringify(ALLOWED_ZIP_ENTRIES), `release zip entries ${JSON.stringify(normalized)} != allowed ${JSON.stringify(ALLOWED_ZIP_ENTRIES)}`);
    assert(!normalized.some(n => /\.ccpack$|\.rgba(\.gz)?$|\.pack$|^spec\//i.test(n)), 'release zip contains asset/golden/spec files');
    zipInfo = { path: zipRel.replace(/\\/g, '/'), bytes: zb.length, sha256: sha256(zb), entries: normalized };
    return zipInfo;
});

check('handoff.external-stacks', () => {
    const readme = text('spec/handoff/README.md');
    const rust = text('spec/handoff/rust-m2.md');
    const mac = text('spec/handoff/mac-js-m3.md');
    for (const token of ['1.0', 'spec-v1.0', 'all-skins.ccpack', 'animals.ccpack', 'conformance-runner.cjs', '1,641', '96/96', 'CC_PROTOCOL_DISABLE_CAPABILITIES']) {
        assert(readme.includes(token), `handoff README missing "${token}"`);
    }
    for (const token of ['Direct2D 软件光栅', 'D2D1_RENDER_TARGET_TYPE_SOFTWARE', 'BGRA8', '600×600', 'tiny-skia', '缓存 PNG 编解码', '不是实时矢量光栅', 'Win32', 'Direct2D', 'conformance-runner.cjs', '1,641']) assert(rust.includes(token), `rust-m2 missing "${token}"`);
    assert(!rust.includes('使用 `tiny-skia` 做 600×600 软件光栅'), 'rust-m2 still describes tiny-skia as the live software rasterizer');
    for (const token of ['Mac', 'Canvas', 'conformance-runner.cjs', '1,641', '预乘']) assert(mac.includes(token), `mac-js-m3 missing "${token}"`);
    return { rust: 'spec/handoff/rust-m2.md', macJs: 'spec/handoff/mac-js-m3.md' };
});

if (has('--check-tag')) {
    check('git.spec-tag', () => {
        const r = cp.spawnSync('git', ['for-each-ref', `refs/tags/${EXPECTED.tag}`, '--format=%(objecttype) %(contents)'], {
            cwd: ROOT, encoding: 'utf8',
        });
        assert(r.status === 0 && r.stdout.trim(), `git tag ${EXPECTED.tag} not found`);
        const out = r.stdout;
        assert(out.startsWith('tag '), `${EXPECTED.tag} is not an annotated tag`);
        for (const token of ['format=1.0', 'converter=0.2.0', 'hookCompiler=0.2.0', EXPECTED.packSha256, EXPECTED.manifestSha256]) {
            assert(out.includes(token), `tag annotation missing ${token}`);
        }
        return { tag: EXPECTED.tag, annotationChecked: true };
    });
}

const lock = {
    specVersion: EXPECTED.specVersion,
    tag: EXPECTED.tag,
    formatVersion: EXPECTED.formatVersion,
    converter: EXPECTED.converter,
    hookCompiler: EXPECTED.hookCompiler,
    asset: {
        pack: { path: 'spec/generated/animals.ccpack', bytes: EXPECTED.packBytes, sha256: EXPECTED.packSha256 },
        manifest: { path: 'spec/generated/animals.manifest.json', sha256: EXPECTED.manifestSha256 },
        embedded: { path: 'spec/generated/embedded/animals.ccpack.deflate', bytes: EXPECTED.embeddedBytes, sha256: EXPECTED.embeddedSha256 },
        skins: EXPECTED.skins, pool: { frames: EXPECTED.frames, clips: EXPECTED.clips, hookPrograms: EXPECTED.hookPrograms, capabilities: EXPECTED.capabilities },
    },
};
const passed = checks.filter(c => c.ok).length;
const report = {
    schema: 1,
    specVersion: EXPECTED.specVersion,
    tag: EXPECTED.tag,
    generatedAt: new Date().toISOString(),
    ok: errors.length === 0,
    summary: { total: checks.length, passed, failed: checks.length - passed, skipRecompute: has('--skip-recompute') },
    lock,
    checks,
    zip: zipInfo,
    errors,
};
const outJson = path.resolve(ROOT, opt('--out', 'spec/reports/v1.0-audit.json'));
const outMd = path.resolve(ROOT, opt('--markdown', 'spec/reports/v1.0-audit.md'));
fs.mkdirSync(path.dirname(outJson), { recursive: true });
fs.mkdirSync(path.dirname(outMd), { recursive: true });
fs.writeFileSync(outJson, JSON.stringify(report, null, 2) + '\n');

const lines = [];
lines.push('# 规范 v1.0 交付物与发布审计报告', '');
lines.push(`- 结果：**${report.ok ? 'PASS' : 'FAIL'}**（${passed}/${checks.length}）`);
lines.push(`- 规范版本：\`${EXPECTED.specVersion}\`；标签：\`${EXPECTED.tag}\`；格式：\`${EXPECTED.formatVersion.major}.${EXPECTED.formatVersion.minor}\`；适配器协议：\`1\``);
lines.push(`- 转换器：\`${EXPECTED.converter.name} ${EXPECTED.converter.version}\`；钩子编译器：\`${EXPECTED.hookCompiler}\``);
lines.push(`- 参考包：\`spec/generated/animals.ccpack\`（${EXPECTED.packBytes.toLocaleString('en-US')} B，sha256 \`${EXPECTED.packSha256}\`）`);
lines.push(`- 清单：\`spec/generated/animals.manifest.json\`（sha256 \`${EXPECTED.manifestSha256}\`）`);
lines.push(`- 内嵌包装：\`spec/generated/embedded/animals.ccpack.deflate\`（${EXPECTED.embeddedBytes.toLocaleString('en-US')} B，sha256 \`${EXPECTED.embeddedSha256}\`）`);
lines.push(`- 资产池：${EXPECTED.skins} 款皮肤 / ${EXPECTED.frames.toLocaleString('en-US')} 帧 / ${EXPECTED.clips} 片段 / ${EXPECTED.hookPrograms} 钩子程序 / ${EXPECTED.capabilities} 能力`);
if (zipInfo) lines.push(`- 发行检查 zip：\`${zipInfo.path}\`（${zipInfo.bytes.toLocaleString('en-US')} B，sha256 \`${zipInfo.sha256}\`），条目：${zipInfo.entries.map(e => '`' + e + '`').join('、')}`);
lines.push('', '## 审计项', '', '| 检查 | 结果 | 说明 |', '|---|---|---|');
for (const c of checks) {
    const detail = c.ok ? (c.detail && typeof c.detail === 'object' ? JSON.stringify(c.detail) : String(c.detail ?? '通过')) : c.error;
    lines.push(`| ${c.id} | ${c.ok ? 'PASS' : 'FAIL'} | ${String(detail).replace(/\|/g, '\\|').slice(0, 500)} |`);
}
lines.push('', '## 锁定与标签', '');
lines.push('- 标签 `spec-v1.0` 为 annotated tag，注解记录 `format=1.0`、`converter=0.2.0`、`hookCompiler=0.2.0`、参考包与清单 sha256；发布后可用 `node spec/tools/audit-v1.cjs --check-tag` 复验。');
lines.push('- 版本/哈希锁定与回滚证据见 `spec/reports/compatibility-report.json`、`spec/reports/build-manifest-appcheck.json` 与本报告 `lock` 段。');
lines.push('- 发行 zip 仅允许 `CatCursor.exe`、`LICENSE`、`NOTICE.md`、`README.md`、`README.en.md`；不含独立 `.ccpack`、`.rgba.gz` 黄金帧或 `spec/` 文件；运行时资产仅以单一内嵌资源存在于 exe 内。');
lines.push('- 完整交付物逐项说明见 `spec/DELIVERABLES.md`；跨栈交接见 `spec/handoff/`。');
if (errors.length) { lines.push('', '## 错误', '', ...errors.map(e => `- ${e}`)); }
fs.writeFileSync(outMd, lines.join('\n') + '\n');

console.log(`v1.0 audit: ${report.ok ? 'PASS' : 'FAIL'} (${passed}/${checks.length}) -> ${path.relative(ROOT, outJson).replace(/\\/g, '/')}`);
if (errors.length) {
    for (const e of errors) console.error('ERROR ' + e);
    process.exit(1);
}
