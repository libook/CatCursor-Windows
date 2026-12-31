'use strict';

// Generates the small, deterministic fixtures used by the validator tests and
// by other stacks implementing the CatCursor asset-pack reader. Run with:
//   node spec/tools/make-fixtures.cjs

const fs = require('node:fs');
const path = require('node:path');
const cp = require('./lib/catpack.cjs');

const ROOT = path.resolve(__dirname, '..');
const FIX = path.join(ROOT, 'fixtures');

const {
  SECTION, StringTableBuilder, encodePack, sha256Hex, align8,
  HEADER_SIZE, TOC_ENTRY_SIZE,
} = cp;

function rec64() { return Buffer.alloc(64); }
function rec32() { return Buffer.alloc(32); }
function rec24() { return Buffer.alloc(24); }
function rec16() { return Buffer.alloc(16); }

function buildPack({ contractRole = 'idle', contractIndex = 0, omitSections = [], extraSections = [], capabilities = [], skinCapabilityCount = 0, trailerPadding = 0 } = {}) {
  const st = new StringTableBuilder();
  st.add('');
  const S = (v) => st.add(v);
  const sBlack = S('black');
  const sTitle = S('黑猫');
  const sLocal = S('local');
  const sCat = S('cat');
  const sStandard = S('standard');
  const sClipId = S('clip.idle');
  const sIdle = S('idle');
  const sStable = S('stable_envelope');
  const sFollow = S('follow_gait');
  const sTransition = S('blend');
  const sHookName = S('core.noop');
  const sPose = S('pose');
  const sSlot = S('slot.idle');
  const sBogusRole = contractRole === 'idle' ? null : S(contractRole);
  const capOffsets = capabilities.map(c => S(c));

  const contracts = rec32();
  contracts.writeUInt32LE(S('clip.idle'), 0);
  contracts.writeUInt32LE(sBogusRole ?? sIdle, 4);
  contracts.writeUInt32LE(sStable, 8);
  contracts.writeUInt32LE(sFollow, 12);
  contracts.writeUInt32LE(sTransition, 16);
  contracts.writeUInt16LE(1, 20);
  contracts.writeUInt16LE(0, 22);
  contracts.writeUInt32LE(0, 24);
  contracts.writeUInt32LE(0, 28);

  const clips = rec32();
  clips.writeUInt32LE(sClipId, 0);
  clips.writeUInt32LE(contractIndex, 4);
  clips.writeUInt32LE(0, 8);
  clips.writeUInt32LE(1, 12);
  clips.writeDoubleLE(1.0, 16);
  clips.writeUInt8(1, 24);
  clips.writeUInt8(0, 25);
  clips.writeUInt16LE(0, 26);
  clips.writeUInt32LE(0, 28);

  const frames = Buffer.alloc(296);
  frames.writeInt32LE(0, 292);

  const tails = Buffer.alloc(156);

  const skins = rec64();
  skins.writeUInt32LE(sBlack, 0);
  skins.writeUInt32LE(sTitle, 4);
  skins.writeUInt32LE(sLocal, 8);
  skins.writeUInt32LE(sCat, 12);
  skins.writeUInt32LE(sBlack, 16);
  skins.writeUInt32LE(sBlack, 20);
  skins.writeUInt32LE(sStandard, 24);
  skins.writeUInt32LE(sStandard, 28);
  skins.writeDoubleLE(1.0, 32);
  skins.writeUInt32LE(0, 40);
  skins.writeUInt32LE(1, 44);
  skins.writeUInt32LE(0, 48);
  skins.writeUInt32LE(skinCapabilityCount, 52);
  skins.writeUInt32LE(0, 56);
  skins.writeUInt32LE(0, 60);

  const capRefs = Buffer.alloc(skinCapabilityCount * 4);
  for (let i = 0; i < skinCapabilityCount; i++) capRefs.writeUInt32LE(capOffsets[i], i * 4);

  const capsData = Buffer.alloc(capabilities.length * 16);
  capabilities.forEach((id, i) => {
    const b = capsData.subarray(i * 16, i * 16 + 16);
    const m = /\.v([0-9]+)$/.exec(id);
    b.writeUInt32LE(capOffsets[i], 0);
    b.writeUInt16LE(m ? Number(m[1]) : 1, 4);
    b.writeUInt16LE(0, 6);
    b.writeUInt32LE(0, 8);
    b.writeUInt32LE(0, 12);
  });

  // Minimal valid CCIR v1 program: header ("CCIR", version 1, flags 0) + RETURN_VOID.
  const hookCode = Buffer.from('434349520100000009000000000000000000000000000000', 'hex');
  const hookPrograms = rec24();
  hookPrograms.writeUInt32LE(sHookName, 0);
  hookPrograms.writeUInt32LE(sPose, 4);
  hookPrograms.writeUInt32LE(0, 8);
  hookPrograms.writeUInt32LE(hookCode.length, 12);
  hookPrograms.writeUInt32LE(1, 16);
  hookPrograms.writeUInt32LE(0, 20);

  const eventsSlots = rec24();
  eventsSlots.writeUInt32LE(sSlot, 0);
  eventsSlots.writeUInt32LE(sIdle, 4);
  eventsSlots.writeUInt32LE(0, 8);
  eventsSlots.writeUInt32LE(1, 12);
  eventsSlots.writeUInt32LE(0, 16);
  eventsSlots.writeUInt32LE(0, 20);

  const eventCandidates = rec16();
  eventCandidates.writeUInt32LE(sClipId, 0);
  eventCandidates.writeUInt32LE(sIdle, 4);
  eventCandidates.writeUInt32LE(0, 8);
  eventCandidates.writeUInt32LE(0, 12);

  const strings = st.encode();
  const sections = [
    { type: SECTION.STRINGS, data: strings, itemCount: st.count, stride: 0 },
    { type: SECTION.FRAMES, data: frames, itemCount: 1, stride: 296 },
    { type: SECTION.TAILS, data: tails, itemCount: 1, stride: 156 },
    { type: SECTION.SKINS, data: skins, itemCount: 1, stride: 64 },
    { type: SECTION.CLIPS, data: clips, itemCount: 1, stride: 32 },
    { type: SECTION.CONTRACTS, data: contracts, itemCount: 1, stride: 32 },
    { type: SECTION.CAPABILITY_REFS, data: capRefs, itemCount: skinCapabilityCount, stride: 4 },
    { type: SECTION.CAPABILITIES, data: capsData, itemCount: capabilities.length, stride: 16 },
    { type: SECTION.HOOK_PROGRAMS, data: hookPrograms, itemCount: 1, stride: 24 },
    { type: SECTION.HOOK_CODE, data: hookCode, itemCount: hookCode.length, stride: 0 },
    { type: SECTION.EVENT_SLOTS, data: eventsSlots, itemCount: 1, stride: 24 },
    { type: SECTION.EVENT_CANDIDATES, data: eventCandidates, itemCount: 1, stride: 16 },
    ...extraSections,
  ].filter(s => !omitSections.includes(s.type));
  return encodePack({ sections, trailerPadding });
}

function rehash(buf) {
  const out = Buffer.from(buf);
  cp.packDigest(out).copy(out, 32);
  return out;
}

function patchHeader(buf, fn) {
  const out = Buffer.from(buf);
  fn(out);
  return rehash(out);
}

function patchTocEntry(buf, index, fn) {
  const out = Buffer.from(buf);
  const tocOffset = out.readUInt32LE(20);
  fn(out, tocOffset + index * TOC_ENTRY_SIZE);
  return rehash(out);
}

function makeManifest(packBuf, overrides = {}) {
  const header = cp.decodeHeader(packBuf);
  const base = {
    schemaVersion: 1,
    formatVersion: { major: header.major, minor: header.minor },
    converter: { name: 'cc-animal-converter', version: '1.0.0' },
    hookCompiler: { version: '1.0.0' },
    upstream: {
      commit: 'fixture-local',
      files: [{ path: 'fixtures/minimal.source.js', sha256: sha256Hex(Buffer.from('synthetic fixture source\n')) }],
    },
    pack: {
      file: 'minimal.ccpack',
      sha256: sha256Hex(packBuf),
      sizeBytes: packBuf.length,
      sectionCount: header.sectionCount,
    },
    skins: [{
      key: 'black',
      contentHash: sha256Hex(Buffer.from('skin:black')),
      capabilities: [],
      clips: [{ id: 'clip.idle', contentHash: sha256Hex(Buffer.from('clip:black:clip.idle')), contract: 'clip.idle' }],
    }],
  };
  return { ...base, ...overrides };
}

function write(rel, buf) {
  const p = path.join(FIX, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, buf);
  console.log(`wrote ${path.relative(ROOT, p)} (${buf.length} bytes)`);
}

function main() {
  const valid = buildPack({ capabilities: ['cc.raster.coat-calico.v1'] });
  write('valid/minimal.ccpack', valid);
  write('valid/minimal.manifest.json', Buffer.from(JSON.stringify(makeManifest(valid), null, 2) + '\n'));

  const unknownSection = buildPack({
    extraSections: [{ type: 0x7777, version: 9, flags: 0, data: Buffer.from('future-section-data'), itemCount: 0, stride: 0 }],
  });
  write('valid/unknown-section.ccpack', unknownSection);

  const unknownCap = buildPack({
    capabilities: ['cc.future.unknown-effect.v1'],
    skinCapabilityCount: 1,
  });
  write('valid/unknown-capability.ccpack', unknownCap);

  write('invalid/truncated.ccpack', valid.subarray(0, 40));
  write('invalid/toc-out-of-bounds.ccpack', patchHeader(valid, (b) => {
    b.writeUInt32LE(b.length + 8, 20);
  }));
  const padded = buildPack({ trailerPadding: 16 });
  write('invalid/misaligned.ccpack', patchTocEntry(padded, 0, (b, off) => {
    b.writeUInt32LE(b.readUInt32LE(off + 8) + 4, off + 8);
  }));
  write('invalid/bad-reference.ccpack', buildPack({ contractIndex: 99 }));
  write('invalid/invalid-contract.ccpack', buildPack({ contractRole: 'bogus_role' }));
  write('invalid/missing-required-section.ccpack', buildPack({ omitSections: [SECTION.EVENT_SLOTS] }));
  write('invalid/higher-major.ccpack', encodePack({
    major: 2,
    minor: 0,
    sections: [
      { type: SECTION.STRINGS, data: Buffer.from([0, 0]), itemCount: 1, stride: 0 },
    ],
  }));
  const corrupt = Buffer.from(valid);
  corrupt[corrupt.length - 1] ^= 0xff;
  write('invalid/corrupt-hash.ccpack', corrupt);

  const badManifest = makeManifest(valid);
  badManifest.pack.sha256 = '0'.repeat(64);
  write('invalid/minimal.manifest.json', Buffer.from(JSON.stringify(badManifest, null, 2) + '\n'));
}

if (require.main === module) main();

module.exports = { buildPack, makeManifest };
