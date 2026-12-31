'use strict';
// #34 acceptance: new engine is the only default path; legacy renderer
// switches/exporter/generated headers/manifests/fingerprints are retired;
// CI gates, size gates, compatibility and paired rollback evidence exist.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('migration switches and legacy asset path references are gone', () => {
    const host = read('src/catpack_host.h');
    const graphics = read('src/graphics.h');
    const rigAnimals = read('src/rig/rig_animals.h');
    assert.ok(!/CATCURSOR_NEW_RIG/.test(host));
    assert.ok(!/enabledForSkin/.test(host));
    assert.ok(!/enabledForSkin/.test(graphics));
    assert.ok(/kMaxPacks = 1/.test(host));
    assert.ok(!/rest_clips_gen\.h|animals_gen\.h/.test(graphics + rigAnimals));
    assert.ok(/skinSpecs/.test(rigAnimals), 'skin catalog must read per-skin SPECS from pack');
    assert.ok(!/findRestClip|restClipsFor|ccgen::kSkinCount|port-manifest|known_hooks/.test(host + graphics + rigAnimals));
    const rc = read('src/app.rc');
    assert.equal((rc.match(/IDR_CATPACK\b/g) || []).length, 2);
    assert.ok(/animals\.ccpack\.deflate/.test(rc));
});

test('legacy exporters, generated headers, old manifest and fingerprint table are deleted', () => {
    const gone = [
        'src/rig/animals_gen.h', 'src/rig/rest_clips_gen.h', 'src/rig/port-manifest.json',
        'tools/rig/export_animals.cjs', 'tools/rig/export_rest_clips.cjs', 'tools/rig/known_hooks.json',
        'tools/rig/golden_regress.cjs', 'tests/rig/rig_test.cpp', 'tests/rig/build_test.cmd',
    ];
    for (const rel of gone) assert.equal(fs.existsSync(path.join(ROOT, rel)), false, `${rel} should be deleted`);
    const srcFiles = [];
    const walk = dir => {
        for (const n of fs.readdirSync(dir)) {
            const p = path.join(dir, n);
            const st = fs.statSync(p);
            if (st.isDirectory()) walk(p);
            else if (/\.(h|cpp)$/.test(n)) srcFiles.push(p);
        }
    };
    walk(path.join(ROOT, 'src'));
    for (const f of srcFiles) {
        const s = fs.readFileSync(f, 'utf8');
        assert.ok(!/#include\s+".*(animals_gen|rest_clips_gen)\.h"/.test(s), `${f} still includes a legacy generated header`);
    }
});

test('CI workflows gate PR on --check/L0/L1/size and nightly/release on L2/median bench', () => {
    const wf = read('.github/workflows/spec-gates.yml');
    assert.ok(/pull_request:/.test(wf));
    assert.ok(/--check/.test(wf));
    assert.ok(/--pack spec\/generated\/all-skins\.ccpack[^\n]*--stages l0,l1/.test(wf), 'L1 fixture gate must use all-skins pack');
    assert.ok(/--pack spec\/generated\/animals\.ccpack[^\n]*--stages l0,l2/.test(wf), 'L2 gate must use production animals pack');
    assert.ok(/bench-gate\.cjs --runs 3/.test(wf));
    assert.ok(/check-size-gate\.cjs/.test(wf));
    assert.ok(/schedule:/.test(wf));
    assert.ok(/npm ci --prefix tools/.test(wf), 'spec-gates workflow must install conversion dependencies');
    assert.ok(/fetch-depth: 0/.test(wf), 'spec-gates workflow needs full git history for upstream.commit');
    assert.ok(/node --test --test-concurrency=1/.test(wf), 'spec-gates tests must build shared adapter serially');
    const release = read('.github/workflows/release.yml');
    assert.ok(/spec-release-gates|conformance-runner|bench-gate/.test(release), 'release workflow must run deep spec gates');
    assert.ok(/--pack spec\/generated\/all-skins\.ccpack[^\n]*--stages l0,l1/.test(release), 'release L1 gate must use all-skins pack');
    assert.ok(/--pack spec\/generated\/animals\.ccpack[^\n]*--stages l0,l2/.test(release), 'release L2 gate must use production animals pack');
    assert.ok(/npm ci --prefix tools/.test(release), 'release workflow must install conversion dependencies');
    assert.ok(/fetch-depth: 0/.test(release), 'release workflow needs full git history for upstream.commit');
});

test('size, compatibility and rollback gate reports pass', () => {
    const size = cp.spawnSync(process.execPath, [path.join(ROOT, 'spec', 'tools', 'check-size-gate.cjs')], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
    assert.equal(size.status, 0, size.stderr + size.stdout);
    const sj = JSON.parse(size.stdout);
    assert.equal(sj.ok, true);
    assert.equal(sj.checks.animals.rawOk, true);
    assert.equal(sj.checks.animals.deflateOk, true);
    assert.equal(sj.checks.batch4.rawOk, true);
    assert.equal(sj.checks.batch4.deflateOk, true);

    const compatPath = path.join(ROOT, 'spec', 'reports', 'compatibility-report.json');
    assert.ok(fs.existsSync(compatPath), 'compatibility-report.json missing');
    const compat = JSON.parse(fs.readFileSync(compatPath, 'utf8'));
    assert.equal(compat.ok, true);
    for (const k of ['packHashAndVersionLock', 'highMajorRejected', 'unknownCapabilitySkipped', 'pairedRollback'])
        assert.equal(compat.gates[k].ok, true, `${k} gate failed`);

    const perfPath = path.join(ROOT, 'spec', 'reports', 'performance-report.json');
    assert.ok(fs.existsSync(perfPath), 'performance-report.json missing');
    const perf = JSON.parse(fs.readFileSync(perfPath, 'utf8'));
    assert.equal(perf.ok, true);
    assert.equal(perf.runs, 3);
    assert.ok(perf.checks.singleFrameMsP50 && perf.checks.singleFrameMsP95 && perf.checks.firstFrameMs);
});
