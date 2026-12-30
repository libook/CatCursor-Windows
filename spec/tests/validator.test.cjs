'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const VALIDATOR = path.join(ROOT, 'tools', 'validate-pack.cjs');
const FIX = path.join(ROOT, 'fixtures');

function run(args) {
  return spawnSync(process.execPath, [VALIDATOR, ...args], { encoding: 'utf8' });
}

test('valid minimal pack passes', () => {
  const r = run([path.join(FIX, 'valid', 'minimal.ccpack')]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^OK:/m);
});

test('valid manifest cross-check passes', () => {
  const r = run([
    path.join(FIX, 'valid', 'minimal.ccpack'),
    '--manifest', path.join(FIX, 'valid', 'minimal.manifest.json'),
  ]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^OK:/m);
});

test('unknown section is skipped with warning and still passes', () => {
  const r = run([path.join(FIX, 'valid', 'unknown-section.ccpack')]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /WARN unknown_section/);
});

test('unknown capability is accepted with warning', () => {
  const r = run([path.join(FIX, 'valid', 'unknown-capability.ccpack')]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /WARN unknown_capability/);
});

const negatives = [
  ['truncated.ccpack', 'truncated_header'],
  ['toc-out-of-bounds.ccpack', 'toc_out_of_bounds'],
  ['misaligned.ccpack', 'misaligned_section'],
  ['bad-reference.ccpack', 'bad_reference'],
  ['invalid-contract.ccpack', 'invalid_contract'],
  ['missing-required-section.ccpack', 'missing_section'],
  ['higher-major.ccpack', 'unsupported_major'],
  ['corrupt-hash.ccpack', 'hash_mismatch'],
];

for (const [name, code] of negatives) {
  test(`negative fixture ${name} fails with ${code}`, () => {
    const r = run([path.join(FIX, 'invalid', name)]);
    assert.equal(r.status, 1, `stdout=${r.stdout}\nstderr=${r.stderr}`);
    assert.match(r.stderr, new RegExp(`ERROR ${code}`));
  });
}

test('manifest mismatch fails with manifest_mismatch', () => {
  const r = run([
    path.join(FIX, 'valid', 'minimal.ccpack'),
    '--manifest', path.join(FIX, 'invalid', 'minimal.manifest.json'),
  ]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /ERROR manifest_mismatch/);
});

test('usage errors return exit code 2', () => {
  const r = run([]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /ERROR usage/);
});

test('fixture generator is byte deterministic', () => {
  const { buildPack } = require('../tools/make-fixtures.cjs');
  assert.deepEqual(buildPack({ capabilities: ['cc.raster.coat-calico.v1'] }), buildPack({ capabilities: ['cc.raster.coat-calico.v1'] }));
  assert.deepEqual(buildPack({ contractIndex: 99 }), buildPack({ contractIndex: 99 }));
});

test('schemas are valid JSON with expected top-level structure', () => {
  const pack = JSON.parse(fs.readFileSync(path.join(ROOT, 'schemas', 'pack.schema.json'), 'utf8'));
  assert.equal(pack.properties.header['x-byte-size'], 64);
  assert.equal(pack.properties.toc['x-entry-size'], 32);
  assert.equal(pack.properties.sections.properties['0x0010']['x-stride'], 296);
  assert.equal(pack.properties.sections.properties['0x0011']['x-stride'], 156);
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'schemas', 'manifest.schema.json'), 'utf8'));
  for (const k of ['schemaVersion', 'formatVersion', 'converter', 'hookCompiler', 'upstream', 'pack', 'skins']) {
    assert.ok(manifest.required.includes(k), `manifest schema requires ${k}`);
  }
});
