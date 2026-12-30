#!/usr/bin/env node
'use strict';
// #31: prepare distribution-layer deflate streams for embedded CatPack
// resources. The v1 pack format itself stays uncompressed on disk; the host
// inflates the RCDATA payload in memory via miniz_tinfl before loading it.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'spec', 'generated', 'embedded');
const PACKS = ['batch1', 'batch2', 'batch3'];

function main() {
    fs.mkdirSync(OUT, { recursive: true });
    for (const name of PACKS) {
        const src = path.join(ROOT, 'spec', 'generated', `${name}.ccpack`);
        const dst = path.join(OUT, `${name}.ccpack.deflate`);
        const raw = fs.readFileSync(src);
        const deflated = zlib.deflateRawSync(raw, { level: 9 });
        const header = Buffer.alloc(4);
        header.writeUInt32LE(raw.length, 0);
        fs.writeFileSync(dst, Buffer.concat([header, deflated]));
        console.log(`${name}: ${raw.length} -> ${header.length + deflated.length} B (${dst})`);
    }
}
main();
