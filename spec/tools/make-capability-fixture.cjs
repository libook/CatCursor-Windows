#!/usr/bin/env node
'use strict';
// Builds the committed capability representative fixture pack:
// five skins covering the six optional v1 raster capabilities, scoped to the
// classic idle clip with animal/style-specific frames for panda and retriever.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'spec', 'fixtures', 'capability', 'capability.ccpack');
fs.mkdirSync(path.dirname(OUT), { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-capfixture-'));
try {
    const args = [
        path.join(__dirname, 'convert-assets.cjs'),
        '--skins', 'calico,panda,retriever,silver,longhair',
        '--classic-variants', 'panda,retriever',
        '--only-clips', 'idle',
        '--out', tmp,
        '--name', 'capability',
    ];
    const r = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8' });
    if (r.status !== 0) {
        process.stderr.write(r.stdout || '');
        process.stderr.write(r.stderr || '');
        process.exit(r.status || 1);
    }
    fs.copyFileSync(path.join(tmp, 'capability.ccpack'), OUT);
    process.stdout.write(`capability fixture -> ${OUT} (${fs.statSync(OUT).size} B)\n`);
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}
