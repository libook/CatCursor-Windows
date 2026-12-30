'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');

const SPEC_DIR = path.resolve(__dirname, '..');
const TOOLS_DIR = path.join(SPEC_DIR, 'tools');
const RUNNER = path.join(TOOLS_DIR, 'conformance-runner.cjs');
const FIXTURE_ADAPTER = path.join(TOOLS_DIR, 'fixture-adapter.cjs');
const SIZE_CLI = path.join(TOOLS_DIR, 'measure-size.cjs');
const VALID_PACK = path.join(SPEC_DIR, 'fixtures', 'valid', 'minimal.ccpack');
const VALID_MANIFEST = path.join(SPEC_DIR, 'fixtures', 'valid', 'minimal.manifest.json');
const INVALID_PACK = path.join(SPEC_DIR, 'fixtures', 'invalid', 'corrupt-hash.ccpack');

const {
  compareL1Result,
  comparePremulRgba,
  evaluateL2Limits,
  L2_LIMITS,
} = require('../tools/lib/compare.cjs');
const { measureSize, BUDGETS } = require('../tools/lib/size.cjs');

function runNode(args, opts = {}) {
  return cp.spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 30000, ...opts });
}

function expectedEval({ highlight = true } = {}) {
  const frame = 3, yawIndex = 1, direction = 1;
  const pose = new Array(70);
  for (let i = 0; i < 70; i++) pose[i] = ((i % 7) * 0.25) + frame * 0.125 + (i === 0 ? yawIndex * 0.5 : 0);
  const drawCommands = [
    { op: 'set_fill', color: '#ff8800ff' },
    { op: 'fill_rect', x: 103, y: 120, width: 40, height: 60 },
    { op: 'fill_circle', index: 0, cx: 300.5, cy: 280.25, radius: 51 },
  ];
  if (highlight) {
    drawCommands.push(
      { op: 'set_stroke', color: '#ffffffff' },
      { op: 'stroke_path', width: 2.5, closed: true },
    );
  }
  return {
    skinKey: 'black',
    clipId: 'clip.idle',
    yawIndex,
    direction,
    frame,
    pose,
    skeleton: { head: [0.5 + frame * 0.01, -1.25, 0.1], pelvis: [0, -0.5, 0], tail: [[0, 0, 0], [0.1, 0.2, 0.3]] },
    geometry: { width: 12.5, height: 18.25, anchor: [300, 300], scale: 2 },
    drawCommands,
    selectedSlot: { slot: 'primary', role: 'idle', clipId: 'clip.idle' },
  };
}

function expectedDegradedEval() {
  return {
    skinKey: 'black', clipId: 'clip.idle', yawIndex: 1, direction: 1, frame: 3,
    pose: new Array(70).fill(0), skeleton: {}, geometry: {}, drawCommands: [], selectedSlot: null,
  };
}

function renderGolden(tmp, name, request) {
  const out = path.join(tmp, name);
  const input = JSON.stringify({ protocolVersion: 1, command: 'render', packPath: VALID_PACK, request, outPath: out });
  const res = cp.spawnSync(process.execPath, [FIXTURE_ADAPTER, 'render'], { input, encoding: 'utf8', timeout: 30000 });
  assert.equal(res.status, 0, res.stderr);
  return out;
}

function writeSelftestSuite(tmp, { l2Image = null, benchThresholds = { 'summary.singleFrameMsP95': 1 }, l2Thresholds = undefined } = {}) {
  const req = { skinKey: 'black', clipId: 'clip.idle', yawIndex: 1, direction: 1, frame: 3, width: 48, height: 32 };
  const goldenImage = l2Image || renderGolden(tmp, 'golden.rgba', req);
  const suite = {
    schemaVersion: 1,
    name: 'fixture selftest',
    l0: {
      fixtures: [
        { id: 'minimal-valid', pack: VALID_PACK, expect: 'pass' },
        { id: 'manifest-valid', pack: VALID_PACK, manifest: VALID_MANIFEST, expect: 'pass' },
        { id: 'corrupt-hash', pack: INVALID_PACK, expect: 'fail', expectCode: 'hash_mismatch' },
      ],
    },
    l1: {
      vectors: [
        {
          id: 'core-eval',
          request: { ...req, useCapabilities: ['cc.fixture.fill.v1'] },
          requires: ['cc.fixture.fill.v1'],
          expected: expectedEval({ highlight: false }),
        },
        {
          id: 'highlight-capability',
          request: { ...req, useCapabilities: ['cc.fixture.highlight.v1'] },
          requires: ['cc.fixture.highlight.v1'],
          expected: expectedEval(),
          expectedWhenMissing: expectedDegradedEval(),
        },
      ],
    },
    l2: {
      ...(l2Thresholds ? { thresholds: l2Thresholds } : {}),
      goldens: [
        {
          id: 'synthetic-frame',
          request: { ...req, useCapabilities: ['cc.fixture.fill.v1'] },
          requires: ['cc.fixture.fill.v1'],
          image: path.basename(goldenImage),
          width: 48,
          height: 32,
        },
      ],
    },
    bench: {
      workloads: ['idle', 'walk'],
      thresholds: benchThresholds,
    },
    size: { pack: path.relative(tmp, VALID_PACK) },
  };
  const suitePath = path.join(tmp, 'selftest.suite.json');
  fs.writeFileSync(suitePath, JSON.stringify(suite, null, 2));
  return suitePath;
}

test('comparePremulRgba matches premultiplied 4-channel metric semantics', () => {
  const W = 4, H = 2, len = W * H * 4;
  const a = Buffer.alloc(len);
  const b = Buffer.alloc(len);
  // Pixel 0 opaque; pixel 1 transparent in both; pixel 2 alpha only in a.
  a.set([10, 20, 30, 255], 0);
  b.set([10, 20, 30, 255], 0);
  a.set([8, 0, 0, 128], 8);
  const identical = comparePremulRgba(a, Buffer.from(a), W, H);
  assert.equal(identical.mae, 0);
  assert.equal(identical.rmse, 0);
  assert.equal(identical.psnr, 99);
  const diff = comparePremulRgba(a, b, W, H);
  assert.equal(diff.unionPixels, 2);
  // diffs: 8,0,0,128 over 2*4 channels
  assert.equal(diff.mae, (8 + 0 + 0 + 128) / 8);
  assert.equal(diff.maxChannelDiff, 128);
  assert.ok(diff.psnr < 40);
  assert.throws(() => comparePremulRgba(Buffer.alloc(3), b, W, H), /size mismatch/);
});

test('evaluateL2Limits uses avgMAE/avgPSNR/worstMAE thresholds', () => {
  const pass = evaluateL2Limits([
    { metrics: { mae: 1.0, psnr: 40 } },
    { metrics: { mae: 1.4, psnr: 35 } },
  ]);
  assert.equal(pass.pass, true);
  assert.equal(pass.avgMae, 1.2);
  assert.equal(pass.worstMae, 1.4);
  assert.equal(pass.limits, L2_LIMITS);
  const failMae = evaluateL2Limits([{ metrics: { mae: 1.6, psnr: 45 } }]);
  assert.equal(failMae.pass, false);
  const failPsnr = evaluateL2Limits([{ metrics: { mae: 0.5, psnr: 30 } }]);
  assert.equal(failPsnr.pass, false);
  const failWorst = evaluateL2Limits([
    { metrics: { mae: 0.2, psnr: 45 } },
    { metrics: { mae: 3.1, psnr: 45 } },
  ]);
  assert.equal(failWorst.pass, false);
});

test('compareL1Result enforces geometry tolerance, command order, ints/colors exact, floats loose', () => {
  const expected = expectedEval();
  assert.equal(compareL1Result(expected, expected).ok, true);

  const within = JSON.parse(JSON.stringify(expected));
  within.pose[1] += 0.00009;
  within.drawCommands[1].x += 0.0009;
  assert.equal(compareL1Result(expected, within).ok, true);

  const badPose = JSON.parse(JSON.stringify(expected));
  badPose.pose[1] += 0.001;
  const rPose = compareL1Result(expected, badPose);
  assert.equal(rPose.ok, false);
  assert.match(rPose.errors[0], /result\.pose\[1\]/);

  const badName = JSON.parse(JSON.stringify(expected));
  badName.drawCommands[0].op = 'stroke_rect';
  assert.equal(compareL1Result(expected, badName).ok, false);

  const badColor = JSON.parse(JSON.stringify(expected));
  badColor.drawCommands[0].color = '#ff8800fe';
  assert.equal(compareL1Result(expected, badColor).ok, false);

  const badIndex = JSON.parse(JSON.stringify(expected));
  badIndex.drawCommands[2].index = 1;
  assert.equal(compareL1Result(expected, badIndex).ok, false);

  const badFloat = JSON.parse(JSON.stringify(expected));
  badFloat.drawCommands[1].x += 0.002;
  assert.equal(compareL1Result(expected, badFloat).ok, false);

  const badOrder = JSON.parse(JSON.stringify(expected));
  [badOrder.drawCommands[0], badOrder.drawCommands[1]] = [badOrder.drawCommands[1], badOrder.drawCommands[0]];
  assert.equal(compareL1Result(expected, badOrder).ok, false);
});

test('fixture adapter implements capabilities/eval/render/bench protocol', () => {
  const caps = runNode([FIXTURE_ADAPTER, 'capabilities']);
  assert.equal(caps.status, 0, caps.stderr);
  const capJson = JSON.parse(caps.stdout);
  assert.equal(capJson.protocolVersion, 1);
  assert.equal(capJson.command, 'capabilities');
  assert.deepEqual(capJson.capabilities, ['cc.fixture.fill.v1', 'cc.fixture.highlight.v1']);
  assert.equal(capJson.formatVersion.major, 1);

  const req = { skinKey: 'black', clipId: 'clip.idle', yawIndex: 1, direction: 1, frame: 3 };
  const evalInput = JSON.stringify({ protocolVersion: 1, command: 'eval', packPath: VALID_PACK, request: { ...req, useCapabilities: ['cc.fixture.fill.v1', 'cc.fixture.highlight.v1'] } });
  const ev = cp.spawnSync(process.execPath, [FIXTURE_ADAPTER, 'eval'], { input: evalInput, encoding: 'utf8' });
  assert.equal(ev.status, 0, ev.stderr);
  const evJson = JSON.parse(ev.stdout);
  assert.equal(evJson.ok, true);
  assert.equal(compareL1Result(expectedEval(), evJson.result).ok, true);
  assert.equal(evJson.result.pose.length, 70);

  const disabled = cp.spawnSync(process.execPath, [FIXTURE_ADAPTER, 'eval'], {
    input: evalInput,
    encoding: 'utf8',
    env: { ...process.env, CC_PROTOCOL_DISABLE_CAPABILITIES: 'cc.fixture.fill.v1' },
  });
  assert.equal(disabled.status, 0);
  const disJson = JSON.parse(disabled.stdout);
  assert.equal(disJson.ok, true);
  assert.deepEqual(disJson.skippedCapabilities, ['cc.fixture.fill.v1']);
  assert.ok(disJson.warnings.length > 0);
  assert.deepEqual(disJson.result.drawCommands, []);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-adapter-test-'));
  try {
    const out = renderGolden(tmp, 'frame.rgba', { ...req, width: 12, height: 8 });
    assert.equal(fs.statSync(out).size, 12 * 8 * 4);
    const benchInput = JSON.stringify({ protocolVersion: 1, command: 'bench', packPath: VALID_PACK, request: { workloads: ['idle'] } });
    const bn = cp.spawnSync(process.execPath, [FIXTURE_ADAPTER, 'bench'], { input: benchInput, encoding: 'utf8' });
    assert.equal(bn.status, 0, bn.stderr);
    const bnJson = JSON.parse(bn.stdout);
    assert.equal(bnJson.ok, true);
    assert.equal(bnJson.result.workloads.length, 1);
    assert.ok(Number.isFinite(bnJson.result.summary.singleFrameMsP50));

    const unsupported = cp.spawnSync(process.execPath, [FIXTURE_ADAPTER, 'bogus'], {
      input: JSON.stringify({ protocolVersion: 1, command: 'bogus' }),
      encoding: 'utf8',
    });
    assert.equal(unsupported.status, 3);
    assert.match(unsupported.stderr, /unknown command/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('conformance runner passes fixture adapter end-to-end and emits JSON+Markdown reports', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-runner-test-'));
  try {
    const suitePath = writeSelftestSuite(tmp);
    const outJson = path.join(tmp, 'report.json');
    const outMd = path.join(tmp, 'report.md');
    const res = runNode([RUNNER, '--adapter', FIXTURE_ADAPTER, '--suite', suitePath, '--pack', VALID_PACK, '--mode', 'all', '--out', outJson, '--markdown', outMd]);
    assert.equal(res.status, 0, `${res.stderr}\n${res.stdout}`);
    const report = JSON.parse(fs.readFileSync(outJson, 'utf8'));
    assert.equal(report.ok, true);
    assert.equal(report.schemaVersion, 1);
    assert.equal(report.mode, 'all');
    assert.equal(report.adapter.ok, true);
    assert.deepEqual(report.adapter.declaredCapabilities, ['cc.fixture.fill.v1', 'cc.fixture.highlight.v1']);
    assert.equal(report.stages.l0.enabled, true);
    assert.equal(report.stages.l0.pass, true);
    assert.equal(report.stages.l0.results.length, 3); // implicit pack.validation deduped against minimal-valid
    assert.equal(report.stages.l1.enabled, true);
    assert.equal(report.stages.l1.pass, true);
    assert.equal(report.stages.l1.results.length, 2);
    assert.ok(report.stages.l1.results.every(r => r.status === 'pass'));
    assert.equal(report.stages.l2.enabled, true);
    assert.equal(report.stages.l2.pass, true);
    assert.equal(report.stages.l2.metrics.sampleCount, 1);
    assert.equal(report.stages.l2.metrics.avgMae, 0);
    assert.equal(report.stages.l2.metrics.avgPsnr, 99);
    assert.equal(report.stages.bench.enabled, true);
    assert.equal(report.stages.bench.pass, true);
    assert.equal(report.stages.bench.result.workloads.length, 2);
    assert.equal(report.stages.size.enabled, true);
    assert.equal(report.stages.size.pass, true);
    assert.ok(report.stages.size.report.pack.rawBytes > 0);
    assert.equal(report.capabilities['cc.fixture.fill.v1'].declared, true);
    assert.equal(report.capabilities['cc.fixture.fill.v1'].pass, 2);
    assert.equal(report.capabilities['cc.fixture.highlight.v1'].pass, 1);
    assert.equal(report.summary.fail, 0);
    assert.equal(report.summary.degradedFail, 0);
    assert.equal(report.environment.dpi, 96);
    assert.equal(report.environment.dpiScale, 1);
    assert.deepEqual(report.requestedStages, ['l0', 'l1', 'l2', 'bench', 'size']);
    assert.ok(report.pack && report.pack.sha256);
    const md = fs.readFileSync(outMd, 'utf8');
    assert.match(md, /Overall: \*\*PASS\*\*/);
    assert.match(md, /Capability grading/);
    assert.match(md, /avgMAE=0\.000/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('disabled capability produces skipped+degradePass, not failure', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-runner-degrade-'));
  try {
    const suitePath = writeSelftestSuite(tmp);
    const outJson = path.join(tmp, 'report.json');
    const res = runNode([RUNNER, '--adapter', FIXTURE_ADAPTER, '--suite', suitePath, '--pack', VALID_PACK, '--mode', 'all', '--disable-capabilities', 'cc.fixture.highlight.v1', '--out', outJson]);
    assert.equal(res.status, 0, res.stderr);
    const report = JSON.parse(fs.readFileSync(outJson, 'utf8'));
    assert.equal(report.ok, true);
    const v = report.stages.l1.results.find(r => r.id === 'highlight-capability');
    assert.equal(v.status, 'skipped');
    assert.equal(v.capabilityMode, 'degrade');
    assert.equal(v.degradeOk, true);
    assert.deepEqual(v.missingCapabilities, ['cc.fixture.highlight.v1']);
    assert.deepEqual(v.skippedCapabilities, ['cc.fixture.highlight.v1']);
    assert.ok(v.warnings.length > 0);
    const cap = report.capabilities['cc.fixture.highlight.v1'];
    assert.equal(cap.declared, false);
    assert.equal(cap.skipped, 1);
    assert.equal(cap.degradedPass, 1);
    assert.equal(cap.degradedFail, 0);
    assert.equal(report.summary.skipped, 1);
    assert.equal(report.summary.degradedPass, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('broken degrade handling fails and reports degradedFail', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-runner-broken-'));
  try {
    const badAdapter = path.join(tmp, 'bad-adapter.cjs');
    fs.writeFileSync(badAdapter, `
      'use strict';
      const cmd = process.argv[2];
      if (cmd === 'capabilities') {
        process.stdout.write(JSON.stringify({ protocolVersion: 1, command: 'capabilities', engine: { name: 'bad', version: '1', stack: 'node' }, formatVersion: { major: 1, minor: 0 }, capabilities: ['cc.fixture.fill.v1'] }));
      } else {
        let s = ''; process.stdin.on('data', c => s += c); process.stdin.on('end', () => {
          process.stdout.write(JSON.stringify({ protocolVersion: 1, command: 'eval', ok: true, result: { pose: [] }, skippedCapabilities: [], warnings: [] }));
        });
      }
    `);
    const suite = {
      schemaVersion: 1,
      name: 'broken-degrade',
      l1: {
        vectors: [{
          id: 'broken',
          request: { skinKey: 'black', clipId: 'clip.idle', yawIndex: 0, direction: 1, frame: 0, useCapabilities: ['cc.fixture.fill.v1'] },
          requires: ['cc.fixture.fill.v1'],
          expected: {},
        }],
      },
    };
    const suitePath = path.join(tmp, 'suite.json');
    fs.writeFileSync(suitePath, JSON.stringify(suite));
    const outJson = path.join(tmp, 'report.json');
    const res = runNode([RUNNER, '--adapter', badAdapter, '--suite', suitePath, '--mode', 'pr', '--disable-capabilities', 'cc.fixture.fill.v1', '--out', outJson]);
    assert.equal(res.status, 1, res.stderr);
    const report = JSON.parse(fs.readFileSync(outJson, 'utf8'));
    assert.equal(report.ok, false);
    const v = report.stages.l1.results[0];
    assert.equal(v.status, 'fail');
    assert.equal(v.degradeOk, false);
    assert.match(v.errors.join(' '), /not reported in skippedCapabilities/);
    assert.equal(report.capabilities['cc.fixture.fill.v1'].degradedFail, 1);
    assert.equal(report.summary.degradedFail, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('L2 golden mismatch and bench threshold failure make runner exit 1', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-runner-fail-'));
  try {
    const req = { skinKey: 'black', clipId: 'clip.idle', yawIndex: 1, direction: 1, frame: 3, width: 48, height: 32 };
    const blackImage = path.join(tmp, 'black.rgba');
    fs.writeFileSync(blackImage, Buffer.alloc(48 * 32 * 4));
    const suitePath = writeSelftestSuite(tmp, { l2Image: blackImage, benchThresholds: { 'summary.singleFrameMsP95': 0.001 } });
    const outJson = path.join(tmp, 'report.json');
    const res = runNode([RUNNER, '--adapter', FIXTURE_ADAPTER, '--suite', suitePath, '--mode', 'release', '--out', outJson]);
    assert.equal(res.status, 1, res.stderr);
    const report = JSON.parse(fs.readFileSync(outJson, 'utf8'));
    assert.equal(report.ok, false);
    assert.equal(report.stages.l2.pass, false);
    assert.ok(report.stages.l2.metrics.avgMae > 1.5);
    assert.equal(report.stages.bench.pass, false);
    assert.match((report.stages.bench.errors || []).join(' '), /bench summary\.singleFrameMsP95/);
    assert.ok(report.summary.stageFailures.includes('l2'));
    assert.ok(report.summary.stageFailures.includes('bench'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('modes select the expected gate subset (pr skips L2/bench, release skips L0/L1)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-runner-modes-'));
  try {
    const suitePath = writeSelftestSuite(tmp);
    const prOut = path.join(tmp, 'pr.json');
    const relOut = path.join(tmp, 'release.json');
    const pr = runNode([RUNNER, '--adapter', FIXTURE_ADAPTER, '--suite', suitePath, '--pack', VALID_PACK, '--mode', 'pr', '--out', prOut]);
    assert.equal(pr.status, 0, pr.stderr);
    const prReport = JSON.parse(fs.readFileSync(prOut, 'utf8'));
    assert.equal(prReport.stages.l0.enabled, true);
    assert.equal(prReport.stages.l1.enabled, true);
    assert.equal(prReport.stages.l2.enabled, false);
    assert.equal(prReport.stages.bench.enabled, false);
    assert.equal(prReport.stages.size.enabled, true);

    const rel = runNode([RUNNER, '--adapter', FIXTURE_ADAPTER, '--suite', suitePath, '--mode', 'release', '--out', relOut]);
    assert.equal(rel.status, 0, rel.stderr);
    const relReport = JSON.parse(fs.readFileSync(relOut, 'utf8'));
    assert.equal(relReport.stages.l0.enabled, false);
    assert.equal(relReport.stages.l1.enabled, false);
    assert.equal(relReport.stages.l2.enabled, true);
    assert.equal(relReport.stages.bench.enabled, true);
    assert.equal(relReport.stages.size.enabled, true);

    // --stages lets a caller run a single stage independently (capability grading included).
    const l1Out = path.join(tmp, 'l1-only.json');
    const l1 = runNode([RUNNER, '--adapter', FIXTURE_ADAPTER, '--suite', suitePath, '--mode', 'all', '--stages', 'l1', '--disable-capabilities', 'cc.fixture.highlight.v1', '--out', l1Out]);
    assert.equal(l1.status, 0, l1.stderr);
    const l1Report = JSON.parse(fs.readFileSync(l1Out, 'utf8'));
    assert.deepEqual(l1Report.requestedStages, ['l1']);
    assert.equal(l1Report.stages.l0.enabled, false);
    assert.equal(l1Report.stages.l1.enabled, true);
    assert.equal(l1Report.stages.l2.enabled, false);
    assert.equal(l1Report.stages.bench.enabled, false);
    assert.equal(l1Report.stages.size.enabled, false);
    assert.equal(l1Report.stages.l1.results.length, 2);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('measure-size computes raw/deflate/zip/engine/capability sizes and budgets', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-size-test-'));
  try {
    const report = measureSize({ packPath: VALID_PACK });
    assert.ok(report.pack.rawBytes > 0);
    assert.ok(report.pack.deflateBytes > 0);
    assert.equal(report.ok, true);
    assert.ok(report.checks.some(c => c.id === 'pack.rawBytes' && c.pass));

    const zip = path.join(tmp, 'big.zip');
    fs.writeFileSync(zip, Buffer.alloc(BUDGETS.releaseZipHardBytes + 1));
    const over = measureSize({ zipPath: zip });
    assert.equal(over.ok, false);
    assert.equal(over.releaseZip.bytes, BUDGETS.releaseZipHardBytes + 1);
    assert.equal(over.checks.find(c => c.id === 'releaseZip.bytes').pass, false);

    const cli = runNode([SIZE_CLI, '--pack', VALID_PACK, '--zip', zip, '--engine-binary', zip, '--engine-source', path.join(TOOLS_DIR, 'lib', 'compare.cjs')]);
    assert.equal(cli.status, 1, cli.stderr);
    const cliJson = JSON.parse(cli.stdout);
    assert.equal(cliJson.ok, false);
    assert.equal(cliJson.engineCore.sourceFiles, 1);
    assert.ok(cliJson.engineCore.sourceLines > 100);

    // Synthetic engine binary over 64 KiB budget: use a small temp file that is fine and verify CLI success.
    const smallExe = path.join(tmp, 'engine.exe');
    fs.writeFileSync(smallExe, Buffer.alloc(1024));
    const okRes = runNode([SIZE_CLI, '--pack', VALID_PACK, '--engine-binary', smallExe]);
    assert.equal(okRes.status, 0, okRes.stderr);
    assert.equal(JSON.parse(okRes.stdout).ok, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('CLI usage errors return exit 2', () => {
  const noAdapter = runNode([RUNNER]);
  assert.equal(noAdapter.status, 2);
  const badArg = runNode([RUNNER, '--adapter', FIXTURE_ADAPTER, '--bogus']);
  assert.equal(badArg.status, 2);
  const badStage = runNode([RUNNER, '--adapter', FIXTURE_ADAPTER, '--stages', 'nope']);
  assert.equal(badStage.status, 2);
  const noSizeInput = runNode([SIZE_CLI]);
  assert.equal(noSizeInput.status, 2);
  const missingSizeInput = runNode([SIZE_CLI, '--pack', path.join(os.tmpdir(), 'definitely-missing.ccpack')]);
  assert.equal(missingSizeInput.status, 2);
});
