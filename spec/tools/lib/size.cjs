'use strict';

// Volume measurement for the spec's four budget tiers. Kept dependency-free
// apart from Node built-ins; zlib deflate raw is used as the standalone pack
// compression estimate and zip archives are measured by file size.

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');

const BUDGETS = Object.freeze({
  packRawBytes: 2_800_000,
  packDeflateBytes: 700_000,
  releaseZipTargetBytes: 3_500_000,
  releaseZipHardBytes: 3_800_000,
  releaseZipAbsoluteMaxBytes: 4_000_000,
  engineCoreBinaryBytes: 64 * 1024,
  engineCoreSourceLines: 2000,
  capabilityBinaryBytes: 40 * 1024,
  capabilitySourceLines: 650,
});

function countSourceLines(paths) {
  let lines = 0;
  let files = 0;
  for (const p of paths) {
    const st = fs.statSync(p);
    if (st.isDirectory()) {
      for (const ent of fs.readdirSync(p, { withFileTypes: true })) {
        if (ent.name.startsWith('.')) continue;
        const full = path.join(p, ent.name);
        const r = countSourceLines([full]);
        lines += r.lines;
        files += r.files;
      }
    } else {
      const text = fs.readFileSync(p, 'utf8');
      const n = text.length === 0 ? 0 : text.split(/\r?\n/).length - (text.endsWith('\n') ? 1 : 0);
      lines += n;
      files++;
    }
  }
  return { lines, files };
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function measureSize({
  packPath = null,
  zipPath = null,
  engineBinaryPath = null,
  engineSourcePaths = [],
  capabilityBinaryPath = null,
  capabilitySourcePaths = [],
} = {}) {
  const out = {
    schemaVersion: 1,
    budgets: { ...BUDGETS },
    pack: null,
    releaseZip: null,
    engineCore: null,
    capabilities: null,
    checks: [],
  };
  const check = (id, actual, limit, comparison = 'max') => {
    const pass = comparison === 'max' ? actual <= limit : actual >= limit;
    out.checks.push({ id, actual, limit, comparison, pass });
    return pass;
  };
  if (packPath) {
    const raw = fs.readFileSync(path.resolve(packPath));
    const deflated = zlib.deflateRawSync(raw, { level: 9 });
    out.pack = {
      path: path.resolve(packPath),
      rawBytes: raw.length,
      deflateBytes: deflated.length,
      deflateRatio: raw.length ? deflated.length / raw.length : 0,
      sha256: sha256File(packPath),
    };
    check('pack.rawBytes', raw.length, BUDGETS.packRawBytes);
    check('pack.deflateBytes', deflated.length, BUDGETS.packDeflateBytes);
  }
  if (zipPath) {
    const bytes = fs.statSync(path.resolve(zipPath)).size;
    out.releaseZip = { path: path.resolve(zipPath), bytes, sha256: sha256File(zipPath) };
    check('releaseZip.bytes', bytes, BUDGETS.releaseZipHardBytes);
    out.checks.push({
      id: 'releaseZip.target',
      actual: bytes,
      limit: BUDGETS.releaseZipTargetBytes,
      comparison: 'max',
      pass: bytes <= BUDGETS.releaseZipTargetBytes,
      soft: true,
    });
    out.checks.push({
      id: 'releaseZip.under4MB',
      actual: bytes,
      limit: BUDGETS.releaseZipAbsoluteMaxBytes,
      comparison: 'lt',
      pass: bytes < BUDGETS.releaseZipAbsoluteMaxBytes,
    });
  }
  if (engineBinaryPath || engineSourcePaths.length) {
    const e = {};
    if (engineBinaryPath) {
      const bytes = fs.statSync(path.resolve(engineBinaryPath)).size;
      e.binaryBytes = bytes;
      check('engineCore.binaryBytes', bytes, BUDGETS.engineCoreBinaryBytes);
    }
    if (engineSourcePaths.length) {
      const src = countSourceLines(engineSourcePaths.map(p => path.resolve(p)));
      e.sourceLines = src.lines;
      e.sourceFiles = src.files;
      check('engineCore.sourceLines', src.lines, BUDGETS.engineCoreSourceLines);
    }
    out.engineCore = e;
  }
  if (capabilityBinaryPath || capabilitySourcePaths.length) {
    const c = {};
    if (capabilityBinaryPath) {
      const bytes = fs.statSync(path.resolve(capabilityBinaryPath)).size;
      c.binaryBytes = bytes;
      check('capabilities.binaryBytes', bytes, BUDGETS.capabilityBinaryBytes);
    }
    if (capabilitySourcePaths.length) {
      const src = countSourceLines(capabilitySourcePaths.map(p => path.resolve(p)));
      c.sourceLines = src.lines;
      c.sourceFiles = src.files;
      check('capabilities.sourceLines', src.lines, BUDGETS.capabilitySourceLines);
    }
    out.capabilities = c;
  }
  out.ok = out.checks.every(c => c.pass);
  return out;
}

/**
 * Check a single pack buffer against the pack raw/deflate budgets and explain
 * the result with a per-section composition breakdown. Shared by the
 * converter, so over-budget packs fail conversion and --check alike.
 */
function checkPackBudget(buffer, breakdown = []) {
    const rawBytes = buffer.length;
    const deflateBytes = zlib.deflateRawSync(buffer, { level: 9 }).length;
    const checks = [
        { id: 'pack.rawBytes', actual: rawBytes, limit: BUDGETS.packRawBytes, comparison: 'max', pass: rawBytes <= BUDGETS.packRawBytes },
        { id: 'pack.deflateBytes', actual: deflateBytes, limit: BUDGETS.packDeflateBytes, comparison: 'max', pass: deflateBytes <= BUDGETS.packDeflateBytes },
    ];
    const sections = (breakdown || []).map(s => ({
        type: s.type, bytes: s.byteLength, paddedBytes: s.paddedLength, itemCount: s.itemCount, stride: s.stride,
    }));
    const sectionRaw = sections.reduce((n, s) => n + s.bytes, 0);
    const sectionPadded = sections.reduce((n, s) => n + s.paddedBytes, 0);
    return {
        ok: checks.every(c => c.pass),
        rawBytes,
        deflateBytes,
        deflateRatio: rawBytes ? deflateBytes / rawBytes : 0,
        checks,
        sections,
        sectionRaw,
        sectionPadded,
        containerOverhead: rawBytes - sectionPadded,
    };
}

function formatBudgetReport(budget, label = 'pack') {
    const lines = [
        `size report: ${label} raw=${budget.rawBytes}/${BUDGETS.packRawBytes} B deflated=${budget.deflateBytes}/${BUDGETS.packDeflateBytes} B (${(budget.deflateRatio * 100).toFixed(1)}%)`,
        `checks: ${budget.checks.map(c => `${c.id}=${c.actual}/${c.limit}(${c.pass ? 'ok' : 'FAIL'})`).join(' ')}`,
        '  section          rawBytes    padded  items    stride',
    ];
    for (const s of budget.sections) {
        lines.push(`  ${String(s.type).padEnd(16)} ${String(s.bytes).padStart(9)} ${String(s.paddedBytes).padStart(9)} ${String(s.itemCount).padStart(6)} ${String(s.stride).padStart(8)}`);
    }
    lines.push(`  sections total raw=${budget.sectionRaw} padded=${budget.sectionPadded}; header/toc/alignment overhead=${budget.containerOverhead} B`);
    return lines.join('\n');
}

function markdownSize(size) {
  const lines = ['# Size budget report', ''];
  if (size.pack) lines.push(`- Pack: ${size.pack.rawBytes} raw / ${size.pack.deflateBytes} deflated bytes (${(size.pack.deflateRatio * 100).toFixed(1)}%)`);
  if (size.releaseZip) lines.push(`- Release zip: ${size.releaseZip.bytes} bytes`);
  if (size.engineCore) lines.push(`- Engine core: ${size.engineCore.binaryBytes ?? 'n/a'} bytes, ${size.engineCore.sourceLines ?? 'n/a'} lines`);
  if (size.capabilities) lines.push(`- Capabilities: ${size.capabilities.binaryBytes ?? 'n/a'} bytes, ${size.capabilities.sourceLines ?? 'n/a'} lines`);
  lines.push('', '| Check | Actual | Limit | Pass |', '|---|---:|---:|:---:|');
  for (const c of size.checks) lines.push(`| ${c.id} | ${c.actual} | ${c.limit}${c.soft ? ' (soft)' : ''} | ${c.pass ? 'yes' : 'no'} |`);
  lines.push('');
  return lines.join('\n');
}

module.exports = { BUDGETS, measureSize, markdownSize, checkPackBudget, formatBudgetReport };
