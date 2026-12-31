'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const {
  compareL1Result,
  comparePremulRgba,
  evaluateL2Limits,
  L2_LIMITS,
} = require('./compare.cjs');
const { measureSize } = require('./size.cjs');

const PROTOCOL_VERSION = 1;
const VALIDATOR_PATH = path.resolve(__dirname, '..', 'validate-pack.cjs');
const CAP_DISABLE_ENV = 'CC_PROTOCOL_DISABLE_CAPABILITIES';

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function adapterLaunch(adapterPath) {
  const abs = path.resolve(adapterPath);
  if (/\.(cjs|js|mjs)$/i.test(abs)) {
    return { command: process.execPath, prefixArgs: [abs] };
  }
  return { command: abs, prefixArgs: [] };
}

function spawnAdapter(adapterPath, argv, input, { env = {}, timeoutMs = 60000 } = {}) {
  const { command, prefixArgs } = adapterLaunch(adapterPath);
  const res = cp.spawnSync(command, [...prefixArgs, ...argv], {
    input: input === undefined ? undefined : JSON.stringify(input),
    encoding: 'utf8',
    env: { ...process.env, ...env },
    timeout: timeoutMs,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  return {
    status: res.status,
    signal: res.signal,
    error: res.error ? String(res.error.message || res.error) : null,
    stdout: res.stdout || '',
    stderr: res.stderr || '',
  };
}

function parseJsonOutput(spawnResult, { allowNonZero = false } = {}) {
  if (spawnResult.error) throw new Error(`adapter spawn failed: ${spawnResult.error}`);
  if (spawnResult.signal) throw new Error(`adapter killed by signal ${spawnResult.signal}`);
  if (!allowNonZero && spawnResult.status !== 0) {
    throw new Error(`adapter exited ${spawnResult.status}: ${(spawnResult.stderr || spawnResult.stdout).trim().slice(0, 800)}`);
  }
  const text = spawnResult.stdout.trim();
  if (!text) {
    if (allowNonZero && spawnResult.status !== 0) {
      throw new Error(`adapter exited ${spawnResult.status} without JSON: ${spawnResult.stderr.trim().slice(0, 400)}`);
    }
    throw new Error(`adapter produced no JSON output (exit ${spawnResult.status}): ${spawnResult.stderr.trim().slice(0, 400)}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    throw new Error(`adapter output is not valid JSON: ${e.message}; stdout=${text.slice(0, 400)}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('adapter JSON output must be an object');
  }
  if (allowNonZero && spawnResult.status !== 0) parsed.__exitCode = spawnResult.status;
  return parsed;
}

function validateEnvelope(resp, expectedCommand, errors) {
  if (resp.protocolVersion !== PROTOCOL_VERSION) errors.push(`protocolVersion ${JSON.stringify(resp.protocolVersion)} != ${PROTOCOL_VERSION}`);
  if (resp.command !== undefined && resp.command !== expectedCommand) errors.push(`command ${JSON.stringify(resp.command)} != ${expectedCommand}`);
  if (resp.ok !== true) errors.push(`adapter returned ok=${JSON.stringify(resp.ok)}${resp.errorCode ? ` [${resp.errorCode}]` : ''}${resp.error ? `: ${resp.error}` : ''}${resp.__exitCode ? ` (exit ${resp.__exitCode})` : ''}`);
  if (resp.skippedCapabilities !== undefined && !Array.isArray(resp.skippedCapabilities)) errors.push('skippedCapabilities must be an array');
  if (resp.warnings !== undefined && !Array.isArray(resp.warnings)) errors.push('warnings must be an array');
}

function invokeAdapter(adapterPath, command, envelopeBody, opts = {}) {
  const env = opts.disableCapabilities?.length
    ? { [CAP_DISABLE_ENV]: opts.disableCapabilities.join(',') }
    : {};
  const input = { protocolVersion: PROTOCOL_VERSION, command, ...envelopeBody };
  const sr = spawnAdapter(adapterPath, [command], input, { env, timeoutMs: opts.timeoutMs });
  const resp = parseJsonOutput(sr, { allowNonZero: true });
  const errors = [];
  validateEnvelope(resp, command, errors);
  return { resp, errors, spawn: sr };
}

function queryCapabilities(adapterPath, opts = {}) {
  const env = opts.disableCapabilities?.length
    ? { [CAP_DISABLE_ENV]: opts.disableCapabilities.join(',') }
    : {};
  const sr = spawnAdapter(adapterPath, ['capabilities'], undefined, { env, timeoutMs: opts.timeoutMs });
  const resp = parseJsonOutput(sr);
  const errors = [];
  if (resp.protocolVersion !== PROTOCOL_VERSION) errors.push(`protocolVersion ${JSON.stringify(resp.protocolVersion)} != ${PROTOCOL_VERSION}`);
  if (resp.command !== undefined && resp.command !== 'capabilities') errors.push(`command ${JSON.stringify(resp.command)} != capabilities`);
  if (!resp.engine || typeof resp.engine !== 'object') errors.push('missing engine object');
  if (!resp.formatVersion || typeof resp.formatVersion !== 'object') errors.push('missing formatVersion object');
  else if (resp.formatVersion.major !== 1) errors.push(`unsupported formatVersion.major ${JSON.stringify(resp.formatVersion.major)} (expected 1)`);
  if (!Array.isArray(resp.capabilities) || resp.capabilities.some(c => typeof c !== 'string')) {
    errors.push('capabilities must be a string array');
  }
  const disabled = new Set(opts.disableCapabilities || []);
  const declared = (Array.isArray(resp.capabilities) ? resp.capabilities : []).filter(c => !disabled.has(c));
  return { resp, errors, declared };
}

function runValidatorCli(packPath, manifestPath, timeoutMs) {
  const args = [VALIDATOR_PATH, path.resolve(packPath), '--json'];
  if (manifestPath) args.push('--manifest', path.resolve(manifestPath));
  const res = cp.spawnSync(process.execPath, args, {
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
  });
  let parsed = null;
  try {
    if (res.stdout && res.stdout.trim()) parsed = JSON.parse(res.stdout);
  } catch {
    parsed = null;
  }
  return {
    exitCode: res.status,
    signal: res.signal,
    parseError: res.error ? String(res.error.message || res.error) : null,
    parsed,
    stderr: res.stderr || '',
  };
}

function resolveMaybe(baseDir, p) {
  if (!p) return p;
  return path.isAbsolute(p) ? p : path.resolve(baseDir, p);
}

function loadSuite(suitePath) {
  if (!suitePath) {
    return { suite: { schemaVersion: 1, name: 'default', l0: { fixtures: [] }, l1: { vectors: [] }, l2: { goldens: [] } }, baseDir: process.cwd(), filePath: null };
  }
  const abs = path.resolve(suitePath);
  const suite = JSON.parse(fs.readFileSync(abs, 'utf8'));
  if (!suite || typeof suite !== 'object' || Array.isArray(suite)) throw new Error('suite must be a JSON object');
  if (suite.schemaVersion !== 1) throw new Error(`unsupported suite schemaVersion ${JSON.stringify(suite.schemaVersion)}`);
  return { suite, baseDir: path.dirname(abs), filePath: abs };
}

function makeEmptyResult(id, level, extra = {}) {
  return { id, level, status: 'fail', capabilityMode: 'native', requires: [], missingCapabilities: [], errors: [], ...extra };
}

const ALL_STAGES = Object.freeze(['l0', 'l1', 'l2', 'bench', 'size']);

function runConformance({
  adapterPath,
  suitePath = null,
  packPath = null,
  mode = 'all',
  stages = null,
  disableCapabilities = [],
  timeoutMs = 60000,
  now = () => new Date(),
} = {}) {
  if (!adapterPath) throw new Error('adapterPath is required');
  if (!['pr', 'release', 'all'].includes(mode)) throw new Error(`invalid mode: ${mode}`);
  if (stages != null) {
    if (!Array.isArray(stages) || stages.length === 0) throw new Error('stages must be a non-empty array');
    for (const s of stages) if (!ALL_STAGES.includes(s)) throw new Error(`invalid stage: ${s}`);
  }
  const selectedStages = new Set(stages || ({
    pr: ['l0', 'l1', 'size'],
    release: ['l2', 'bench', 'size'],
    all: ['l0', 'l1', 'l2', 'bench', 'size'],
  }[mode]));
  const { suite, baseDir, filePath: suiteAbs } = loadSuite(suitePath);
  const cliPack = packPath ? path.resolve(packPath) : null;
  const suitePack = suite.packPath ? resolveMaybe(baseDir, suite.packPath) : null;
  const defaultPack = cliPack || suitePack || null;

  const report = {
    schemaVersion: 1,
    tool: { name: 'cc-conformance-runner', version: '1.0.0' },
    generatedAt: now().toISOString(),
    mode,
    requestedStages: ALL_STAGES.filter(s => selectedStages.has(s)),
    suite: { name: suite.name || 'unnamed', path: suiteAbs },
    pack: null,
    adapter: { path: path.resolve(adapterPath), ok: false, engine: null, protocolVersion: null, formatVersion: null, declaredCapabilities: [] },
    environment: {
      platform: process.platform,
      arch: process.arch,
      node: process.version,
      release: os.release(),
      cpuModel: os.cpus()?.[0]?.model || null,
      cpuCount: os.cpus()?.length || 0,
      totalMemoryBytes: os.totalmem(),
      dpi: null,
      dpiScale: null,
    },
    stages: {
      l0: { enabled: false, pass: true, results: [] },
      l1: { enabled: false, pass: true, results: [] },
      l2: { enabled: false, pass: true, results: [], metrics: null },
      bench: { enabled: false, pass: true, result: null },
      size: { enabled: false, pass: true, report: null },
    },
    summary: { pass: 0, fail: 0, skipped: 0, degradedPass: 0, degradedFail: 0 },
    capabilities: {},
    errors: [],
    ok: false,
  };

  if (defaultPack) {
    try {
      const buf = fs.readFileSync(defaultPack);
      report.pack = { path: defaultPack, bytes: buf.length, sha256: sha256Buffer(buf) };
    } catch (e) {
      report.errors.push(`cannot read pack ${defaultPack}: ${e.message}`);
      report.pack = { path: defaultPack, bytes: 0, sha256: null };
    }
  }

  let capsResult;
  try {
    capsResult = queryCapabilities(adapterPath, { disableCapabilities, timeoutMs });
  } catch (e) {
    report.errors.push(`capabilities failed: ${e.message}`);
    capsResult = null;
  }
  let declaredSet = new Set();
  if (capsResult) {
    report.adapter.ok = capsResult.errors.length === 0;
    report.adapter.protocolVersion = capsResult.resp.protocolVersion ?? null;
    report.adapter.formatVersion = capsResult.resp.formatVersion ?? null;
    report.adapter.engine = capsResult.resp.engine ?? null;
    report.adapter.declaredCapabilities = [...declaredSet];
    if (capsResult.resp.environment && typeof capsResult.resp.environment === 'object') {
      const env = capsResult.resp.environment;
      if (typeof env.dpi === 'number' && Number.isFinite(env.dpi)) report.environment.dpi = env.dpi;
      if (typeof env.dpiScale === 'number' && Number.isFinite(env.dpiScale)) report.environment.dpiScale = env.dpiScale;
    }
    if (capsResult.errors.length) report.errors.push(...capsResult.errors.map(e => `capabilities: ${e}`));
    declaredSet = new Set(capsResult.declared);
    report.adapter.declaredCapabilities = [...declaredSet].sort();
    for (const id of declaredSet) {
      report.capabilities[id] = { declared: true, pass: 0, fail: 0, skipped: 0, degradedPass: 0, degradedFail: 0 };
    }
  }

  const runL0 = selectedStages.has('l0');
  const runL1 = selectedStages.has('l1');
  const runL2 = selectedStages.has('l2');
  const runBench = selectedStages.has('bench');
  const runSize = selectedStages.has('size');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-conformance-'));
  const ensureCapEntry = (id, declared = declaredSet.has(id)) => {
    if (!report.capabilities[id]) {
      report.capabilities[id] = { declared, pass: 0, fail: 0, skipped: 0, degradedPass: 0, degradedFail: 0 };
    }
    return report.capabilities[id];
  };

  try {
    if (runL0) {
      report.stages.l0.enabled = true;
      const fixtures = [];
      if (Array.isArray(suite.l0?.fixtures)) fixtures.push(...suite.l0.fixtures);
      if (defaultPack) {
        const already = fixtures.some(f => path.resolve(resolveMaybe(baseDir, f.pack)) === defaultPack);
        if (!already) fixtures.push({ id: 'pack.validation', pack: defaultPack, expect: 'pass' });
      }
      for (const f of fixtures) {
        const start = Date.now();
        const res = makeEmptyResult(f.id || `l0-${report.stages.l0.results.length}`, 'L0', { status: 'pass' });
        const expect = f.expect || 'pass';
        const p = resolveMaybe(baseDir, f.pack || defaultPack);
        if (!p) {
          res.status = 'fail';
          res.errors.push('L0 fixture has no pack path');
        } else {
          const manifest = f.manifest ? resolveMaybe(baseDir, f.manifest) : null;
          const v = runValidatorCli(p, manifest, timeoutMs);
          res.validator = { exitCode: v.exitCode, ok: v.parsed?.ok ?? null, errors: (v.parsed?.errors || []).map(e => e.code), warnings: (v.parsed?.warnings || []).map(w => w.code) };
          if (v.parseError) res.errors.push(`validator spawn failed: ${v.parseError}`);
          if (expect === 'pass') {
            if (v.exitCode !== 0) {
              res.status = 'fail';
              res.errors.push(`validator exited ${v.exitCode}, expected 0${v.parsed?.errors?.[0] ? `: ${v.parsed.errors[0].code} ${v.parsed.errors[0].message}` : ''}`);
            }
          } else if (expect === 'fail') {
            if (v.exitCode === 0) {
              res.status = 'fail';
              res.errors.push('validator passed but fixture expected failure');
            }
            if (f.expectCode && !(v.parsed?.errors || []).some(e => e.code === f.expectCode)) {
              res.status = 'fail';
              res.errors.push(`validator did not report expected code ${f.expectCode}`);
            }
          } else {
            res.status = 'fail';
            res.errors.push(`unknown fixture expectation ${JSON.stringify(expect)}`);
          }
        }
        res.durationMs = Date.now() - start;
        report.stages.l0.results.push(res);
        if (res.status === 'fail') report.stages.l0.pass = false;
      }
    }

    if (runL1) {
      report.stages.l1.enabled = true;
      const vectors = Array.isArray(suite.l1?.vectors) ? suite.l1.vectors : [];
      for (const v of vectors) {
        const start = Date.now();
        const requires = Array.isArray(v.requires) ? v.requires : [];
        const missing = requires.filter(c => !declaredSet.has(c));
        for (const c of requires) ensureCapEntry(c);
        const res = makeEmptyResult(v.id || `l1-${report.stages.l1.results.length}`, 'L1', { requires, missingCapabilities: missing });
        const pack = v.request?.packPath ? resolveMaybe(baseDir, v.request.packPath) : defaultPack;
        const request = { ...(v.request || {}), ...(pack ? { packPath: pack } : {}) };
        delete request.packPathFromSuite;
        try {
          const { resp, errors } = invokeAdapter(adapterPath, 'eval', { packPath: pack || null, request }, { disableCapabilities, timeoutMs });
          const skippedCaps = Array.isArray(resp.skippedCapabilities) ? resp.skippedCapabilities : [];
          const warnings = Array.isArray(resp.warnings) ? resp.warnings : [];
          if (missing.length) {
            res.capabilityMode = 'degrade';
            const degradeErrors = [];
            degradeErrors.push(...errors);
            for (const c of missing) {
              if (!skippedCaps.includes(c)) degradeErrors.push(`missing capability ${c} was not reported in skippedCapabilities`);
            }
            if (warnings.length === 0) degradeErrors.push('missing capability produced no warning');
            if (v.expectedWhenMissing && degradeErrors.length === 0) {
              const cmp = compareL1Result(v.expectedWhenMissing, resp.result);
              if (!cmp.ok) degradeErrors.push(...cmp.errors);
            }
            res.warnings = warnings;
            res.skippedCapabilities = skippedCaps;
            if (degradeErrors.length) {
              res.status = 'fail';
              res.degradeOk = false;
              res.errors.push(...degradeErrors);
            } else {
              res.status = 'skipped';
              res.degradeOk = true;
              res.reason = 'missing_capability_degrade_ok';
            }
          } else {
            if (errors.length) {
              res.status = 'fail';
              res.errors.push(...errors);
            } else if (!v.expected) {
              res.status = 'fail';
              res.errors.push('L1 vector has no expected result');
            } else {
              const cmp = compareL1Result(v.expected, resp.result);
              res.result = resp.result;
              res.warnings = warnings;
              res.skippedCapabilities = skippedCaps;
              if (!cmp.ok) {
                res.status = 'fail';
                res.errors.push(...cmp.errors.slice(0, 30));
                if (cmp.errors.length > 30) res.errors.push(`... and ${cmp.errors.length - 30} more differences`);
              } else {
                res.status = 'pass';
              }
            }
          }
        } catch (e) {
          res.status = 'fail';
          res.errors.push(e.message);
        }
        res.durationMs = Date.now() - start;
        report.stages.l1.results.push(res);
        if (res.status === 'fail') report.stages.l1.pass = false;
        for (const c of requires) {
          const ce = ensureCapEntry(c);
          if (missing.includes(c)) {
            if (res.capabilityMode === 'degrade') {
              if (res.degradeOk) { ce.skipped++; ce.degradedPass++; }
              else { ce.fail++; ce.degradedFail++; }
            }
          } else if (res.status === 'pass') ce.pass++;
          else if (res.status === 'fail') ce.fail++;
        }
      }
    }

    if (runL2) {
      report.stages.l2.enabled = true;
      const goldens = Array.isArray(suite.l2?.goldens) ? suite.l2.goldens : [];
      const limits = { ...L2_LIMITS, ...(suite.l2?.thresholds || {}) };
      const metricSamples = [];
      let l2HardFail = false;
      for (const g of goldens) {
        const start = Date.now();
        const requires = Array.isArray(g.requires) && g.requires.length
          ? g.requires
          : (typeof g.capability === 'string' && g.capability ? [g.capability] : []);
        const missing = requires.filter(c => !declaredSet.has(c));
        for (const c of requires) ensureCapEntry(c);
        const res = makeEmptyResult(g.id || `l2-${report.stages.l2.results.length}`, 'L2', { requires, missingCapabilities: missing });
        const pack = g.request?.packPath ? resolveMaybe(baseDir, g.request.packPath) : defaultPack;
        const request = { ...(g.request || {}), ...(pack ? { packPath: pack } : {}) };
        const width = Number(g.width || request.width || 600);
        const height = Number(g.height || request.height || 600);
        const outPath = path.join(tmpDir, `${res.id.replace(/[^a-zA-Z0-9_.-]/g, '_')}-${report.stages.l2.results.length}.rgba`);
        try {
          const { resp, errors } = invokeAdapter(adapterPath, 'render', { packPath: pack || null, request, outPath }, { disableCapabilities, timeoutMs });
          const skippedCaps = Array.isArray(resp.skippedCapabilities) ? resp.skippedCapabilities : [];
          const warnings = Array.isArray(resp.warnings) ? resp.warnings : [];
          if (missing.length) {
            res.capabilityMode = 'degrade';
            const degradeErrors = [...errors];
            for (const c of missing) if (!skippedCaps.includes(c)) degradeErrors.push(`missing capability ${c} not in skippedCapabilities`);
            if (warnings.length === 0) degradeErrors.push('missing capability produced no warning');
            if (!fs.existsSync(outPath)) degradeErrors.push('degrade render did not produce an output image');
            else {
              const sz = fs.statSync(outPath).size;
              if (sz !== width * height * 4) degradeErrors.push(`degrade render output size ${sz} != ${width * height * 4}`);
            }
            res.warnings = warnings;
            res.skippedCapabilities = skippedCaps;
            if (degradeErrors.length) {
              res.status = 'fail';
              res.degradeOk = false;
              res.errors.push(...degradeErrors);
            } else {
              res.status = 'skipped';
              res.degradeOk = true;
              res.reason = 'missing_capability_degrade_ok';
            }
          } else if (errors.length) {
            res.status = 'fail';
            res.errors.push(...errors);
          } else if (!g.image) {
            res.status = 'fail';
            res.errors.push('L2 golden has no expected image path');
          } else {
            const meta = resp.result || {};
            if (meta.width !== width || meta.height !== height || meta.format !== 'rgba8-premul') {
              res.errors.push(`render metadata mismatch: width=${meta.width} height=${meta.height} format=${meta.format}`);
            }
            if (!fs.existsSync(outPath)) {
              res.errors.push('render did not write output file');
            } else {
              const actual = fs.readFileSync(outPath);
              const expPath = resolveMaybe(baseDir, g.image);
              let expected = fs.readFileSync(expPath);
              if (/\.gz$/i.test(expPath)) expected = zlib.gunzipSync(expected);
              if (g.imageSha256 && sha256Buffer(expected) !== g.imageSha256) {
                throw new Error(`golden image sha256 mismatch for ${res.id}`);
              }
              if (g.imageBytes !== undefined && expected.length !== g.imageBytes) {
                throw new Error(`golden image length ${expected.length} != expected ${g.imageBytes} for ${res.id}`);
              }
              try {
                const metrics = comparePremulRgba(actual, expected, width, height);
                res.metrics = metrics;
                metricSamples.push({ id: res.id, metrics });
              } catch (e) {
                res.errors.push(e.message);
              }
            }
            res.status = res.errors.length ? 'fail' : 'pass';
          }
        } catch (e) {
          res.status = 'fail';
          res.errors.push(e.message);
        }
        if (res.status === 'fail') l2HardFail = true;
        res.durationMs = Date.now() - start;
        report.stages.l2.results.push(res);
        for (const c of requires) {
          const ce = ensureCapEntry(c);
          if (missing.includes(c)) {
            if (res.capabilityMode === 'degrade') {
              if (res.degradeOk) { ce.skipped++; ce.degradedPass++; }
              else { ce.fail++; ce.degradedFail++; }
            }
          } else if (res.status === 'pass') ce.pass++;
          else if (res.status === 'fail') ce.fail++;
        }
      }
      const verdict = evaluateL2Limits(metricSamples, limits);
      report.stages.l2.metrics = {
        sampleCount: metricSamples.length,
        skippedCount: report.stages.l2.results.filter(r => r.status === 'skipped').length,
        ...verdict,
      };
      report.stages.l2.pass = !l2HardFail && verdict.pass;
      if (!metricSamples.length && !l2HardFail) {
        report.stages.l2.skipped = true;
        report.stages.l2.reason = goldens.length ? 'all_samples_capability_skipped' : 'no_goldens_in_suite';
        report.stages.l2.pass = true;
      }
    }

    if (runBench) {
      report.stages.bench.enabled = true;
      if (!suite.bench) {
        report.stages.bench.skipped = true;
        report.stages.bench.reason = 'no_bench_section_in_suite';
      } else {
        try {
          const benchReq = { ...(suite.bench.request || {}), packPath: defaultPack || null };
          if (suite.bench.workloads) benchReq.workloads = suite.bench.workloads;
          const { resp, errors } = invokeAdapter(adapterPath, 'bench', { packPath: defaultPack || null, request: benchReq }, { disableCapabilities, timeoutMs });
          report.stages.bench.result = resp.result ?? null;
          if (errors.length) {
            report.stages.bench.pass = false;
            report.stages.bench.errors = errors;
          } else if (!resp.result || typeof resp.result !== 'object') {
            report.stages.bench.pass = false;
            report.stages.bench.errors = ['bench response missing result object'];
          } else {
            const thresholdErrors = [];
            const thresholds = suite.bench.thresholds || {};
            for (const [metricPath, expected] of Object.entries(thresholds)) {
              const actual = metricPath.split('.').reduce((v, k) => (v == null ? undefined : v[k]), resp.result);
              if (typeof actual !== 'number' || !Number.isFinite(actual)) {
                thresholdErrors.push(`bench metric ${metricPath} missing or non-finite`);
              } else if (typeof expected === 'number' && expected <= 0 && metricPath.toLowerCase().includes('psnr')) {
                thresholdErrors.push(`invalid threshold config for ${metricPath}`);
              } else if (typeof expected === 'number' && metricPath.toLowerCase().includes('psnr')) {
                if (actual < expected) thresholdErrors.push(`bench ${metricPath}=${actual} < ${expected}`);
              } else if (typeof expected === 'number' && actual > expected) {
                thresholdErrors.push(`bench ${metricPath}=${actual} > ${expected}`);
              }
            }
            if (thresholdErrors.length) {
              report.stages.bench.pass = false;
              report.stages.bench.errors = thresholdErrors;
            }
          }
        } catch (e) {
          report.stages.bench.pass = false;
          report.stages.bench.errors = [e.message];
        }
      }
    }

    if (runSize) {
      const sizeCfg = suite.size || {};
      const sizeArgs = {};
      const p = sizeCfg.pack ? resolveMaybe(baseDir, sizeCfg.pack) : defaultPack;
      if (p) sizeArgs.packPath = p;
      if (sizeCfg.zip) sizeArgs.zipPath = resolveMaybe(baseDir, sizeCfg.zip);
      if (sizeCfg.engineBinary) sizeArgs.engineBinaryPath = resolveMaybe(baseDir, sizeCfg.engineBinary);
      if (Array.isArray(sizeCfg.engineSource)) sizeArgs.engineSourcePaths = sizeCfg.engineSource.map(x => resolveMaybe(baseDir, x));
      if (sizeCfg.capabilityBinary) sizeArgs.capabilityBinaryPath = resolveMaybe(baseDir, sizeCfg.capabilityBinary);
      if (Array.isArray(sizeCfg.capabilitySource)) sizeArgs.capabilitySourcePaths = sizeCfg.capabilitySource.map(x => resolveMaybe(baseDir, x));
      const hasInput = Object.keys(sizeArgs).length > 0;
      if (hasInput) {
        report.stages.size.enabled = true;
        try {
          const sizeReport = measureSize(sizeArgs);
          report.stages.size.report = sizeReport;
          report.stages.size.pass = sizeReport.ok;
        } catch (e) {
          report.stages.size.pass = false;
          report.stages.size.errors = [e.message];
        }
      } else {
        report.stages.size.skipped = true;
        report.stages.size.reason = 'no_pack_or_size_inputs';
      }
    }
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }

  // Aggregate summary and overall verdict.
  const allResults = [
    ...report.stages.l0.results,
    ...report.stages.l1.results,
    ...report.stages.l2.results,
  ];
  for (const r of allResults) {
    if (r.status === 'pass') report.summary.pass++;
    else if (r.status === 'skipped') report.summary.skipped++;
    else report.summary.fail++;
    if (r.capabilityMode === 'degrade') {
      if (r.degradeOk) report.summary.degradedPass++;
      else report.summary.degradedFail++;
    }
  }
  const stageFailures = [];
  for (const [name, st] of Object.entries(report.stages)) {
    if (st.enabled && !st.pass) stageFailures.push(name);
  }
  if (!report.adapter.ok) stageFailures.push('adapter.capabilities');
  report.ok = stageFailures.length === 0 && report.errors.length === 0;
  report.summary.stageFailures = stageFailures;
  return report;
}

function markdownReport(report) {
  const lines = [];
  lines.push(`# Conformance report: ${report.suite.name} (${report.mode})`, '');
  lines.push(`- Overall: **${report.ok ? 'PASS' : 'FAIL'}**`);
  if (report.adapter.engine) lines.push(`- Engine: ${report.adapter.engine.name || '?'} ${report.adapter.engine.version || ''} (${report.adapter.engine.stack || '?'})`);
  lines.push(`- Declared capabilities: ${report.adapter.declaredCapabilities.length ? report.adapter.declaredCapabilities.join(', ') : '(none)'}`);
  lines.push(`- Summary: ${report.summary.pass} pass, ${report.summary.fail} fail, ${report.summary.skipped} skipped, ${report.summary.degradedPass} degrade-pass`, '');
  lines.push('| Stage | Enabled | Verdict | Pass | Fail | Skipped |', '|---|:---:|:---:|---:|---:|---:|');
  for (const [name, st] of Object.entries(report.stages)) {
    const rs = st.results || [];
    const pass = rs.filter(r => r.status === 'pass').length;
    const fail = rs.filter(r => r.status === 'fail').length;
    const skip = rs.filter(r => r.status === 'skipped').length;
    const verdict = !st.enabled ? 'n/a' : (st.skipped ? 'skipped' : (st.pass ? 'PASS' : 'FAIL'));
    lines.push(`| ${name} | ${st.enabled ? 'yes' : 'no'} | ${verdict} | ${pass} | ${fail} | ${skip} |`);
  }
  if (report.stages.l2.metrics) {
    const m = report.stages.l2.metrics;
    lines.push('', `L2 metrics: samples=${m.sampleCount} avgMAE=${m.avgMae.toFixed(3)} (<=${m.limits.avgMae}) avgPSNR=${m.avgPsnr.toFixed(2)}dB (>=${m.limits.avgPsnr}) worstMAE=${m.worstMae.toFixed(3)} (<=${m.limits.worstMae})`);
  }
  const capEntries = Object.entries(report.capabilities);
  if (capEntries.length) {
    lines.push('', '## Capability grading', '', '| Capability | Declared | Pass | Fail | Skipped | Degrade pass | Degrade fail |', '|---|:---:|---:|---:|---:|---:|---:|');
    for (const [id, c] of capEntries) lines.push(`| ${id} | ${c.declared ? 'yes' : 'no'} | ${c.pass} | ${c.fail} | ${c.skipped} | ${c.degradedPass} | ${c.degradedFail} |`);
  }
  const failures = [...report.stages.l0.results, ...report.stages.l1.results, ...report.stages.l2.results].filter(r => r.status === 'fail');
  if (failures.length) {
    lines.push('', '## Failures', '');
    for (const f of failures) {
      lines.push(`- **${f.id}** (${f.level}): ${(f.errors || ['failed']).slice(0, 5).join('; ')}`);
    }
  }
  if (report.stages.size.enabled && report.stages.size.report) {
    const s = report.stages.size.report;
    lines.push('', '## Size', '');
    if (s.pack) lines.push(`- Pack: ${s.pack.rawBytes} raw / ${s.pack.deflateBytes} deflate bytes`);
    for (const c of s.checks) lines.push(`- ${c.id}: ${c.actual} (limit ${c.limit}${c.soft ? ', soft' : ''}) ${c.pass ? 'PASS' : 'FAIL'}`);
  }
  if (report.errors.length) {
    lines.push('', '## Errors', '');
    for (const e of report.errors) lines.push(`- ${e}`);
  }
  lines.push('');
  return lines.join('\n');
}

module.exports = {
  PROTOCOL_VERSION,
  CAP_DISABLE_ENV,
  runConformance,
  markdownReport,
  queryCapabilities,
  loadSuite,
};
