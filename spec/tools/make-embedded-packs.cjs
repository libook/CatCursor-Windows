#!/usr/bin/env node
'use strict';
// #33: prepare the distribution-layer deflate wrapper for the consolidated
// 15-skin CatPack RCDATA resource.  The .ccpack itself may use container
// section compression (flags 0x000F); the host first inflates this outer
// wrapper with miniz_tinfl, then Pack::loadMemory decodes pool sections.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'spec', 'generated', 'embedded');
const PACKS = ['animals'];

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
