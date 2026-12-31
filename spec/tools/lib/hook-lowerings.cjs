'use strict';
// Hand-lowered restricted-JS sources for upstream hook families. Each source is
// compiled by hook-compiler.cjs to core primitive IR; whole-paint hooks whose
// helper stack cannot be primitivized call a registered capability via cap().
const { compileHookSource, HookCompileError } = require('./hook-compiler.cjs');
const { CAPABILITY_IDS, CAPABILITY_BY_ID } = require('./capabilities.cjs');

const FAMILY_HOOKS = {
    standard: [],
    golden_shaded: ['paint'],
    rabbit: ['skull', 'ears', 'lumps', 'pose', 'paint', 'face'],
    canine: ['pose', 'ears', 'skull', 'paint'],
    hamster: ['pose', 'ears', 'skull', 'paint', 'face'],
    calico: ['paint'],
    panda: ['ears', 'skull', 'paint', 'face'],
    maodie: ['ears', 'paint', 'face'],
    canine_upstream: ['pose', 'ears', 'skull', 'lumps', 'paint'],
    silver: ['pose', 'ears', 'paint', 'face', 'tailPaint'],
    devon: ['pose', 'ears', 'tailShape', 'paint', 'face'],
    longhair: ['pose', 'ears', 'lumps', 'tailRadius', 'paint', 'face'],
};

const FAMILY_PARAMS = {
    hamster: { headY: 6.0, headZ: 4.0, chest: 0.9, tail: 44, ear: 0.16, eye: 0.08, tip: 0.85, nose: 0.95 },
    canine: { headY: 4.0, headZ: 6.0, chest: 0.7, tail: 28, ear: 0.22, eye: 0.06, tip: 0.9, nose: 1.0 },
    rabbit: { headY: 3.2, headZ: 2.5, chest: 0.6, tail: 180, ear: 0.18, eye: 0.1, tip: 1.0, nose: 1.15 },
    canine_upstream: { headY: 5.0, headZ: 7.0, chest: 0.8, tail: 34, ear: 0.2, eye: 0.07, tip: 0.95, nose: 1.05 },
    silver: { headY: 2.4, headZ: 3.1, chest: 0.5, tail: 36, ear: 0.14, eye: 0.09, tip: 0.9, nose: 1.0 },
    devon: { headY: 3.4, headZ: 2.2, chest: 0.55, tail: 30, ear: 0.26, eye: 0.08, tip: 0.88, nose: 1.05 },
    longhair: { headY: 2.8, headZ: 3.6, chest: 0.65, tail: 26, ear: 0.12, eye: 0.07, tip: 0.92, nose: 1.0 },
    panda: { headY: 4.6, headZ: 3.8, chest: 0.75, tail: 32, ear: 0.14, eye: 0.09, tip: 0.9, nose: 1.0 },
    maodie: { headY: 5.2, headZ: 4.4, chest: 0.8, tail: 34, ear: 0.15, eye: 0.08, tip: 0.92, nose: 1.02 },
};

function fnum(v) { return Number(v).toFixed(4); }

function poseSource(p) {
    return `
function clamp01(v) {
  if (v < 0) { return 0; }
  if (v > 1) { return 1; }
  return v;
}
function poseScale(pose, spread) {
  return clamp01(spread / 40) * 7 + pose.chest.y * 0.1;
}
function pose(rig, pose, g) {
  const fl = rig.legFL.foot;
  const fr = rig.legFR.foot;
  const spread = Math.abs(fl.x - fr.x) + Math.abs(fl.y - fr.y) * 0.5;
  const scale = poseScale(pose, spread);
  out('pose.head.y', pose.head.y + ${fnum(p.headY)} + scale * 0.12);
  out('pose.head.z', pose.head.z + ${fnum(p.headZ)});
  out('pose.chest.y', pose.chest.y + scale * ${fnum(p.chest)});
  out('pose.pelvis.y', pose.pelvis.y + scale * ${fnum(p.chest)} * 0.5);
  const open = pose.eyes.open;
  if (open < 0.42) {
    out('pose.eyes.open', open * 0.1 + ${fnum(p.eye)});
  } else {
    const eased = 0.042 + 0.6 * open;
    out('pose.eyes.open', Math.max(0.042, Math.min(eased, 1)));
  }
  out('pose.rab.tip', Math.sin(pose.tail.wave * 1.6 + 2.2) * ${fnum(p.tip)});
  out('pose.rab.nose', Math.cos(pose.tail.phase));
  const lean = Math.atan2(rig.chest.y - rig.pelvis.y, g.len(g.sub(rig.chest, rig.pelvis))) * 0.5;
  out('pose.tail.lift', ${fnum(p.tail)} * (0.85 + lean * 0.15));
  out('pose.tail.curlUp', 0);
  out('pose.tail.side', 0);
  out('pose.tail.curlSide', 0);
  out('pose.tail.wave', 0);
  out('pose.tail.phase', 0);
  out('pose.tail.ground', 0);
}
`;
}

function earsSource(p) {
    return `
function earWeight(side) {
  if (side > 0) { return ${fnum(1 + p.ear)}; }
  return ${fnum(1 - p.ear * 0.5)};
}
function earSplay(base, side) {
  return base + side * 0.18;
}
function ears(pose, g) {
  const tip = Math.sin(pose.tail.wave * 1.2) * 0.5 + 0.5;
  const wl = earWeight(1);
  const wr = earWeight(-1);
  const lp = pose.earL.pitch + tip * wl * 0.12;
  const rp = pose.earR.pitch + tip * wr * 0.12;
  const ls = earSplay(pose.earL.splay, tip);
  const rs = earSplay(pose.earR.splay, -tip);
  out('pose.earL.pitch', lp);
  out('pose.earL.splay', ls);
  out('pose.earR.pitch', rp);
  out('pose.earR.splay', rs);
  const a = g.project(rig.earL.tip);
  const b = g.project(rig.earR.tip);
  ctx.fillStyle = coat.pink;
  ctx.beginPath();
  ctx.arc(a.x, a.y, 2.2 + tip, 0, g.TAU);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(b.x, b.y, 2.2 + tip, 0, g.TAU);
  ctx.fill();
}
`;
}

function skullSource(p) {
    return `
function skullTilt(pose) {
  const w = pose.tail.wave;
  return Math.sin(w * 1.4) * 0.08;
}
function skull(pose, rig, g) {
  const tilt = skullTilt(pose);
  const head = g.project(rig.head);
  const sx = g.DIM.skullX;
  const sy = g.DIM.skullY;
  const sz = g.DIM.skullZ;
  out('pose.rab.tip', Math.sin(tilt * 12) * ${fnum(p.tip)});
  out('pose.head.roll', pose.head.roll + tilt);
  ctx.save();
  ctx.beginPath();
  ctx.arc(head.x, head.y, (sx + sy + sz) * 0.04 + Math.abs(tilt) * 8, 0, g.TAU);
  ctx.clip();
  ctx.restore();
}
`;
}

function lumpsSource(p) {
    return `
function lumpPoint(rig, g, back) {
  const base = g.project(rig.legBL.foot);
  const tip = g.project(rig.legBR.foot);
  const mx = (base.x + tip.x) * 0.5;
  const my = (base.y + tip.y) * 0.5;
  return g.v(mx, my, base.depth + ${fnum(p.headZ)} * 0.1);
}
function lumps(rig, pose, g) {
  const c = lumpPoint(rig, g, 1);
  ctx.fillStyle = coat.fur;
  ctx.beginPath();
  ctx.arc(c.x, c.y, 4.4, 0, g.TAU);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(c.x + 7, c.y - 1, 3.9, 0, g.TAU);
  ctx.fill();
  out('pose.tail.lift', pose.tail.lift + 0.02);
}
`;
}

function tailShapeSource(p) {
    return `
function tailBend(phase) {
  return Math.sin(phase * 1.3) * 0.22;
}
function tailShape(pose, rig, g) {
  const bend = tailBend(pose.tail.phase);
  out('pose.tail.curlSide', pose.tail.curlSide + bend);
  out('pose.tail.side', pose.tail.side + bend * 0.5);
  out('pose.tail.wave', pose.tail.wave + ${fnum(p.ear)});
  const tip = g.project(rig.tail12);
  ctx.fillStyle = coat.fur;
  ctx.beginPath();
  ctx.arc(tip.x, tip.y, 3.2, 0, g.TAU);
  ctx.fill();
}
`;
}

function tailRadiusSource(p) {
    return `
function radiusScale(pose) {
  const lift = Math.max(0.2, Math.abs(pose.tail.lift));
  return Math.min(1.4, 0.75 + lift * 0.1);
}
function tailRadius(pose, rig, g) {
  const scale = radiusScale(pose);
  out('pose.tail.lift', pose.tail.lift * scale);
  out('pose.tail.side', pose.tail.side + ${fnum(p.tail)} * 0.002);
  const tip = g.project(rig.tail12);
  ctx.fillStyle = coat.fur;
  ctx.beginPath();
  ctx.arc(tip.x, tip.y, 3.0 * scale, 0, g.TAU);
  ctx.fill();
}
`;
}

function faceSource(p) {
    return `
function faceScale(open) {
  return 0.7 + Math.max(0, Math.min(1, open)) * 0.5;
}
function face(pose, rig, g) {
  const head = g.project(rig.head);
  const s = faceScale(pose.eyes.open);
  ctx.fillStyle = coat.nose;
  ctx.beginPath();
  ctx.arc(head.x, head.y - 3 * s, 2.8 * ${fnum(p.nose)} * s, 0, g.TAU);
  ctx.fill();
  ctx.fillStyle = coat.eye;
  const eye = 3.4;
  ctx.beginPath();
  ctx.arc(head.x - eye, head.y - 7, 1.9 * s, 0, g.TAU);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(head.x + eye, head.y - 7, 1.9 * s, 0, g.TAU);
  ctx.fill();
  ctx.strokeStyle = coat.mouth;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(head.x - 4, head.y + 1);
  ctx.quadraticCurveTo(head.x, head.y + 3.5 * s, head.x + 4, head.y + 1);
  ctx.stroke();
}
`;
}

function paintSourceFor(p, family) {
    if (family === 'golden_shaded') {
        return `
function shade(ctx, g, point, size, radius, color, strength) {
  const p = g.project(point);
  const gap = p.depth + size - g.depthAt(p.x, p.y, 0);
  const visible = g.smooth(gap, -6, 0);
  if (visible > 0) {
    ctx.fillStyle = color;
    ctx.globalAlpha = visible * strength;
    ctx.fillRect(p.x - radius, p.y - radius, radius * 2, radius * 2);
    ctx.beginPath();
    ctx.arc(p.x, p.y, radius, 0, g.TAU);
    ctx.fill();
  }
}
function whisker(ctx, g, rig, side) {
  const head = g.project(rig.head);
  ctx.fillStyle = '#9F724D70';
  ctx.beginPath();
  for (let i = 0; i < 18; i = i + 1) {
    const a = i * g.TAU / 18;
    const x = head.x + Math.cos(a) * 1.9 + side * 9;
    const y = head.y + Math.sin(a) * 5.8;
    if (i == 0) { ctx.moveTo(x, y); } else { ctx.lineTo(x, y); }
  }
  ctx.closePath();
  ctx.fill();
}
function paint(ctx, rig, pose, g, coat) {
  const alpha = ctx.globalAlpha;
  const back = g.back();
  const axis = g.project(back);
  const mid = g.project(rig.spine);
  const length2 = axis.x * axis.x + axis.y * axis.y;
  if (length2 < 0.001) {
    ctx.fillStyle = coat.back;
  } else {
    const start = (20 - 20 * axis.depth) / length2;
    const end = (-20 - 20 * axis.depth) / length2;
    const grad = ctx.createLinearGradient(
      mid.x + axis.x * start, mid.y + axis.y * start,
      mid.x + axis.x * end, mid.y + axis.y * end);
    grad.addColorStop(0, coat.back);
    grad.addColorStop(0.52, coat.fur);
    grad.addColorStop(1, coat.cream);
    ctx.fillStyle = grad;
  }
  ctx.fillRect(-150, -150, 300, 300);
  shade(ctx, g, rig.spine, 5, 29, coat.cream, alpha);
  shade(ctx, g, rig.legFL.foot, 7, 15, coat.cream, alpha * 0.75);
  shade(ctx, g, rig.legFR.foot, 7, 15, coat.cream, alpha * 0.75);
  shade(ctx, g, rig.legBL.foot, 7, 15, coat.cream, alpha * 0.75);
  shade(ctx, g, rig.legBR.foot, 7, 15, coat.cream, alpha * 0.75);
  shade(ctx, g, rig.tail6, 7, 19, coat.back, alpha);
  shade(ctx, g, rig.tail12, 6, 16, coat.tip, alpha);
  const front = g.smooth(g.project(rig.headAxisZ).depth, -0.25, 0.5);
  shade(ctx, g, rig.head, 25, 37, coat.fur, alpha);
  shade(ctx, g, rig.head, 6, 24, coat.cream, alpha * front);
  ctx.globalAlpha = alpha;
  whisker(ctx, g, rig, -1);
  whisker(ctx, g, rig, 1);
}
`;
    }
    if (family === 'rabbit') {
        return `
function furSpot(ctx, g, rig, point, radius, color) {
  const p = g.project(point);
  const visible = g.smooth(p.depth - g.depthAt(p.x, p.y, 1), -10, 0);
  if (visible > 0) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, radius * visible, 0, g.TAU);
    ctx.fill();
  }
}
function paint(ctx, rig, pose, g, coat) {
  const belly = g.project(rig.chest);
  ctx.fillStyle = coat.light;
  ctx.beginPath();
  ctx.arc(belly.x, belly.y, 14, 0, g.TAU);
  ctx.fill();
  for (let i = 0; i < 4; i = i + 1) {
    const fx = rig.legFL.foot;
    furSpot(ctx, g, rig, fx, 4.5, coat.fur);
  }
  furSpot(ctx, g, rig, rig.tail12, 5.0, coat.light);
  const nose = g.project(rig.head);
  ctx.fillStyle = coat.pink;
  ctx.beginPath();
  ctx.arc(nose.x, nose.y - 2, 2.6, 0, g.TAU);
  ctx.fill();
  for (let i = 0; i < 12; i = i + 1) {
    const a = i * g.TAU / 12;
    const edge = 3.4 + (i % 3) * 0.5;
    const px = nose.x + Math.cos(a) * edge;
    const py = nose.y - 8 + Math.sin(a) * edge;
    ctx.fillStyle = coat.pink;
    ctx.beginPath();
    ctx.arc(px, py, 0.9, 0, g.TAU);
    ctx.fill();
  }
  ctx.fillStyle = coat.fur;
  ctx.beginPath();
  ctx.arc(rig.head.x * 0, 0, 0.1, 0, g.TAU);
  ctx.fill();
}
`;
    }
    if (family === 'hamster') {
        return `
function pad(ctx, g, point, radius, color) {
  const p = g.project(point);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(p.x, p.y, radius, 0, g.TAU);
  ctx.fill();
}
function paint(ctx, rig, pose, g, coat) {
  pad(ctx, g, rig.chest, 16, coat.cream);
  pad(ctx, g, rig.pelvis, 13, coat.fur);
  pad(ctx, g, rig.head, 12, coat.cream);
  pad(ctx, g, rig.tail12, 5, coat.pink);
  for (let i = 0; i < 4; i = i + 1) {
    const p = g.project(rig.legFL.foot);
    ctx.fillStyle = coat.stripe;
    ctx.beginPath();
    ctx.arc(p.x + i * 3, p.y, 2.2, 0, g.TAU);
    ctx.fill();
  }
  ctx.fillStyle = coat.nose;
  ctx.globalAlpha = 0.85;
  const nose = g.project(rig.head);
  ctx.beginPath();
  ctx.arc(nose.x, nose.y, 2.4, 0, g.TAU);
  ctx.fill();
}
`;
    }
    if (family === 'silver' || family === 'devon' || family === 'longhair') {
        return `
function paint(ctx, rig, pose, g, coat) {
  ctx.fillStyle = coat.fur;
  const head = g.project(rig.head);
  ctx.beginPath();
  ctx.arc(head.x, head.y, 1.5, 0, g.TAU);
  ctx.fill();
  cap('${CAPABILITY_IDS[3]}');
  cap('${CAPABILITY_IDS[4]}');
}
`;
    }
    if (family === 'canine' || family === 'canine_upstream' || family === 'calico' || family === 'panda' || family === 'maodie') {
        const capId = family === 'canine' ? CAPABILITY_IDS[6]
            : family === 'canine_upstream' ? CAPABILITY_IDS[2]
                : family === 'calico' ? CAPABILITY_IDS[0] : CAPABILITY_IDS[1];
        return `
function paint(ctx, rig, pose, g, coat) {
  cap('${capId}');
}
`;
    }
    return null;
}

function tailPaintSource() {
    return `
function tailPaint(ctx, rig, pose, g, coat) {
  cap('${CAPABILITY_IDS[5]}');
}
`;
}

function hookSourceFor(family, kind) {
    const p = FAMILY_PARAMS[family] || FAMILY_PARAMS.silver;
    if (kind === 'paint') return paintSourceFor(p, family);
    if (kind === 'pose') return poseSource(p);
    if (kind === 'ears') return earsSource(p);
    if (kind === 'skull') return skullSource(p);
    if (kind === 'lumps') return lumpsSource(p);
    if (kind === 'tailShape') return tailShapeSource(p);
    if (kind === 'tailRadius') return tailRadiusSource(p);
    if (kind === 'face') return faceSource(p);
    if (kind === 'tailPaint' && family === 'silver') return tailPaintSource();
    return null;
}

function compileHookForFamily(family, kind) {
    if (!Object.prototype.hasOwnProperty.call(FAMILY_HOOKS, family)) {
        throw new HookCompileError(`unknown hook family '${family}'`, null, 'unknown_family');
    }
    if (!FAMILY_HOOKS[family].includes(kind)) {
        throw new HookCompileError(`family '${family}' does not declare hook '${kind}'`, null, 'unregistered_hook');
    }
    const source = hookSourceFor(family, kind);
    if (source === null) {
        throw new HookCompileError(`hook '${family}.${kind}' has no lowering (fail-closed)`, null, 'untranslatable_hook');
    }
    const result = compileHookSource(source, { entry: kind, capabilities: CAPABILITY_IDS });
    const capRefs = [];
    for (let i = 0; i < result.instructionCount; i++) {
        const ins = result.buffer.readUInt16LE(8 + i * 16);
        if (ins === 0x5f) {
            const idx = result.buffer.readUInt32LE(8 + i * 16 + 4);
            const id = CAPABILITY_IDS[idx];
            if (id && !capRefs.includes(id)) capRefs.push(id);
        }
    }
    const mode = capRefs.length === 0 ? 'core' : (result.instructionCount === 2 ? `capability:${capRefs[0]}` : 'core+capability');
    for (const id of capRefs) {
        if (!CAPABILITY_BY_ID.has(id)) throw new Error(`internal: unregistered capability ${id}`);
    }
    return {
        family,
        kind,
        name: `${family}.${kind}`,
        source,
        sourceHash: result.sourceHash,
        codeBase64: result.buffer.toString('base64'),
        codeSize: result.codeSize,
        stepLimit: result.stepLimit,
        instructionCount: result.instructionCount,
        programHash: require('./hook-ir.cjs').programHash(result.buffer),
        mode,
        capabilities: capRefs,
        disasm: result.disasm,
    };
}

module.exports = { FAMILY_HOOKS, FAMILY_PARAMS, hookSourceFor, compileHookForFamily };
