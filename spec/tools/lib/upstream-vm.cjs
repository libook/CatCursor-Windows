'use strict';
// Node VM loader for the upstream JS truth assets. Used only at development /
// build time by the reference converter; never shipped in a user runtime.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const UPSTREAM_RAWS = ['cat.js', 'calico.js', 'golden.js'];
const UPSTREAM_MODULES = ['cat_models.cjs', 'silver_rest.cjs', 'breed_rest.cjs'];

function loadUpstream(root) {
    const src = path.join(root, 'Resources', 'upstream');
    const tools = path.join(root, 'tools');
    const canvasPkg = require(path.join(tools, 'node_modules', '@napi-rs', 'canvas'));

    const logs = [];
    const sandbox = {
        console: {
            log: (...a) => logs.push(a.map(String).join(' ')),
            warn: (...a) => logs.push(a.map(String).join(' ')),
            error: (...a) => logs.push(a.map(String).join(' ')),
        },
        CatCalicoCanvas: canvasPkg.createCanvas,
    };
    const ctx = vm.createContext(sandbox);
    vm.runInContext('globalThis.window = globalThis;', ctx, { filename: 'cc-upstream-init.js' });

    const moduleCache = new Map();

    function moduleRequire(fromFile) {
        return function ccRequire(request) {
            if (request === '@napi-rs/canvas') return canvasPkg;
            if (!request.startsWith('.')) {
                throw new Error(`unsupported upstream require("${request}") from ${path.relative(root, fromFile)}`);
            }
            const resolved = path.resolve(path.dirname(fromFile), request);
            const norm = path.normalize(resolved);
            if (norm.split(path.sep).join('/').endsWith('/tools/node_modules/@napi-rs/canvas')) {
                return canvasPkg;
            }
            if (!fs.existsSync(norm)) {
                throw new Error(`missing upstream module "${request}" from ${path.relative(root, fromFile)}`);
            }
            return loadModule(norm);
        };
    }

    function loadModule(file) {
        const abs = path.normalize(path.resolve(file));
        if (moduleCache.has(abs)) return moduleCache.get(abs).exports;
        const code = fs.readFileSync(abs, 'utf8');
        const mod = { exports: {} };
        moduleCache.set(abs, mod);
        const wrapped = vm.runInContext(
            '(function (exports, require, module, __filename, __dirname) {\n' + code + '\n})',
            ctx,
            { filename: abs },
        );
        const localRequire = moduleRequire(abs);
        wrapped.call(mod.exports, mod.exports, localRequire, mod, abs, path.dirname(abs));
        return mod.exports;
    }

    for (const name of UPSTREAM_RAWS) {
        const file = path.join(src, name);
        vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: file });
    }
    loadModule(path.join(src, 'cat_models.cjs'));
    // Upstream macOS animal bundle (golden/dog/pug/dachshund/hamster/rabbit)
    // used by rig:"upstream" skins' classic clips. Kept in its own context so
    // its CatClips/CatRig globals do not collide with the local truth rig.
    const animCtx = vm.createContext({ console: sandbox.console });
    vm.runInContext('globalThis.window = globalThis;', animCtx, { filename: 'cc-upstream-anim-init.js' });
    const animFile = path.join(src, 'animals.js');
    vm.runInContext(fs.readFileSync(animFile, 'utf8'), animCtx, { filename: animFile });
    const animGlobal = vm.runInContext('globalThis', animCtx);
    const upstreamAnim = {
        context: animCtx,
        CatRig: animGlobal.CatRig,
        CatClips: animGlobal.CatClips,
        CatPose: animGlobal.CatPose,
    };
    if (!upstreamAnim.CatRig || !upstreamAnim.CatClips || !upstreamAnim.CatPose) {
        throw new Error('animals.js did not define CatRig/CatClips/CatPose');
    }
    const skins = loadModule(path.join(tools, 'rig', 'skins.cjs'));
    const silverRest = loadModule(path.join(src, 'silver_rest.cjs'));
    const breedRest = loadModule(path.join(src, 'breed_rest.cjs'));

    const global = vm.runInContext('globalThis', ctx);
    if (!global.CatRig || !global.CatClips || !global.CatPose) {
        throw new Error('upstream VM did not define CatRig/CatClips/CatPose');
    }
    return {
        context: ctx,
        global,
        CatRig: global.CatRig,
        CatClips: global.CatClips,
        CatPose: global.CatPose,
        skinsModule: skins,
        silverRest,
        breedRest,
        upstreamAnim,
        logs,
    };
}

module.exports = { loadUpstream, UPSTREAM_RAWS, UPSTREAM_MODULES };
