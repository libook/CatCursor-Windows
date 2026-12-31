#!/usr/bin/env node
'use strict';
// Reference converter (development / release build time only):
// upstream JS truth assets -> canonical .ccpack + diffable JSON manifest.
//
// Exit codes:
//   0  conversion succeeded / --check is up to date
//   1  conversion, validation or --check drift failure
//   2  usage or I/O error
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');

const {
    parseContracts, parseClassicTable, resolveSkinMeta, buildHookPrograms, extractShared, extractClassicForSkin, extractRestCoat, extractSkinSpecs,
} = require('./lib/extract-clips.cjs');
const { loadUpstream, UPSTREAM_RAWS, UPSTREAM_MODULES } = require('./lib/upstream-vm.cjs');
const { ConverterCache } = require('./lib/cache.cjs');
const {
    CONVERTER_NAME, CONVERTER_VERSION, HOOK_COMPILER_VERSION, buildPackModel,
} = require('./lib/build-pack.cjs');
const { CAPABILITIES } = require('./lib/capabilities.cjs');
const { FAMILY_HOOKS, compileHookForFamily } = require('./lib/hook-lowerings.cjs');
const { sha256Hex, stableStringify, normalizeLineEndings, writeFileAtomic } = require('./lib/canonical.cjs');
const { validatePackBuffer } = require('./validate-pack.cjs');
const { checkPackBudget, formatBudgetReport } = require('./lib/size.cjs');

const DEFAULT_SKINS = ['black', 'orange'];
const CACHE_SCHEMA_VERSION = 2;
const CLIP_SAMPLING_VERSION = 1;
const TOOLING_DEPENDENCY_FILES = [
    'hook-ir.cjs', 'hook-compiler.cjs', 'hook-lowerings.cjs', 'capabilities.cjs',
    'extract-clips.cjs', 'build-pack.cjs',
];
const INPUT_FILES = [
    'Resources/upstream/cat.js',
    'Resources/upstream/calico.js',
    'Resources/upstream/golden.js',
    'Resources/upstream/cat_models.cjs',
    'Resources/upstream/silver_rest.cjs',
    'Resources/upstream/breed_rest.cjs',
    'tools/rig/skins.cjs',
    'src/rig/skins.json',
    'src/animation_contract.h',
    'src/rig/pose_clips.h',
];
// Files whose content actually drives the zero-hook black/orange clip caches.
const CLIP_DEPENDENCY_FILES = [
    'Resources/upstream/cat.js',
    'Resources/upstream/silver_rest.cjs',
    'Resources/upstream/breed_rest.cjs',
    'tools/rig/skins.cjs',
    'src/animation_contract.h',
    'src/rig/pose_clips.h',
];

function msSince(start) {
    return Number(process.hrtime.bigint() - start) / 1e6;
}

function parseArgs(argv) {
    const opts = {
        root: path.resolve(__dirname, '..', '..'),
        skins: null,
        outDir: null,
        name: null,
        cacheDir: null,
        check: false,
        noCache: false,
        classicVariants: [],
        onlyClips: null,
        poolCompression: 'auto',
    };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        const take = (label) => {
            if (i + 1 >= argv.length) throw new Error(`missing value for ${label}`);
            return argv[++i];
        };
        if (a === '--root') opts.root = path.resolve(take('--root'));
        else if (a === '--skins') opts.skins = take('--skins').split(',').map(s => s.trim()).filter(Boolean);
        else if (a === '--out') opts.outDir = path.resolve(take('--out'));
        else if (a === '--name') opts.name = take('--name');
        else if (a === '--cache-dir') opts.cacheDir = path.resolve(take('--cache-dir'));
        else if (a === '--check') opts.check = true;
        else if (a === '--no-cache') opts.noCache = true;
        else if (a === '--classic-variants') opts.classicVariants = take('--classic-variants').split(',').map(s => s.trim()).filter(Boolean);
        else if (a === '--only-clips') opts.onlyClips = take('--only-clips').split(',').map(s => s.trim()).filter(Boolean);
        else if (a === '--pool-compression') opts.poolCompression = take('--pool-compression');
        else if (a === '--help' || a === '-h') opts.help = true;
        else throw new Error(`unknown option: ${a}`);
    }
    if (!opts.outDir) opts.outDir = path.join(opts.root, 'spec', 'generated');
    if (!opts.cacheDir) opts.cacheDir = path.join(opts.root, 'spec', '.cache', 'converter');
    return opts;
}

function usage() {
    return [
        'usage: node spec/tools/convert-assets.cjs [options]',
        '  --root <dir>        repository root (default: repo containing this script)',
        '  --skins <a,b>       skin keys to include, or "all" for all 15 skins (default: black,orange)',
        '  --out <dir>         output directory (default: <root>/spec/generated)',
        '  --name <base>       output basename without extension (default: selected skin keys joined by "-")',
        '  --cache-dir <dir>   content-addressed incremental cache (default: <root>/spec/.cache/converter)',
        '  --no-cache          bypass cache reads/writes (full cold conversion)',
        '  --classic-variants <a,b>  extract animal/style-specific classic clips for these skins',
        '  --only-clips <a,b>  keep only the listed clip keys (test fixtures / scoped packs)',
        '  --pool-compression <auto|always|never>  DEFLATE+planar pool encoding (default: auto when dense pack > 2.8 MB)',
        '  --check             cold recompute and compare against existing pack/manifest; never writes',
        'Exit codes: 0 = ok/up-to-date, 1 = conversion/drift/validation failure, 2 = usage/I/O error.',
    ].join('\n');
}

function loadRegistry(root) {
    const file = path.join(root, 'src', 'rig', 'skins.json');
    const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(rows)) throw new Error('src/rig/skins.json must be an array');
    const map = new Map();
    for (const row of rows) {
        if (!row || typeof row.key !== 'string' || !row.key) throw new Error('invalid skin entry in skins.json');
        if (map.has(row.key)) throw new Error(`duplicate skin key "${row.key}" in skins.json`);
        map.set(row.key, { key: row.key, title: row.title, rig: row.rig, coat: row.coat, animal: row.animal });
    }
    return { rows, map };
}

function selectSkins(registry, requested) {
    let keys;
    if (requested && requested.length > 0) {
        if (requested.length === 1 && requested[0] === 'all') keys = registry.rows.map(r => r.key);
        else keys = requested;
    } else {
        keys = DEFAULT_SKINS.slice();
    }
    const seen = new Set();
    const out = [];
    for (const key of keys) {
        if (seen.has(key)) throw new Error(`skin "${key}" requested more than once`);
        seen.add(key);
        const row = registry.map.get(key);
        if (!row) throw new Error(`skin "${key}" not found in src/rig/skins.json`);
        out.push(row);
    }
    if (out.length === 0) throw new Error('no skins selected');
    return out;
}

function hashInputs(root, files) {
    const out = [];
    for (const rel of files) {
        const abs = path.join(root, ...rel.split('/'));
        const buf = fs.readFileSync(abs);
        out.push({ path: rel, sha256: sha256Hex(buf) });
    }
    return out.sort((a, b) => a.path.localeCompare(b.path));
}

function resolveUpstreamCommit(root, files) {
    const paths = files.map(f => f.path);
    try {
        let r = cp.spawnSync('git', ['log', '-1', '--format=%H', '--', ...paths], {
            cwd: root, encoding: 'utf8', timeout: 15000,
        });
        let commit = (r.stdout || '').trim();
        if (r.status === 0 && /^[0-9a-f]{40}$/.test(commit)) return commit;
        r = cp.spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', timeout: 15000 });
        commit = (r.stdout || '').trim();
        if (r.status === 0 && /^[0-9a-f]{40}$/.test(commit)) return commit;
    } catch {
        // fall through to unknown
    }
    return 'unknown';
}

function toolingHash() {
    const h = require('node:crypto').createHash('sha256');
    for (const f of TOOLING_DEPENDENCY_FILES) {
        h.update(f);
        h.update(fs.readFileSync(path.join(__dirname, 'lib', f)));
    }
    return h.digest('hex');
}

function cacheKeys(root, registry, selected, contractsHash, inputFiles) {
    const inputHashMap = new Map(inputFiles.map(f => [f.path, f.sha256]));
    const depHashes = CLIP_DEPENDENCY_FILES.map(p => {
        if (!inputHashMap.has(p)) throw new Error(`missing dependency hash for ${p}`);
        return `${p}:${inputHashMap.get(p)}`;
    }).join('\n');
    const tooling = toolingHash();
    const sharedKey = sha256Hex(stableStringify({
        schema: CACHE_SCHEMA_VERSION,
        sampling: CLIP_SAMPLING_VERSION,
        tooling,
        dependencies: sha256Hex(depHashes),
        contracts: contractsHash,
    }));
    const skins = new Map();
    for (const s of selected) {
        skins.set(s.key, sha256Hex(stableStringify({
            schema: CACHE_SCHEMA_VERSION,
            sampling: CLIP_SAMPLING_VERSION,
            tooling,
            sharedKey,
            skin: { key: s.key, rig: s.rig, animal: s.animal, coat: s.coat },
        })));
    }
    void registry;
    return { sharedKey, skins };
}

function buildManifest({ packBuffer, packFile, upstreamCommit, upstreamFiles, model }) {
    const sha = sha256Hex(packBuffer);
    return {
        schemaVersion: 1,
        formatVersion: { major: 1, minor: 0 },
        converter: { name: CONVERTER_NAME, version: CONVERTER_VERSION },
        hookCompiler: { version: HOOK_COMPILER_VERSION },
        upstream: {
            commit: upstreamCommit,
            files: upstreamFiles.map(f => ({ path: f.path, sha256: f.sha256 })),
        },
        pack: {
            file: packFile,
            sha256: sha,
            sizeBytes: packBuffer.length,
            sectionCount: model.breakdown.length,
        },
        pool: {
            frames: model.stats.frames,
            clips: model.stats.clips,
            tailRefs: model.stats.tailRefs,
            uniqueTailCurves: model.stats.tails,
            hookPrograms: model.stats.hookPrograms,
            capabilities: model.stats.capabilities,
        },
        skins: model.manifestSkins,
    };
}

function extractColdOrIncremental({ root, selected, contracts, classicTable, cache, useCache, classicVariants, onlyClips }) {
    const sharedKey = cache.keys.sharedKey;
    let shared = useCache ? cache.read('shared', sharedKey) : null;
    const sharedState = shared ? 'hit' : 'miss';
    const skinData = new Map();
    const skinCacheState = new Map();
    const variantSet = new Set(classicVariants || []);
    for (const s of selected) {
        const key = cache.keys.skins.get(s.key);
        const data = (useCache && !variantSet.has(s.key)) ? cache.read(s.key, key) : null;
        if (data) {
            skinData.set(s.key, data);
            skinCacheState.set(s.key, 'hit');
        } else {
            skinCacheState.set(s.key, 'miss');
            skinData.set(s.key, null);
        }
    }
    const needVm = !shared || selected.some(s => !skinData.get(s.key));
    let upstream = null;
    let vmLoadMs = 0;
    let extractMs = 0;
    if (needVm) {
        const tVm = process.hrtime.bigint();
        upstream = loadUpstream(root);
        vmLoadMs = msSince(tVm);
        if (!shared) {
            const t = process.hrtime.bigint();
            shared = extractShared({ upstream, contracts, classicTable });
            extractMs += msSince(t);
            if (useCache && shared) cache.write('shared', sharedKey, shared);
        }
        for (const s of selected) {
            if (skinData.get(s.key)) continue;
            const meta = resolveSkinMeta(upstream, s);
            if (variantSet.has(s.key) && s.rig === 'upstream' && upstream.upstreamAnim) {
                const anim = upstream.upstreamAnim.CatRig.ANIMALS[s.animal] || upstream.upstreamAnim.CatRig.ANIMALS[s.coat];
                if (anim && Number(anim.scale)) meta.animalScale = Number(anim.scale);
            }
            const t = process.hrtime.bigint();
            const hooksBuilt = buildHookPrograms(upstream, s, meta);
            const rest = extractRestCoat({ upstream, contracts }, s);
            const specs = extractSkinSpecs(upstream, s);
            // Exact per-skin spec is authoritative for rendering scale too (animals
            // sharing a coat name across local/upstream rigs can differ).
            if (specs && specs.animal && Number(specs.animal.scale)) meta.animalScale = Number(specs.animal.scale);
            let classic;
            if (variantSet.has(s.key)) {
                const variantClips = s.rig === 'upstream' && upstream.upstreamAnim ? upstream.upstreamAnim.CatClips : upstream.CatClips;
                const animal = s.animal && s.animal !== 'cat' && variantClips.own && variantClips.own[s.animal]
                    ? s.animal : null;
                classic = extractClassicForSkin({ upstream, contracts, classicTable }, s, { animal, stylePose: true });
            }
            extractMs += msSince(t);
            const data = {
                clips: rest.clips,
                meta,
                specs,
                hooks: hooksBuilt.programs,
                capabilities: hooksBuilt.capabilities,
            };
            if (classic) data.classic = classic;
            skinData.set(s.key, data);
            if (useCache) cache.write(s.key, cache.keys.skins.get(s.key), data);
        }
    }
    const skinsMeta = selected.map(s => {
        const data = skinData.get(s.key);
        if (!data || !data.meta) throw new Error(`missing metadata for skin ${s.key}`);
        return {
            key: s.key,
            title: s.title,
            rig: s.rig,
            animal: s.animal,
            coat: s.coat,
            owner: data.meta.owner,
            family: data.meta.family,
            hookFamily: data.meta.hookFamily,
            animalScale: data.meta.animalScale,
        };
    });
    if (onlyClips && onlyClips.length) {
        const allow = new Set(onlyClips);
        const keep = c => allow.has(String(c.contract || '').replace(/^clip\./, '')) || allow.has(String(c.contract || ''));
        shared = { ...shared, clips: (shared.clips || []).filter(keep) };
        for (const [key, data] of skinData.entries()) {
            const copy = { ...data, clips: (data.clips || []).filter(keep) };
            if (data.classic) copy.classic = data.classic.filter(keep);
            skinData.set(key, copy);
        }
    }
    return {
        shared,
        skinData,
        skinsMeta,
        sharedState,
        skinCacheState,
        stats: {
            vmLoaded: needVm,
            vmLoadMs: Number(vmLoadMs.toFixed(2)),
            extractMs: Number(extractMs.toFixed(2)),
        },
    };
}

function flattenJsonDiff(expected, actual, prefix = '', out = []) {
    if (out.length >= 25) return out;
    if (Object.is(expected, actual)) return out;
    if (typeof expected !== typeof actual || expected === null || actual === null ||
        Array.isArray(expected) !== Array.isArray(actual) || typeof expected !== 'object') {
        out.push(`${prefix || '<root>'}: expected ${JSON.stringify(expected)} actual ${JSON.stringify(actual)}`);
        return out;
    }
    if (Array.isArray(expected)) {
        const n = Math.max(expected.length, actual.length);
        for (let i = 0; i < n && out.length < 25; i++) {
            if (i >= expected.length) out.push(`${prefix}[${i}]: unexpected item ${JSON.stringify(actual[i])}`);
            else if (i >= actual.length) out.push(`${prefix}[${i}]: missing item ${JSON.stringify(expected[i])}`);
            else flattenJsonDiff(expected[i], actual[i], `${prefix}[${i}]`, out);
        }
        return out;
    }
    const keys = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort();
    for (const k of keys) {
        if (out.length >= 25) break;
        const p = prefix ? `${prefix}.${k}` : k;
        if (!(k in expected)) out.push(`${p}: unexpected field ${JSON.stringify(actual[k])}`);
        else if (!(k in actual)) out.push(`${p}: missing field (expected ${JSON.stringify(expected[k])})`);
        else flattenJsonDiff(expected[k], actual[k], p, out);
    }
    return out;
}

function loweringFunctionNames(source) {
    const names = [];
    const re = /^\s*function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/gm;
    let m;
    while ((m = re.exec(source)) !== null) names.push(m[1]);
    return names;
}

function buildCoverage(model) {
    const usedCaps = [];
    for (const cap of CAPABILITIES) {
        const appliedSkins = model.manifestSkins
            .filter(s => (s.capabilities || []).includes(cap.id))
            .map(s => s.key);
        if (appliedSkins.length === 0) continue;
        usedCaps.push({
            id: cap.id,
            version: cap.version,
            kind: cap.kind,
            params: cap.params || [],
            missingBehavior: cap.missingBehavior,
            description: cap.description,
            appliedSkins,
        });
    }
    const capById = new Map(CAPABILITIES.map(c => [c.id, c]));
    const families = Object.keys(FAMILY_HOOKS).map(family => {
        const hooks = FAMILY_HOOKS[family].map(kind => {
            const compiled = compileHookForFamily(family, kind);
            const fnNames = loweringFunctionNames(compiled.source || '');
            const entryName = fnNames[0] || kind;
            const helpers = fnNames.slice(1);
            const appliedSkins = model.manifestSkins
                .filter(s => s.hookFamily === family && (s.hooks || []).some(h => h.name === compiled.name))
                .map(s => s.key);
            let note = 'compiled to core CCIR primitives only';
            if (compiled.mode.startsWith('capability:')) {
                const capId = compiled.capabilities[0];
                const cap = capById.get(capId);
                note = `registered capability ${capId} (${cap ? cap.kind : 'unknown'}): ${cap ? cap.description : 'no registry entry'}`;
            } else if (compiled.mode === 'core+capability') {
                note = `core CCIR primitives plus registered capability call(s): ${compiled.capabilities.join(', ')}`;
            }
            return {
                kind,
                name: compiled.name,
                entry: entryName,
                helpers,
                loweringFunctionCount: fnNames.length,
                mode: compiled.mode,
                capabilities: compiled.capabilities,
                sourceHash: compiled.sourceHash,
                programHashFullRegistry: compiled.programHash,
                stepLimit: compiled.stepLimit,
                instructionCount: compiled.instructionCount,
                appliedSkins,
                note,
            };
        });
        return {
            family,
            note: hooks.length === 0 ? 'no upstream hooks for this family' : `${hooks.length} lowering function(s)`,
            hooks,
        };
    });
    return {
        schemaVersion: 1,
        generator: { name: CONVERTER_NAME, version: CONVERTER_VERSION },
        hookCompiler: { version: HOOK_COMPILER_VERSION },
        capabilities: usedCaps,
        families,
        skins: model.manifestSkins.map(s => ({
            key: s.key,
            coat: s.coat,
            hookFamily: s.hookFamily,
            capabilities: s.capabilities,
            hooks: (s.hooks || []).map(h => ({
                name: h.name,
                kind: h.kind,
                mode: h.mode,
                capabilities: h.capabilities,
                programHash: h.programHash,
                sourceHash: h.sourceHash,
                upstreamHash: h.upstreamHash || null,
                stepLimit: h.stepLimit,
                instructionCount: h.instructionCount,
            })),
        })),
    };
}

function checkOutputs(outDir, name, packBuffer, manifestText, coverageText) {
    const packFile = path.join(outDir, `${name}.ccpack`);
    const manifestFile = path.join(outDir, `${name}.manifest.json`);
    const diffs = [];
    if (!fs.existsSync(packFile)) {
        diffs.push(`pack: missing ${packFile}`);
    } else {
        const actual = fs.readFileSync(packFile);
        if (!actual.equals(packBuffer)) {
            let first = -1;
            const n = Math.min(actual.length, packBuffer.length);
            for (let i = 0; i < n; i++) {
                if (actual[i] !== packBuffer[i]) { first = i; break; }
            }
            if (first < 0 && actual.length !== packBuffer.length) first = n;
            diffs.push(`pack: content differs (expected sha256 ${sha256Hex(packBuffer)} ${packBuffer.length} B, actual sha256 ${sha256Hex(actual)} ${actual.length} B, first_diff_offset ${first})`);
        }
    }
    if (!fs.existsSync(manifestFile)) {
        diffs.push(`manifest: missing ${manifestFile}`);
    } else {
        const rawActual = fs.readFileSync(manifestFile);
        let actualText = rawActual.toString('utf8');
        if (actualText.charCodeAt(0) === 0xfeff) actualText = actualText.slice(1);
        if (normalizeLineEndings(actualText) !== normalizeLineEndings(manifestText)) {
            const lines = [];
            try {
                const actualJson = JSON.parse(actualText);
                const expectedJson = JSON.parse(manifestText);
                flattenJsonDiff(expectedJson, actualJson).forEach(x => lines.push(x));
                if (lines.length === 0) lines.push('JSON values are equal but text formatting/order differs');
            } catch (e) {
                lines.push(`manifest is not valid JSON (${e.message})`);
            }
            diffs.push('manifest: content differs');
            for (const l of lines) diffs.push(`  ${l}`);
        }
    }
    const coverageFile = path.join(outDir, `${name}.hook-coverage.json`);
    if (!fs.existsSync(coverageFile)) {
        diffs.push(`hook-coverage: missing ${coverageFile}`);
    } else {
        let actualCov = fs.readFileSync(coverageFile, 'utf8');
        if (actualCov.charCodeAt(0) === 0xfeff) actualCov = actualCov.slice(1);
        if (normalizeLineEndings(actualCov) !== normalizeLineEndings(coverageText)) {
            diffs.push('hook-coverage: content differs');
            try {
                flattenJsonDiff(JSON.parse(coverageText), JSON.parse(actualCov)).forEach(x => diffs.push(`  ${x}`));
            } catch (e) {
                diffs.push(`  hook-coverage is not valid JSON (${e.message})`);
            }
        }
    }
    return { packFile, manifestFile, coverageFile, diffs };
}

function main(argv = process.argv.slice(2)) {
    let opts;
    try {
        opts = parseArgs(argv);
    } catch (err) {
        console.error(`ERROR usage: ${err.message}`);
        console.error(usage());
        return 2;
    }
    if (opts.help) {
        console.log(usage());
        return 0;
    }

    const tTotal = process.hrtime.bigint();
    try {
        const registry = loadRegistry(opts.root);
        const selected = selectSkins(registry, opts.skins);
        const name = opts.name || (selected.length === registry.rows.length && selected.every((s, i) => s.key === registry.rows[i].key)
            ? 'animals'
            : selected.map(s => s.key).join('-'));

        const inputFiles = hashInputs(opts.root, INPUT_FILES);
        const contracts = parseContracts(opts.root);
        const classicTable = parseClassicTable(opts.root);
        const contractsHash = sha256Hex(stableStringify(contracts));
        const keys = cacheKeys(opts.root, registry, selected, contractsHash, inputFiles);

        const useCache = !opts.check && !opts.noCache;
        const cache = new ConverterCache(opts.cacheDir, { enabled: useCache });
        cache.keys = keys;

        const tBuildStart = process.hrtime.bigint();
        const extracted = extractColdOrIncremental({
            root: opts.root, selected, contracts, classicTable, cache, useCache, classicVariants: opts.classicVariants, onlyClips: opts.onlyClips,
        });
        const model = buildPackModel({
            skins: extracted.skinsMeta,
            contracts,
            shared: extracted.shared,
            skinData: extracted.skinData,
            poolCompression: opts.poolCompression,
        });
        const packFile = `${name}.ccpack`;
        const upstreamCommit = resolveUpstreamCommit(opts.root, inputFiles);
        const manifest = buildManifest({
            packBuffer: model.packBuffer,
            packFile,
            upstreamCommit,
            upstreamFiles: inputFiles,
            model,
        });
        const manifestText = JSON.stringify(manifest, null, 2) + '\n';
        const coverageText = JSON.stringify(buildCoverage(model), null, 2) + '\n';
        const buildMs = msSince(tBuildStart);

        // Self-check with the independent validator before writing anything.
        const validation = validatePackBuffer(model.packBuffer, { manifest });
        if (!validation.ok) {
            for (const e of validation.errors) console.error(`ERROR validate [${e.code}] ${e.message}`);
            for (const w of validation.warnings) console.warn(`WARN validate [${w.code}] ${w.message}`);
            return 1;
        }

        // Size budget gate: both conversion and --check fail (non-zero) with a
        // per-section composition report when raw or DEFLATE size is exceeded.
        const budget = checkPackBudget(model.packBuffer, model.breakdown);
        if (!budget.ok) {
            console.error(`BUDGET FAIL: ${name} exceeds pack size budget`);
            console.error(formatBudgetReport(budget, name));
            return 1;
        }

        if (opts.check) {
            const result = checkOutputs(opts.outDir, name, model.packBuffer, manifestText, coverageText);
            if (result.diffs.length > 0) {
                console.error(`STALE: ${name} is out of date (${result.diffs.length} difference line(s))`);
                for (const line of result.diffs) console.error(line);
                return 1;
            }
            console.log(`OK: ${name} up to date (${model.packBuffer.length} B, sha256 ${sha256Hex(model.packBuffer)}, ${model.stats.frames} frames, ${model.stats.tails} tails, ${model.stats.clips} clips, ${model.stats.hookPrograms} hooks, ${selected.length} skins; cold total ${msSince(tTotal).toFixed(1)} ms)`);
            return 0;
        }

        fs.mkdirSync(opts.outDir, { recursive: true });
        writeFileAtomic(path.join(opts.outDir, packFile), model.packBuffer);
        writeFileAtomic(path.join(opts.outDir, `${name}.manifest.json`), manifestText);
        writeFileAtomic(path.join(opts.outDir, `${name}.hook-coverage.json`), coverageText);

        const stats = extracted.stats;
        const hitSkins = [...extracted.skinCacheState.entries()].filter(([, v]) => v === 'hit').map(([k]) => k);
        const missSkins = [...extracted.skinCacheState.entries()].filter(([, v]) => v === 'miss').map(([k]) => k);
        console.log(
            `converted ${selected.map(s => s.key).join(',')} -> ${path.join(opts.outDir, packFile)} ` +
            `(${model.packBuffer.length} B, sha256 ${sha256Hex(model.packBuffer)}, ` +
            `${model.stats.frames} frames, ${model.stats.tails} tails, ${model.stats.clips} clips, ${model.breakdown.length} sections) ` +
            `cache[enabled=${useCache} hits=${cache.hits} misses=${cache.misses} corrupt=${cache.corrupt} writes=${cache.writes} ` +
            `shared=${extracted.sharedState} hitSkins=${hitSkins.join('|') || '-'} missSkins=${missSkins.join('|') || '-'}] ` +
            `time[vm=${stats.vmLoadMs}ms extract=${stats.extractMs}ms build=${buildMs.toFixed(1)}ms total=${msSince(tTotal).toFixed(1)}ms]`
        );
        return 0;
    } catch (err) {
        if (err && err.code === 'ENOENT') {
            console.error(`ERROR io: ${err.message}`);
            return 2;
        }
        console.error(`ERROR convert: ${err && err.stack ? err.stack : err}`);
        return 1;
    }
}

if (require.main === module) {
    process.exitCode = main(process.argv.slice(2));
}

module.exports = { main, parseArgs, INPUT_FILES, CLIP_DEPENDENCY_FILES };

