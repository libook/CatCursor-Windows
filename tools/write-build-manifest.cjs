#!/usr/bin/env node
'use strict';
// Record the exact engine/asset pair used by a build/package.
// The runtime truth remains the binary .ccpack + its JSON manifest; this file
// is build provenance (pack hash, embedded wrapper hash, exe/zip hashes/sizes).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const PACK = path.join(ROOT, 'spec', 'generated', 'animals.ccpack');
const MANIFEST = path.join(ROOT, 'spec', 'generated', 'animals.manifest.json');
const EMBEDDED = path.join(ROOT, 'spec', 'generated', 'embedded', 'animals.ccpack.deflate');
const arg = (name, fallback) => {
    const i = process.argv.indexOf(name);
    return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const OUT = path.resolve(ROOT, arg('--out', 'dist/native/build-manifest.json'));
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');

const pack = fs.readFileSync(PACK);
const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
const embedded = fs.readFileSync(EMBEDDED);
const record = {
    schema: 1,
    generatedAt: new Date().toISOString(),
    engine: { name: 'catcursor-cpp', apiMajor: 1 },
    asset: {
        path: 'spec/generated/animals.ccpack',
        rawBytes: pack.length,
        sha256: sha256(pack),
        manifestSha256: sha256(fs.readFileSync(MANIFEST)),
        manifestPackSha256: manifest.pack.sha256,
        deflateBytes: manifest.pack.deflateBytes,
        embeddedPath: 'spec/generated/embedded/animals.ccpack.deflate',
        embeddedBytes: embedded.length,
        embeddedSha256: sha256(embedded),
    },
    artifacts: {},
};
const exeArg = arg('--exe', 'dist/native/CatCursor.exe');
const zipArg = arg('--zip', 'dist/CatCursor-Windows-x64.zip');
for (const [key, rel] of [['exe', exeArg], ['zip', zipArg]]) {
    const p = path.resolve(ROOT, rel);
    if (!fs.existsSync(p)) continue;
    const b = fs.readFileSync(p);
    record.artifacts[key] = {
        path: path.relative(ROOT, p).replace(/\\/g, '/'), bytes: b.length, sha256: sha256(b),
        deflateBytes: key === 'exe' ? require('node:zlib').deflateRawSync(b, { level: 9 }).length : undefined,
    };
}
if (record.asset.sha256 !== record.asset.manifestPackSha256) {
    console.error('PACK HASH MISMATCH: animals.ccpack differs from animals.manifest.json');
    process.exit(1);
}
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(record, null, 2) + '\n');
console.log(`build manifest: pack ${record.asset.sha256.slice(0, 12)} (${record.asset.rawBytes} B raw / ${record.asset.embeddedBytes} B wrapper)`);
