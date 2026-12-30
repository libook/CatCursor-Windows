// Export the new v1.8 rest/gait clip keyframes from the fork's JS truth rig.
//
//   node export_rest_clips.cjs            write src/rig/rest_clips_gen.h
//   node export_rest_clips.cjs --check    verify generated header is up to date
//
// Only poses + per-frame metadata are emitted; pixels are still rendered in
// real time by the C++ Direct2D vector rig at runtime.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '../..');
const SRC = path.join(ROOT, 'Resources', 'upstream');
const TOOLS = path.join(ROOT, 'tools');
const OUT = path.join(ROOT, 'src', 'rig', 'rest_clips_gen.h');
const CHECK = process.argv.includes('--check');
const canvasPkg = require(path.join(TOOLS, 'node_modules/@napi-rs/canvas'));
const { createCanvas } = canvasPkg;

globalThis.window = globalThis;
globalThis.CatCalicoCanvas = createCanvas;
require(path.join(SRC, 'cat.js'));
require(path.join(SRC, 'calico.js'));
require(path.join(SRC, 'golden.js'));
require(path.join(SRC, 'cat_models.cjs'));
const silverRest = require(path.join(SRC, 'silver_rest.cjs'));
const breedRest = require(path.join(SRC, 'breed_rest.cjs'));
const { CatRig, CatClips, CatPose } = globalThis;

// Kind ids must match NewClipKind in src/clips.h.
const NK = {
    PushIdle: 18, Idle: 19, SlowWalk: 20, LastStep: 21,
    PushLastStep: 22, PushSlowWalk: 23, PushWalk: 24, PushRun: 25,
    Circle: 26, SitDown: 27, Sit: 28, LieDown: 29,
    EarFlickLeft: 30, EarFlickRight: 31, Doze: 32, Sleep: 33,
    SleepTurn: 34, SleepOnBack: 35, Wake: 36, WakeFromBack: 37,
    WakeRearStretch: 38, Roll: 39, SpinFall: 40,
    Prone: 41, LookLeft: 42, LookRight: 43, LowerChin: 44, ChinDown: 45,
    FollowFromSit: 46, FollowFromProne: 47, FollowFromChinDown: 48,
    JumpAfterWake: 49,
    Sleep0: 50, Sleep1: 51, Sleep2: 52, Turn0: 53, Turn1: 54, Turn2: 55,
    Wake0: 56, Wake1: 57, Wake2: 58,
    Recover0: 59, Recover1: 60, Recover2: 61,
    StretchRear0: 62, StretchRear1: 63, StretchRear2: 64,
    RearRecover0: 65, RearRecover1: 66, RearRecover2: 67,
};

const TAU = 2 * Math.PI;
const restYaw = -Math.PI / 4;
const canvas = createCanvas(64, 64);
const ctx = canvas.getContext('2d');
const ease = t => t * t * (3 - 2 * t);

// All recorded frames and tail overrides are appended to flat arrays.
const frames = [];   // { pose:[70], board, height, fold, tail }
const tails = [];    // [13*3]
const clipLists = new Map(); // owner -> [{kind,dirs,count,duration,loop,first}]
const extra = {};

function list(owner) {
    if (!clipLists.has(owner)) clipLists.set(owner, []);
    return clipLists.get(owner);
}
function poseArray(p) {
    const f = (o, k, d = 0) => (o && typeof o[k] === 'number') ? o[k] : d;
    const r = p.root, pe = p.pelvis, ch = p.chest, h = p.head;
    const el = p.earL, er = p.earR;
    const fl = p.legFL, fr = p.legFR, bl = p.legBL, br = p.legBR;
    const t = p.tail, e = p.eyes;
    const m = p.mouth || {}, sp = p.spinner || {}, sh = p.shadow || {}, fx = p.fx || {};
    return [
        f(r,'x'), f(r,'y'), f(r,'z'), f(r,'yaw'), f(r,'pitch'), f(r,'roll'), f(r,'pivotY'), f(r,'squash',1),
        f(pe,'x'), f(pe,'y'), f(pe,'z'), f(pe,'roll'),
        f(ch,'x'), f(ch,'y'), f(ch,'z'), f(ch,'roll'),
        f(h,'x'), f(h,'y'), f(h,'z'), f(h,'yaw'), f(h,'pitch'), f(h,'roll'),
        f(el,'pitch'), f(el,'splay'), f(er,'pitch'), f(er,'splay'),
        f(fl,'x'), f(fl,'y'), f(fl,'z'), f(fl,'curl'),
        f(fr,'x'), f(fr,'y'), f(fr,'z'), f(fr,'curl'),
        f(bl,'x'), f(bl,'y'), f(bl,'z'), f(bl,'curl'),
        f(br,'x'), f(br,'y'), f(br,'z'), f(br,'curl'),
        f(t,'lift'), f(t,'side'), f(t,'curlUp'), f(t,'curlSide'), f(t,'wave'), f(t,'phase'), f(t,'ground',1),
        f(e,'open',1), f(e,'lookX'), f(e,'lookY'), f(e,'happy'), f(e,'dizzy'), f(e,'phase'),
        f(m,'open'),
        f(sp,'alpha'), f(sp,'phase'),
        f(sh,'alpha',1), f(sh,'scale',1),
        f(fx,'zzz'), f(fx,'hearts'), f(fx,'stars'), f(fx,'impactL'), f(fx,'impactR'), f(fx,'purr'),
        f(fx,'meow'), f(fx,'loud',1), f(fx,'boil'), f(fx,'phase'),
    ];
}

function recordPose(pose, coat, adjustTail, meta = {}) {
    // Snapshot the raw pose *before* CatRig.draw applies the coat pose hook:
    // the C++ rig applies the same hook at draw time.
    const raw = CatPose.make(pose);
    let tailIndex = -1;
    CatRig.coat = coat;
    const sk = CatRig.solve(pose);
    if (typeof adjustTail === 'function') {
        adjustTail(sk.tail, sk._.tr);
        const flat = [];
        for (let i = 0; i < 13; i++) {
            const p = sk.tail[i];
            flat.push(p ? p.x : 0, p ? p.y : 0, p ? p.z : 0);
        }
        tailIndex = tails.length / 39;
        tails.push(flat);
    }
    frames.push({
        pose: poseArray(raw),
        board: meta.board || 0,
        height: meta.height || 0,
        fold: meta.fold || 0,
        tail: tailIndex,
    });
}

function addClip(owner, kind, dirs, count, duration, loop, sample) {
    const first = frames.length;
    for (let d = 0; d < dirs; d++) {
        for (let f = 0; f < count; f++) {
            sample(d, f, count);
        }
    }
    list(owner).push({ kind, dirs, count, duration, loop: !!loop, first });
}

// ---------- shared directional gait / gesture clips ----------
function exportShared() {
    const owner = 'shared';
    const { idle, walk, run, sit, lieDown, sleep, wake } = CatClips.clips;
    const standing = idle.pose(0);
    for (const [key, dirs, count] of [
        ['walk', 16, 24], ['run', 16, 20], ['stretch', 16, 1],
        ['pawLeft', 8, 15], ['pawRight', 8, 15], ['pawBoth', 8, 18],
        ['roll', 8, 26], ['spinFall', 8, 64],
    ]) {
        if (['walk','run','pawLeft','pawRight','pawBoth'].includes(key)) continue; // existing C++ clips stay
        const c = CatClips.clips[key];
        const kind = key === 'stretch' ? NK.PushIdle : key === 'roll' ? NK.Roll : NK.SpinFall;
        addClip(owner, kind, dirs, count, key === 'roll' ? 0.64 : key === 'spinFall' ? 2.2 : 1, c.loop, (d, f, n) => {
            const yaw = dirs === 1 ? -Math.PI / 4 : TAU * d / dirs;
            const t = f / (c.loop ? n : Math.max(1, n - 1));
            const pose = key === 'stretch' ? CatClips.stretchAt(t, 24) : c.pose(t, yaw);
            pose.root.yaw += yaw;
            recordPose(pose, 'black');
        });
    }
    addClip(owner, NK.Idle, 16, 37, 1, true, (d, f, n) => {
        const yaw = TAU * d / 16;
        const pose = CatPose.make(standing);
        const sway = -Math.cos(Math.PI * f / (n - 1));
        pose.tail.side += 0.18 * sway;
        pose.tail.curlSide += 0.34 * sway;
        pose.root.yaw += yaw;
        recordPose(pose, 'black');
    });
    for (const [name, kind, stride] of [['slowWalk', NK.SlowWalk, 0.55], ['lastStep', NK.LastStep, 0.22]]) {
        addClip(owner, kind, 16, 16, 1, true, (d, f, n) => {
            const yaw = TAU * d / 16;
            const pose = CatPose.lerp(standing, walk.pose(f / n, yaw), stride);
            if (name === 'lastStep') Object.assign(pose.tail, standing.tail);
            pose.root.yaw += yaw;
            recordPose(pose, 'black');
        });
    }
    for (const [name, kind, gait, stride, count] of [
        ['pushLastStep', NK.PushLastStep, walk, 0.22, 12],
        ['pushSlowWalk', NK.PushSlowWalk, walk, 0.55, 16],
        ['pushWalk', NK.PushWalk, walk, 1, 20],
        ['pushRun', NK.PushRun, run, 1, 20],
    ]) {
        addClip(owner, kind, 16, count, 1, true, (d, f, n) => {
            const yaw = TAU * d / 16;
            const phase = f / n;
            const pose = CatClips.stretchAt(phase, 24);
            const step = gait.pose(phase, yaw);
            for (const leg of ['legBL', 'legBR']) {
                const foot = step[leg];
                pose[leg].y += stride * foot.y;
                pose[leg].z += 0.85 * stride * (foot.z - standing[leg].z);
                pose[leg].curl += stride * foot.curl;
            }
            pose.pelvis.y += 0.45 * stride * (step.pelvis.y - standing.pelvis.y);
            pose.root.yaw += yaw;
            recordPose(pose, 'black');
        });
    }
}

function bakeAll() {
    const table = [];
    const pngOffsets = new Map(); // unused in keyframe export; keeps bake structure simple
    const record = (owner, kind, dirs, count, duration, loop, emit) => {
        addClip(owner, kind, dirs, count, duration, loop, (d, f, n) => emit(d, f, n));
    };

    // Copies the per-coat rest recipe from fork bake.cjs: every frame samples
    // the source pose, scales its shadow, records board/height/fold metadata
    // and captures the solved tail after adjustTail runs.
    async function exportRestCoat(coat) {
        const { idle, walk, run, sit, lieDown, sleep, wake } = CatClips.clips;
        const standing = idle.pose(0);
        const seated = sit.pose(0);
        const renderPose = (pose, proneDetail, adjustTail, board, height) => {
            // pose.shadow was adjusted by caller.
            recordPose(pose, coat, adjustTail, {
                board: board || 0, height: height || 0, fold: proneDetail || 0,
            });
        };
        const drawPose = (pose, yaw, proneDetail = 0, adjustTail, board = 0, height = 0) => {
            pose.root.yaw += yaw;
            renderPose(pose, proneDetail, adjustTail, board, height);
        };

        // Rest clips that fork used to bake before its breed branch.
        record(coat, NK.Circle, 1, 96, 2.1, false, (_, f, n) => {
            const t = f / (n - 1);
            const path = ease(t);
            const yaw = restYaw + TAU * path;
            const stride = ease(Math.min(1, t / 0.12, (1 - t) / 0.12));
            drawPose(CatPose.lerp(standing, walk.pose((path * 3) % 1, yaw), stride), yaw);
        });
        record(coat, NK.SitDown, 1, 16, 0.45, false, (_, f, n) => {
            const t = f / (n - 1);
            drawPose(CatPose.lerp(lieDown.pose(0.28 * t, restYaw), seated, ease(t)), restYaw);
        });

        const tailHeadings = tail => tail.slice(1).map((point, i) =>
            Math.atan2(point.x - tail[i].x, point.z - tail[i].z));
        const tailStep = CatRig.DIM.tailLen / CatRig.DIM.tailN;
        const moveTailPoint = (point, prev, height, heading) => {
            const reach = Math.sqrt(Math.max(0.05, tailStep ** 2 - (height - prev.y) ** 2));
            point.x = prev.x + reach * Math.sin(heading);
            point.y = height;
            point.z = prev.z + reach * Math.cos(heading);
        };
        const bendTailTip = (tail, amount) => {
            if (!amount) return;
            const headings = tailHeadings(tail);
            const fixed = Math.floor(tail.length / 2);
            for (let i = fixed + 1; i < tail.length; i++) {
                const tip = ease((i - fixed) / (tail.length - 1 - fixed));
                moveTailPoint(tail[i], tail[i - 1], tail[i].y, headings[i - 1] + amount * tip);
            }
        };
        const sitSway = t => {
            const blend = ease(Math.min(1, t / 0.055, (1 - t) / 0.055));
            return t === 1 ? 0 : Math.sin(TAU * t) * blend;
        };
        const tiltSeatedHead = (pose, sway) => {
            pose.head.roll += 0.26 * sway;
            pose.head.yaw += 0.11 * sway;
            pose.head.pitch -= 0.04 * Math.abs(sway);
        };
        record(coat, NK.Sit, 1, 85, 15, true, (_, f, n) => {
            const t = f / (n - 1);
            const sway = sitSway(t);
            const pose = CatPose.make(seated);
            tiltSeatedHead(pose, sway);
            pose.root.yaw += restYaw;
            recordPose(pose, coat, tail => bendTailTip(tail, 0.66 * sway));
        });

        const sleepFrames = 10, lieDownFrames = 32, turnFrames = 52;
        const sleeping = sleep.pose(0);
        Object.assign(sleeping.pelvis, { x: 11, y: 12, z: -11 });
        Object.assign(sleeping.chest, { x: -5, y: 11.5, z: 1 });
        Object.assign(sleeping.head, { x: 4, y: 12.5, z: 15, yaw: 1.05, pitch: 0.30, roll: 0.30 });
        Object.assign(sleeping.legFL, { x: 11, y: 0, z: 8, curl: 1 });
        Object.assign(sleeping.legFR, { x: -3, y: 0, z: 11, curl: 1 });
        Object.assign(sleeping.legBL, { x: 16, y: 0, z: 1, curl: 0.9 });
        Object.assign(sleeping.legBR, { x: 1, y: 0, z: -7, curl: 0.9 });
        Object.assign(sleeping.tail, { lift: -0.22, side: 1.55, curlSide: 2.5 });

        const lying = lieDown.pose(0.55, restYaw);
        Object.assign(lying.pelvis, { x: 0, y: 12, z: -18 });
        Object.assign(lying.chest, { x: 0, y: 13.5, z: 10 });
        Object.assign(lying.head, { x: 0, y: 31, z: 24, yaw: 0.15, pitch: 0.09, roll: 0.04 });
        Object.assign(lying.legFL, { x: 9, y: 0, z: 49, curl: 0 });
        Object.assign(lying.legFR, { x: -9, y: 0, z: 44, curl: 0 });
        Object.assign(lying.legBL, { x: 14, y: 0, z: -15, curl: 0.78 });
        Object.assign(lying.legBR, { x: -11, y: 0, z: -18, curl: 0.82 });
        Object.assign(lying.tail, { lift: -0.35, side: 0.64, curlUp: 0, curlSide: 1.18 });
        lying.eyes.open = 0.9;
        if (coat === 'black') {
            lying.root.yaw = -0.12;
            Object.assign(lying.pelvis, { y: 13 });
            Object.assign(lying.chest, { y: 14, z: 8 });
            Object.assign(lying.head, { y: 33, z: 18, pitch: 0 });
            Object.assign(lying.legFL, { x: 6, z: 8, curl: 1 });
            Object.assign(lying.legFR, { x: -6, z: 10, curl: 1 });
            lying.legBL.x = 13;
        }
        const bellyUp = CatPose.make(sleeping);
        Object.assign(bellyUp.root, { roll: 2.88, yaw: -Math.PI / 4 - 0.14, pivotY: 13, y: 1.5 });
        Object.assign(bellyUp.pelvis, { x: 0, y: 13, z: -27 });
        Object.assign(bellyUp.chest, { x: 0, y: 14, z: 12 });
        Object.assign(bellyUp.head, { x: -4, y: 8, z: 34, yaw: 0.2, pitch: -0.22, roll: -0.7 });
        Object.assign(bellyUp.legFL, { x: 11, y: -17, z: 14, curl: 1 });
        Object.assign(bellyUp.legFR, { x: -10, y: -20, z: 20, curl: 0.95 });
        Object.assign(bellyUp.legBL, { x: 18, y: -12, z: -19, curl: 0.7 });
        Object.assign(bellyUp.legBR, { x: -22, y: -10, z: -29, curl: 0.6 });
        Object.assign(bellyUp.tail, { lift: 0.02, side: -1.1, curlSide: 1.3 });

        const restTailHeadings = pose => {
            CatRig.coat = coat;
            const oriented = CatPose.make(pose);
            oriented.root.yaw += restYaw;
            return tailHeadings(CatRig.solve(oriented).tail);
        };
        const curledTail = restTailHeadings(sleeping), flatTail = restTailHeadings(bellyUp);
        const settleTail = (weight, roll, prone = 0) => {
            return (tail, radius) => {
                if (weight === 0) return;
                const headings = roll === undefined ? tailHeadings(tail) : curledTail.map((angle, i) =>
                    angle + (flatTail[i] - angle) * roll);
                tail[0].y -= 8.5 * weight * prone;
                const startY = tail[0].y;
                for (let i = 1; i < tail.length; i++) {
                    const prev = tail[i - 1], point = tail[i], floor = radius(i) + 0.6 - 0.38 * prone;
                    const height = floor + (startY - floor) * (1 - ease(Math.min(1, i / (8 - 4.5 * prone))));
                    const y = point.y + (height - point.y) * weight;
                    const along = (i - 1) / (tail.length - 2);
                    const heading = headings[i - 1];
                    const reverse = 2 * CatPose.wrap(headings[0] - heading);
                    const bend = prone * weight * (reverse - 0.12 - 0.24 * Math.sin(TAU * along) + 0.18 * ease(along));
                    moveTailPoint(point, prev, y, heading + bend);
                }
            };
        };
        const sleepTail = settleTail(1);
        const proneTail = settleTail(1, undefined, 1);
        const earFlick = t => ease(Math.min(1, t / 0.24, (1 - t) / 0.54));
        const earPose = (side, t) => {
            const flick = earFlick(Math.min(1, t / 0.45));
            const pose = CatPose.make(lying);
            pose[side].pitch += 0.27 * flick;
            pose[side].splay += 0.35 * flick;
            pose.eyes.open -= 0.30 * flick;
            return pose;
        };
        const earTail = (side, t) => (tail, radius) => {
            proneTail(tail, radius);
            const tailPhase = Math.max(0, 2 * t - 1);
            bendTailTip(tail, side * 0.43 * earFlick(tailPhase));
        };
        const forelegsLowered = CatPose.make(lying);
        Object.assign(forelegsLowered.pelvis, { y: 25, z: -18 });
        Object.assign(forelegsLowered.chest, { y: 16, z: 8 });
        Object.assign(forelegsLowered.head, { y: 35, z: 20 });
        const reaching = coat === 'black' ? standing : CatPose.lerp(standing, lying, 0.8);
        Object.assign(forelegsLowered.legFL, reaching.legFL);
        Object.assign(forelegsLowered.legFR, reaching.legFR);
        Object.assign(forelegsLowered.legBL, standing.legBL);
        Object.assign(forelegsLowered.legBR, standing.legBR);
        const sleepPose = (base, phase) => {
            const pose = CatPose.make(base);
            pose.fx.phase = phase / 3;
            return pose;
        };
        const lieDownPose = t => {
            if (t < 0.48) return CatPose.lerp(standing, forelegsLowered, ease(t / 0.48));
            return CatPose.lerp(forelegsLowered, lying, ease((t - 0.48) / 0.52));
        };
        const dozePose = t => {
            const pose = CatPose.lerp(lying, sleeping, ease(t));
            pose.fx.zzz = ease(Math.max(0, (t - 0.55) / 0.45));
            return pose;
        };
        const turnPose = t => {
            const pose = CatPose.lerp(sleeping, bellyUp, ease(t));
            const shift = Math.sin(Math.PI * t) ** 2;
            pose.root.x += 5 * shift;
            pose.root.pivotY += 1.5 * shift;
            pose.legFL.x -= 3 * shift; pose.legFR.x += 3 * shift;
            pose.legFL.y += 4 * shift; pose.legFR.y += 4 * shift;
            return pose;
        };
        const bedtimeClips = [
            ['lieDown', NK.LieDown, lieDownFrames, lieDownPose, false,
                t => ease(Math.max(0, (t - 0.72) / 0.28)),
                t => settleTail(ease(Math.max(0, (t - 0.48) / 0.52)), undefined, 1)],
            ['earFlickLeft', NK.EarFlickLeft, 19, t => earPose('earL', t), false, () => 1, t => earTail(1, t)],
            ['earFlickRight', NK.EarFlickRight, 19, t => earPose('earR', t), false, () => 1, t => earTail(-1, t)],
            ['doze', NK.Doze, 27, dozePose, false, t => 1 - ease(t),
                t => settleTail(1, undefined, 1 - ease(t))],
            ['sleep', NK.Sleep, sleepFrames, t => sleepPose(sleeping, t), true, null, () => sleepTail],
            ['sleepTurn', NK.SleepTurn, turnFrames, turnPose, false, null, t => settleTail(1, ease(t))],
            ['sleepOnBack', NK.SleepOnBack, sleepFrames, t => sleepPose(bellyUp, t), true, null, () => sleepTail],
        ];
        for (const [name, kind, count, poseAt, loop, foldAt, tailAt] of bedtimeClips) {
            record(coat, kind, 1, count, loop ? 1 : name === 'lieDown' ? 1.45 : name === 'doze' ? 1.1 : name === 'sleepTurn' ? 2.1 : name.startsWith('ear') ? 0.6 : 1, loop, (_, f, n) => {
                const t = f / (loop ? n : n - 1);
                drawPose(poseAt(t), restYaw, foldAt ? foldAt(t) ?? 0 : 0, tailAt ? tailAt(t) : undefined);
            });
        }
        const rise = wake.pose(0.36, restYaw);
        const frontStretch = wake.pose(0.60, restYaw);
        frontStretch.pelvis.y = 43; frontStretch.pelvis.z = -24;
        frontStretch.chest.y = 7; frontStretch.chest.z = 17;
        frontStretch.head.y = 16; frontStretch.head.z = 34; frontStretch.head.pitch = -0.38;
        frontStretch.legFL.z = 49; frontStretch.legFR.z = 46;
        frontStretch.legBL.z = -23; frontStretch.legBR.z = -22;
        for (const [kind, initial] of [[NK.Wake, sleeping], [NK.WakeFromBack, bellyUp]]) {
            record(coat, kind, 1, 76, 1.5, false, (_, f, n) => {
                const t = f / (n - 1);
                let pose;
                if (t < 0.32) {
                    const u = ease(t / 0.32);
                    pose = CatPose.lerp(initial, rise, u);
                    if (initial === bellyUp) {
                        const tuck = Math.sin(Math.PI * u);
                        pose.legFL.z += 7 * tuck; pose.legFR.z += 5 * tuck; pose.head.y += 4 * tuck;
                    }
                } else if (t < 0.64) {
                    pose = CatPose.lerp(rise, frontStretch, ease((t - 0.32) / 0.32));
                } else {
                    pose = CatPose.lerp(frontStretch, standing, ease(Math.max(0, (t - 0.80) / 0.20)));
                }
                const adjustTail = t < 0.32 ? settleTail(1 - ease(t / 0.32)) : undefined;
                drawPose(pose, restYaw, 0, adjustTail);
            });
        }
        record(coat, NK.WakeRearStretch, 1, 48, 2.7, false, (_, f, n) => {
            const t = f / (n - 1);
            const pose = idle.pose(0);
            const reach = ease(Math.min(1, t / 0.42, (1 - t) / 0.38));
            for (const leg of ['legBL', 'legBR']) pose[leg].z -= 24 * reach;
            pose.pelvis.y -= 8 * reach; pose.pelvis.z += reach;
            pose.chest.y -= 1.5 * reach; pose.chest.z += 7 * reach;
            pose.head.y -= 2 * reach; pose.head.z += 7 * reach; pose.head.pitch -= 0.08 * reach;
            pose.tail.lift -= 0.2 * reach; pose.tail.side += 0.32 * reach;
            drawPose(pose, restYaw);
        });
    }

    // New-cat rest clips (mirrors bake.cjs rest branch).
    async function exportBreedCoat(coat) {
        const seated = CatClips.clips.sit.pose(0);
        const { idle, walk, run, sit, lieDown, sleep, wake } = CatClips.clips;
        const standing = idle.pose(0);
        const recordRest = (owner, kind, source, from = 0, to = 1, seconds = source.duration, extraMeta = {}) => {
            const count = seconds ? Math.max(2, Math.round(seconds * (source.loop ? 10 : 30)) + (source.loop ? 0 : 1)) : 1;
            record(owner, kind, 1, count, seconds || 0, !!source.loop, (_, f, n) => {
                const t = count === 1 ? 0 : from + (to - from) * f / (source.loop ? n : n - 1);
                const adjust = source.adjustTail ? source.adjustTail(t, restYaw) :
                    nameOf(source, owner, kind) === 'sitDown' ?
                        (tail, radius) => silverRest.restTail(tail, radius, undefined, ease(t)) :
                        silverRest.restTail;
                const pose = source.pose(t, restYaw);
                pose.root.yaw += restYaw;
                const board = source.board ? (source.board(t) ?? 0) : 0;
                const height = typeof source.height === 'function' ? source.height(t) : (source.height ?? 0);
                pose.shadow.alpha *= (source.shadow ? source.shadow(t) : undefined) ?? 1 - board;
                recordPose(pose, coat, adjust, { board, height, fold: 0 });
            });
        };
        const nameOf = (source, owner, kind) => kind === NK.SitDown ? 'sitDown' : '';
        const breed = breedRest[coat];
        const seatedSource = (breed || silverRest).sit;
        record(coat, NK.Sit, 1, 85, 15, true, (_, f, n) => {
            const t = f / (n - 1);
            const pose = seatedSource.pose(t, restYaw);
            const blend = ease(Math.min(1, t / 0.055, (1 - t) / 0.055));
            const sway = t === 1 ? 0 : Math.sin(TAU * t) * blend;
            pose.head.roll += 0.26 * sway;
            pose.head.yaw += 0.11 * sway;
            pose.head.pitch -= 0.04 * Math.abs(sway);
            pose.root.yaw += restYaw;
            recordPose(pose, coat, silverRest.restTail);
        });
        const { frontSeconds, slowFrontSeconds, holdSeconds, rearHoldStart } = silverRest.wakeTiming;
        extra.slowFrontSeconds = slowFrontSeconds;
        extra.holdSeconds = holdSeconds;
        const bakeWake = (suffix, fast, slow, owner) => {
            recordRest(owner, NK['Wake' + suffix], fast, 0, frontSeconds / fast.duration, frontSeconds);
            const fastAfter = fast.duration - frontSeconds - holdSeconds;
            const slowAfter = slow.duration - slowFrontSeconds - holdSeconds;
            recordRest(owner, NK['Recover' + suffix], fast, 1 - fastAfter / fast.duration, 1, fastAfter);
            const rearFrom = 1 - slowAfter / slow.duration;
            const rearPeak = rearFrom + rearHoldStart / slow.duration;
            const rearRelease = rearPeak + holdSeconds / slow.duration;
            recordRest(owner, NK['StretchRear' + suffix], slow, rearFrom, rearPeak, rearHoldStart);
            recordRest(owner, NK['RearRecover' + suffix], slow, rearRelease, 1, slowAfter - rearHoldStart - holdSeconds);
        };
        const restOwner = coat;
        if (breed) {
            const listKeys = ['sitDown', 'lieDown', 'prone', 'lookLeft', 'lookRight', 'doze', 'followFromSit', 'followFromProne'];
            if (breed.jumpAfterWake) listKeys.push('jumpAfterWake');
            const kindMap = {
                sitDown: NK.SitDown, lieDown: NK.LieDown, prone: NK.Prone,
                lookLeft: NK.LookLeft, lookRight: NK.LookRight, doze: NK.Doze,
                followFromSit: NK.FollowFromSit, followFromProne: NK.FollowFromProne,
                jumpAfterWake: NK.JumpAfterWake,
            };
            for (const name of listKeys) {
                recordRest(coat, kindMap[name], breed[name], 0, 1, breed[name].duration, { name });
            }
            if (breed.jumpAfterWake) {
                const exit = CatRig.project({ ...breed.boardExit, y: 0 });
                extra.boardExitX = exit.x; extra.boardExitY = exit.y;
                extra.boardApproach = breed.boardApproach;
            }
            const onRestSurface = breed.perched ?? (source => source);
            for (const [i, state] of breed.cycle.entries()) {
                recordRest(coat, NK['Sleep' + i], onRestSurface(state.sleep), 0, 1, state.sleep.duration);
                recordRest(coat, NK['Turn' + i], onRestSurface(state.turn), 0, 1, state.turn.duration);
                const board = breed.perched ? { board: () => 1 } : {};
                bakeWake(String(i),
                    onRestSurface({ ...silverRest.wakeClip(state.base, state.phase, false, coat), ...board }),
                    onRestSurface({ ...silverRest.wakeClip(state.base, state.phase, true, coat), ...board }), coat);
            }
            extra[coat + 'CycleCount'] = breed.cycle.length;
            if (breed.perched) {
                extra.boardTop = 0; extra.boardRight = 0; // filled below
            }
            return;
        }
        const silverKeys = ['sitDown', 'lieDown', 'prone', 'lowerChin', 'chinDown', 'doze',
            'sleep', 'curlUp', 'curledSleep', 'rollOnBack', 'sleepOnBack', 'rollToProne',
            'followFromSit', 'followFromProne', 'followFromChinDown'];
        const silverKind = {
            sitDown: NK.SitDown, lieDown: NK.LieDown, prone: NK.Prone,
            lowerChin: NK.LowerChin, chinDown: NK.ChinDown, doze: NK.Doze,
            sleep: NK.Sleep0, curlUp: NK.Turn0, curledSleep: NK.Sleep1, rollOnBack: NK.Turn1,
            sleepOnBack: NK.Sleep2, rollToProne: NK.Turn2,
            followFromSit: NK.FollowFromSit, followFromProne: NK.FollowFromProne,
            followFromChinDown: NK.FollowFromChinDown,
        };
        for (const name of silverKeys) {
            recordRest(coat, silverKind[name], silverRest[name], 0, 1, silverRest[name].duration, { name });
        }
        extra['silver_slowFrontSeconds'] = slowFrontSeconds;
        extra['silver_frontHoldSeconds'] = holdSeconds;
        extra.silverCycleCount = 3;
        for (const [suffix, idx] of [['Prone', 0], ['Curl', 1], ['Back', 2]]) {
            bakeWake(String(idx), silverRest['wakeFrom' + suffix], silverRest['slowWakeFrom' + suffix], coat);
        }
    }

    exportRestCoat('black');
    exportRestCoat('orange');
    exportBreedCoat('silver');
    exportBreedCoat('devon');
    exportBreedCoat('longhair');
}

function fmt(v) {
    if (!Number.isFinite(v)) v = 0;
    let s = Number(v).toPrecision(6);
    if (s.includes('e')) s = Number(v).toFixed(7);
    return s.replace(/0+$/g, '').replace(/\.$/, '') || '0';
}
const fmtf = v => { const s = fmt(v); return (s.includes('.') ? s : s + '.0') + 'f'; };

function emitHeader() {
    const lines = [];
    lines.push('// Generated by tools/rig/export_rest_clips.cjs from the fork JS truth.');
    lines.push('// Do not hand-edit; run the exporter after changing the upstream scripts.');
    lines.push('#pragma once');
    lines.push('namespace ccgen {');
    lines.push('struct RestFrame { float pose[70]; float board; float height; float fold; int tail; };');
    lines.push('struct RestClip { int kind; int dirs; int count; float duration; int loop; int first; };');
    lines.push('struct RestSkin { const RestClip* clips; int clipCount; };');
    // Tails
    lines.push('inline const float kRestTails[] = {');
    for (let i = 0; i < tails.length; i++) {
        lines.push('  ' + tails[i].map(fmtf).join(',') + ',');
    }
    if (!tails.length) lines.push('  0,');
    lines.push('};');
    lines.push('inline constexpr int kRestTailCount = ' + tails.length + ';');
    // Frames
    lines.push('inline const RestFrame kRestFrames[] = {');
    for (const f of frames) {
        lines.push('  { {' + f.pose.map(fmtf).join(',') + '}, ' +
            fmtf(f.board) + ', ' + fmtf(f.height) + ', ' + fmtf(f.fold) + ', ' + f.tail + ' },');
    }
    lines.push('};');
    lines.push('inline constexpr int kRestFrameCount = ' + frames.length + ';');
    // Clip tables
    for (const [owner, clips] of clipLists) {
        lines.push('inline const RestClip kRestClips_' + owner + '[] = {');
        for (const c of clips) {
            lines.push(`  { ${c.kind}, ${c.dirs}, ${c.count}, ${fmtf(c.duration)}, ${c.loop ? 1 : 0}, ${c.first} },`);
        }
        lines.push('};');
        lines.push('inline constexpr int kRestClipCount_' + owner + ' = ' + clips.length + ';');
    }
    lines.push('inline const RestClip* restClipsFor(int coat, int& n) {');
    lines.push('  switch (coat) {');
    lines.push('    case 0: n = kRestClipCount_black; return kRestClips_black;');
    lines.push('    case 1: n = kRestClipCount_orange; return kRestClips_orange;');
    lines.push('    case 12: n = kRestClipCount_silver; return kRestClips_silver;');
    lines.push('    case 13: n = kRestClipCount_devon; return kRestClips_devon;');
    lines.push('    case 14: n = kRestClipCount_longhair; return kRestClips_longhair;');
    lines.push('    default: n = 0; return nullptr;');
    lines.push('  }');
    lines.push('}');
    lines.push('inline const RestClip* findRestClip(int coat, int kind) {');
    lines.push('  int n = 0;');
    lines.push('  const RestClip* c = restClipsFor(coat, n);');
    lines.push('  for (int i = 0; i < n; i++) if (c[i].kind == kind) return &c[i];');
    lines.push('  int sn = 0;');
    const shared = clipLists.get('shared') || [];
    lines.push('  (void)sn;');
    lines.push('  for (int i = 0; i < kRestClipCount_shared; i++) if (kRestClips_shared[i].kind == kind) return &kRestClips_shared[i];');
    lines.push('  return nullptr;');
    lines.push('}');
    lines.push('inline const RestClip* findSharedRestClip(int kind) {');
    lines.push('  for (int i = 0; i < kRestClipCount_shared; i++) if (kRestClips_shared[i].kind == kind) return &kRestClips_shared[i];');
    lines.push('  return nullptr;');
    lines.push('}');
    lines.push('inline const RestFrame& restFrame(const RestClip& c, int local) { return kRestFrames[c.first + local]; }');
    lines.push('inline const float* restTail(int index) { return index < 0 ? nullptr : kRestTails + index * 39; }');
    // Extra constants
    const extras = {
        silverSlowFrontSeconds: extra.slowFrontSeconds,
        silverHoldSeconds: extra.holdSeconds,
        devonBoardExitX: extra.boardExitX,
        devonBoardExitY: extra.boardExitY,
        devonBoardApproach: extra.boardApproach,
        silverCycleCount: extra.silverCycleCount,
        devonCycleCount: extra.devonCycleCount,
        longhairCycleCount: extra.longhairCycleCount,
    };
    for (const [k, v] of Object.entries(extras)) {
        lines.push(`inline constexpr double ${k} = ${fmt(v ?? 0)};`);
    }
    lines.push('} // namespace ccgen');
    return lines.join('\n') + '\n';
}

async function main() {
    exportShared();
    bakeAll();
    const out = emitHeader();
    if (CHECK) {
        const old = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
        if (old !== out) { console.error('rest_clips_gen.h is stale'); process.exit(1); }
        console.log('rest clips up to date:', frames.length, 'frames;', tails.length, 'tail overrides');
        return;
    }
    fs.writeFileSync(OUT, out);
    console.log('wrote', path.relative(ROOT, OUT), frames.length, 'frames;', tails.length, 'tail overrides;',
        (out.length / 1024).toFixed(0), 'KiB');
}
main().catch(err => { console.error(err); process.exit(1); });