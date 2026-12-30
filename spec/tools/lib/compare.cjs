'use strict';

// L1 (pure evaluation) and L2 (premultiplied RGBA) comparison helpers shared by
// the conformance runner, tests and report consumers.

const L1_GEOMETRY_TOL = 1e-4;
const L1_COMMAND_FLOAT_TOL = 1e-3;
const L2_LIMITS = Object.freeze({ avgMae: 1.5, avgPsnr: 34, worstMae: 3.0 });
const EXACT_COMMAND_KEYS = new Set([
  'op', 'color', 'fill', 'stroke', 'id', 'index', 'part', 'slot', 'kind', 'role',
  'clipId', 'skinKey', 'side', 'capability', 'command', 'protocolVersion',
  'skippedCapability', 'warningCode',
]);

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function compareScalar(expected, actual, tol, path, errors) {
  if (typeof expected === 'number') {
    if (typeof actual !== 'number' || !Number.isFinite(actual)) {
      errors.push(`${path}: expected number ${expected}, got ${JSON.stringify(actual)}`);
      return;
    }
    if (tol === 0 ? actual !== expected : Math.abs(expected - actual) > tol) {
      errors.push(`${path}: expected ${expected}, got ${actual} (diff ${Math.abs(expected - actual)}, tol ${tol})`);
    }
    return;
  }
  if (expected !== actual) {
    errors.push(`${path}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function compareGeometry(expected, actual, tol, path, errors) {
  if (typeof expected === 'number') {
    compareScalar(expected, actual, tol, path, errors);
    return;
  }
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual)) {
      errors.push(`${path}: expected array of length ${expected.length}, got ${JSON.stringify(actual)}`);
      return;
    }
    if (actual.length !== expected.length) {
      errors.push(`${path}: array length ${actual.length} != expected ${expected.length}`);
    }
    const n = Math.min(expected.length, actual.length);
    for (let i = 0; i < n; i++) compareGeometry(expected[i], actual[i], tol, `${path}[${i}]`, errors);
    return;
  }
  if (isPlainObject(expected)) {
    if (!isPlainObject(actual)) {
      errors.push(`${path}: expected object, got ${JSON.stringify(actual)}`);
      return;
    }
    for (const k of Object.keys(expected)) {
      if (!(k in actual)) {
        errors.push(`${path}.${k}: missing`);
        continue;
      }
      compareGeometry(expected[k], actual[k], tol, `${path}.${k}`, errors);
    }
    return;
  }
  if (expected !== actual) errors.push(`${path}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

function compareCommand(expected, actual, path, errors) {
  if (!isPlainObject(expected) || !isPlainObject(actual)) {
    compareGeometry(expected, actual, 0, path, errors);
    return;
  }
  if (expected.op !== actual.op) {
    errors.push(`${path}.op: expected ${JSON.stringify(expected.op)}, got ${JSON.stringify(actual.op)}`);
  }
  for (const k of Object.keys(expected)) {
    if (k === 'op') continue;
    if (!(k in actual)) {
      errors.push(`${path}.${k}: missing`);
      continue;
    }
    const ev = expected[k];
    const av = actual[k];
    if (EXACT_COMMAND_KEYS.has(k)) {
      compareGeometry(ev, av, 0, `${path}.${k}`, errors);
    } else {
      compareCommandValue(ev, av, `${path}.${k}`, errors);
    }
  }
}

function compareCommandValue(ev, av, path, errors) {
  if (typeof ev === 'number') {
    compareScalar(ev, av, L1_COMMAND_FLOAT_TOL, path, errors);
  } else if (Array.isArray(ev)) {
    if (!Array.isArray(av)) {
      errors.push(`${path}: expected array of length ${ev.length}, got ${JSON.stringify(av)}`);
      return;
    }
    if (av.length !== ev.length) errors.push(`${path}: array length ${av.length} != expected ${ev.length}`);
    for (let i = 0; i < Math.min(ev.length, av.length); i++) compareCommandValue(ev[i], av[i], `${path}[${i}]`, errors);
  } else if (isPlainObject(ev)) {
    if (!isPlainObject(av)) {
      errors.push(`${path}: expected object, got ${JSON.stringify(av)}`);
      return;
    }
    for (const k of Object.keys(ev)) {
      if (!(k in av)) errors.push(`${path}.${k}: missing`);
      else compareCommandValue(ev[k], av[k], `${path}.${k}`, errors);
    }
  } else {
    compareGeometry(ev, av, 0, path, errors);
  }
}

function compareDrawCommands(expected, actual, errors) {
  if (!Array.isArray(expected) || !Array.isArray(actual)) {
    errors.push(`drawCommands: expected array and actual array`);
    return;
  }
  if (expected.length !== actual.length) {
    errors.push(`drawCommands: length ${actual.length} != expected ${expected.length}`);
  }
  const n = Math.min(expected.length, actual.length);
  for (let i = 0; i < n; i++) compareCommand(expected[i], actual[i], `drawCommands[${i}]`, errors);
}

function compareL1Result(expected, actual) {
  const errors = [];
  if (!isPlainObject(expected)) return { ok: false, errors: ['expected L1 result must be an object'] };
  if (!isPlainObject(actual)) return { ok: false, errors: ['actual L1 result must be an object'] };
  for (const k of Object.keys(expected)) {
    if (!(k in actual)) {
      errors.push(`result.${k}: missing`);
      continue;
    }
    if (k === 'drawCommands') {
      compareDrawCommands(expected[k], actual[k], errors);
    } else if (['pose', 'skeleton', 'geometry', 'hookOutputs'].includes(k)) {
      compareGeometry(expected[k], actual[k], L1_GEOMETRY_TOL, `result.${k}`, errors);
    } else {
      compareGeometry(expected[k], actual[k], 0, `result.${k}`, errors);
    }
  }
  return { ok: errors.length === 0, errors };
}

// L2: inputs are 600x600 premultiplied RGBA8 buffers (RGB already multiplied by
// alpha). Matches the historical golden_regress metric shape: union of pixels
// with non-zero alpha, 4-channel mean absolute error, PSNR from MSE, per-image
// MAE used for the worst-image threshold.
function comparePremulRgba(actual, expected, width = 600, height = 600) {
  const need = width * height * 4;
  if (!Buffer.isBuffer(actual) || !Buffer.isBuffer(expected)) {
    throw new Error('comparePremulRgba requires Buffer inputs');
  }
  if (actual.length !== need || expected.length !== need) {
    throw new Error(`RGBA buffer size mismatch: actual=${actual.length}, expected=${expected.length}, need=${need}`);
  }
  let union = 0;
  let sum = 0;
  let sumSq = 0;
  let max = 0;
  let gt16 = 0;
  for (let i = 0; i < need; i += 4) {
    const aa = actual[i + 3];
    const ea = expected[i + 3];
    if (aa === 0 && ea === 0) continue;
    union++;
    let pm = 0;
    for (let k = 0; k < 4; k++) {
      const d = Math.abs(actual[i + k] - expected[i + k]);
      sum += d;
      sumSq += d * d;
      if (d > max) max = d;
      if (d > pm) pm = d;
    }
    if (pm > 16) gt16++;
  }
  const n = union * 4;
  const mae = sum / Math.max(n, 1);
  const rmse = Math.sqrt(sumSq / Math.max(n, 1));
  const psnr = sumSq === 0 ? 99 : 20 * Math.log10(255 / rmse);
  return {
    unionPixels: union,
    mae,
    rmse,
    psnr,
    maxChannelDiff: max,
    gt16Percent: union ? 100 * gt16 / union : 0,
  };
}

function evaluateL2Limits(samples, limits = L2_LIMITS) {
  if (!samples.length) return { pass: false, reason: 'no_samples', avgMae: 0, avgPsnr: 0, worstMae: 0, limits };
  const avgMae = samples.reduce((a, s) => a + s.metrics.mae, 0) / samples.length;
  const avgPsnr = samples.reduce((a, s) => a + s.metrics.psnr, 0) / samples.length;
  const worstMae = Math.max(...samples.map(s => s.metrics.mae));
  const pass = avgMae <= limits.avgMae && avgPsnr >= limits.avgPsnr && worstMae <= limits.worstMae;
  return { pass, avgMae, avgPsnr, worstMae, limits };
}

module.exports = {
  L1_GEOMETRY_TOL,
  L1_COMMAND_FLOAT_TOL,
  L2_LIMITS,
  compareL1Result,
  comparePremulRgba,
  evaluateL2Limits,
};
