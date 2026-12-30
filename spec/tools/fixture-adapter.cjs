#!/usr/bin/env node
'use strict';

// Deterministic fixture adapter used only to self-test the cross-stack adapter
// protocol, conformance runner and report pipeline. It is NOT a CatCursor
// engine and is never shipped in release builds.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PROTOCOL_VERSION = 1;
const CAP_DISABLE_ENV = 'CC_PROTOCOL_DISABLE_CAPABILITIES';
const DEFAULT_CAPABILITIES = ['cc.fixture.fill.v1', 'cc.fixture.highlight.v1'];

function declaredCapabilities() {
  const disabled = new Set((process.env[CAP_DISABLE_ENV] || '').split(',').map(s => s.trim()).filter(Boolean));
  return DEFAULT_CAPABILITIES.filter(c => !disabled.has(c));
}

function readStdin() {
  const chunks = [];
  process.stdin.on('data', c => chunks.push(c));
  process.stdin.on('end', () => {
    const text = Buffer.concat(chunks).toString('utf8');
    let value;
    try {
      value = text.trim() ? JSON.parse(text) : {};
    } catch (e) {
      fail(`invalid JSON on stdin: ${e.message}`);
      return;
    }
    handle(value);
  });
}

function fail(message, code = 2) {
  process.stderr.write(`fixture-adapter: ${message}\n`);
  process.exitCode = code;
}

function envelope(command, body) {
  return { protocolVersion: PROTOCOL_VERSION, command, ...body };
}

function emit(obj) {
  process.stdout.write(JSON.stringify(obj));
}

function requestedCapabilities(req) {
  if (Array.isArray(req.useCapabilities)) return req.useCapabilities;
  if (Array.isArray(req.requires)) return req.requires;
  return ['cc.fixture.fill.v1'];
}

function missingCapabilities(req) {
  const declared = new Set(declaredCapabilities());
  return [...new Set(requestedCapabilities(req).filter(c => !declared.has(c)))];
}

function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function evalResult(req) {
  const skinKey = String(req.skinKey || 'black');
  const clipId = String(req.clipId || 'clip.idle');
  const yawIndex = num(req.yawIndex, 0);
  const direction = num(req.direction, 1);
  const frame = num(req.frame, 0);
  const missing = missingCapabilities(req);
  if (missing.length) {
    return envelope('eval', {
      ok: true,
      result: {
        skinKey, clipId, yawIndex, direction, frame,
        pose: new Array(70).fill(0),
        skeleton: {},
        geometry: {},
        drawCommands: [],
        selectedSlot: null,
      },
      skippedCapabilities: missing,
      warnings: missing.map(c => `capability_missing:${c}`),
    });
  }
  const declared = new Set(declaredCapabilities());
  const requested = new Set(requestedCapabilities(req));
  const pose = new Array(70);
  for (let i = 0; i < 70; i++) pose[i] = ((i % 7) * 0.25) + frame * 0.125 + (i === 0 ? yawIndex * 0.5 : 0);
  const drawCommands = [{ op: 'set_fill', color: '#ff8800ff' }];
  if (declared.has('cc.fixture.fill.v1')) {
    drawCommands.push(
      { op: 'fill_rect', x: 100 + frame, y: 120, width: 40, height: 60 },
      { op: 'fill_circle', index: 0, cx: 300.5, cy: 280.25, radius: 50 + yawIndex },
    );
  }
  if (requested.has('cc.fixture.highlight.v1') && declared.has('cc.fixture.highlight.v1')) {
    drawCommands.push(
      { op: 'set_stroke', color: '#ffffffff' },
      { op: 'stroke_path', width: 2.5, closed: true },
    );
  }
  return envelope('eval', {
    ok: true,
    result: {
      skinKey,
      clipId,
      yawIndex,
      direction,
      frame,
      pose,
      skeleton: {
        head: [0.5 + frame * 0.01, -1.25, 0.1],
        pelvis: [0, -0.5, 0],
        tail: [[0, 0, 0], [0.1, 0.2, 0.3]],
      },
      geometry: { width: 12.5, height: 18.25, anchor: [300, 300], scale: 2 },
      drawCommands,
      selectedSlot: { slot: 'primary', role: 'idle', clipId },
    },
    skippedCapabilities: [],
    warnings: [],
  });
}

function renderImage(req) {
  const width = num(req.width, 600) | 0;
  const height = num(req.height, 600) | 0;
  const frame = num(req.frame, 0) | 0;
  const yaw = num(req.yawIndex, 0) | 0;
  const dir = num(req.direction, 1) | 0;
  const skin = String(req.skinKey || 'black');
  const clip = String(req.clipId || 'clip.idle');
  const missing = missingCapabilities(req);
  const buf = Buffer.alloc(width * height * 4);
  const seed = [...`${skin}|${clip}|${frame}|${yaw}|${dir}`].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7);
  if (!missing.length) {
    const r = 140 + (seed % 40) + (frame % 17);
    const cx = width / 2 + ((seed >> 3) % 11) - 5;
    const cy = height / 2 + ((seed >> 7) % 11) - 5;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const dx = x - cx;
        const dy = y - cy;
        if (dx * dx + dy * dy > r * r) continue;
        const i = (y * width + x) * 4;
        const rr = (x + frame * 5 + seed) & 255;
        const gg = (y + yaw * 13 + (seed >> 8)) & 255;
        const bb = ((x ^ y) + dir * 19 + (seed >> 16)) & 255;
        buf[i] = rr;
        buf[i + 1] = gg;
        buf[i + 2] = bb;
        buf[i + 3] = 255;
      }
    }
  } else {
    // Degraded fallback: a minimal valid opaque square, still the requested size.
    const c = Math.min(width, height) >> 2;
    for (let y = 0; y < c; y++) {
      for (let x = 0; x < c; x++) {
        const i = (y * width + x) * 4;
        buf[i] = 128;
        buf[i + 1] = 128;
        buf[i + 2] = 128;
        buf[i + 3] = 255;
      }
    }
  }
  return { buf, width, height, missing };
}

function handle(input) {
  const command = input.command || (process.argv[2] || 'capabilities');
  if (command === 'capabilities') {
    emit({
      protocolVersion: PROTOCOL_VERSION,
      command: 'capabilities',
      engine: { name: 'fixture-adapter', version: '1.0.0', stack: 'node' },
      environment: { dpi: 96, dpiScale: 1 },
      formatVersion: { major: 1, minor: 0, supportedMajors: [1] },
      capabilities: declaredCapabilities(),
    });
    return;
  }
  if (input.protocolVersion !== PROTOCOL_VERSION) {
    fail(`unsupported protocolVersion ${JSON.stringify(input.protocolVersion)}`);
    return;
  }
  const req = input.request && typeof input.request === 'object' ? input.request : {};
  if (command === 'eval') {
    emit(evalResult(req));
    return;
  }
  if (command === 'render') {
    if (!input.outPath) {
      fail('render requires outPath');
      return;
    }
    const img = renderImage(req);
    fs.mkdirSync(path.dirname(path.resolve(input.outPath)), { recursive: true });
    fs.writeFileSync(input.outPath, img.buf);
    const sha256 = crypto.createHash('sha256').update(img.buf).digest('hex');
    const body = {
      ok: true,
      result: {
        width: img.width,
        height: img.height,
        format: 'rgba8-premul',
        bytes: img.buf.length,
        sha256,
      },
      skippedCapabilities: img.missing,
      warnings: img.missing.map(c => `capability_missing:${c}`),
    };
    emit(envelope('render', body));
    return;
  }
  if (command === 'bench') {
    const workloads = Array.isArray(req.workloads) && req.workloads.length ? req.workloads : ['idle', 'walk', 'skin-switch'];
    const results = workloads.map((w, i) => {
      const name = typeof w === 'string' ? w : String(w.name || `workload-${i}`);
      return {
        name,
        iterations: 300,
        metrics: {
          singleFrameMsP50: 0.21 + i * 0.02,
          singleFrameMsP95: 0.35 + i * 0.03,
          steadyCpuPercent: 1.2 + i * 0.1,
          fps: 60,
          memoryMiB: 18.5 + i,
          firstFrameMs: 120 + i * 10,
          skinSwitchMs: 18 + i * 2,
        },
      };
    });
    emit(envelope('bench', {
      ok: true,
      result: {
        engine: { name: 'fixture-adapter', version: '1.0.0', stack: 'node' },
        packBytes: input.packPath ? (fs.existsSync(input.packPath) ? fs.statSync(input.packPath).size : 0) : 0,
        workloads: results,
        summary: {
          singleFrameMsP50: Math.max(...results.map(r => r.metrics.singleFrameMsP50)),
          singleFrameMsP95: Math.max(...results.map(r => r.metrics.singleFrameMsP95)),
          steadyCpuPercent: Math.max(...results.map(r => r.metrics.steadyCpuPercent)),
          fps: 60,
          firstFrameMs: Math.max(...results.map(r => r.metrics.firstFrameMs)),
          skinSwitchMs: Math.max(...results.map(r => r.metrics.skinSwitchMs)),
        },
      },
      skippedCapabilities: [],
      warnings: [],
    }));
    return;
  }
  fail(`unknown command: ${command}`, 3);
}

if (process.argv[2] === 'capabilities') {
  emit({
    protocolVersion: PROTOCOL_VERSION,
    command: 'capabilities',
    engine: { name: 'fixture-adapter', version: '1.0.0', stack: 'node' },
    environment: { dpi: 96, dpiScale: 1 },
    formatVersion: { major: 1, minor: 0, supportedMajors: [1] },
    capabilities: declaredCapabilities(),
  });
} else {
  readStdin();
}

module.exports = { DEFAULT_CAPABILITIES };
