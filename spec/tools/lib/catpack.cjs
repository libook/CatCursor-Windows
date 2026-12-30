'use strict';

// Canonical CatCursor animal asset pack (.ccpack) v1.0 reader/writer helpers.
// This module is intentionally dependency-free so the validator, fixture
// generator and reference converter can all share one byte-level contract.

const crypto = require('node:crypto');
const zlib = require('node:zlib');

const MAGIC = Buffer.from('CCPACK\0\0', 'ascii');
const HEADER_SIZE = 64;
const TOC_ENTRY_SIZE = 32;
const SUPPORTED_MAJOR = 1;
const SUPPORTED_MINOR = 0;
const MAX_STEP_LIMIT = 100000;

// Optional per-section storage flags (TOC item flags, u16).  All flags default
// to 0 (canonical dense bytes).  The pool transform flags are only valid for
// fixed-stride numeric pool sections (FRAMES/TAILS) and only when paired with
// DEFLATE: stored payload is a raw RFC1951 stream over a lossless field-major
// 32-bit lane layout with per-lane modulo-2^32 delta and optional byte planes.
const SECTION_FLAGS = Object.freeze({
  DEFLATE: 0x0001,
  PLANAR: 0x0002,
  DELTA32: 0x0004,
  BYTEPLANE: 0x0008,
});
const POOL_TRANSFORM_FLAGS = SECTION_FLAGS.DEFLATE | SECTION_FLAGS.PLANAR
  | SECTION_FLAGS.DELTA32 | SECTION_FLAGS.BYTEPLANE;
const MAX_SECTION_UNCOMPRESSED_BYTES = 64 * 1024 * 1024;

const SECTION = Object.freeze({
  STRINGS: 0x0001,
  FRAMES: 0x0010,
  TAILS: 0x0011,
  SKINS: 0x0020,
  CLIPS: 0x0021,
  CONTRACTS: 0x0022,
  CAPABILITY_REFS: 0x0023,
  CAPABILITIES: 0x0024,
  HOOK_PROGRAMS: 0x0030,
  HOOK_CODE: 0x0031,
  EVENT_SLOTS: 0x0050,
  EVENT_CANDIDATES: 0x0051,
  SPECS: 0x0040,
});

const SECTION_DEFS = Object.freeze({
  [SECTION.STRINGS]: { name: 'STRINGS', stride: null, required: true, itemCount: 'strings' },
  [SECTION.FRAMES]: { name: 'FRAMES', stride: 296, required: true },
  [SECTION.TAILS]: { name: 'TAILS', stride: 156, required: true },
  [SECTION.SKINS]: { name: 'SKINS', stride: 64, required: true },
  [SECTION.CLIPS]: { name: 'CLIPS', stride: 32, required: true },
  [SECTION.CONTRACTS]: { name: 'CONTRACTS', stride: 32, required: true },
  [SECTION.CAPABILITY_REFS]: { name: 'CAPABILITY_REFS', stride: 4, required: true },
  [SECTION.CAPABILITIES]: { name: 'CAPABILITIES', stride: 16, required: true },
  [SECTION.HOOK_PROGRAMS]: { name: 'HOOK_PROGRAMS', stride: 24, required: true },
  [SECTION.HOOK_CODE]: { name: 'HOOK_CODE', stride: null, required: true, itemCount: 'bytes' },
  [SECTION.SPECS]: { name: 'SPECS', stride: null, required: false, itemCount: 'bytes' },
  [SECTION.EVENT_SLOTS]: { name: 'EVENT_SLOTS', stride: 24, required: true },
  [SECTION.EVENT_CANDIDATES]: { name: 'EVENT_CANDIDATES', stride: 16, required: true },
});

const SECTION_TYPE_NAMES = Object.freeze(
  Object.fromEntries(Object.entries(SECTION_DEFS).map(([id, d]) => [Number(id), d.name])),
);

const CONTRACT_ROLES = Object.freeze([
  'idle', 'locomotion', 'push', 'rest', 'sleep', 'wake', 'recovery', 'gesture', 'action', 'prop',
]);
const CONTRACT_PLACEMENTS = Object.freeze([
  'stable_envelope', 'exact_silhouette', 'interactive', 'ground', 'board', 'anchor', 'screen',
]);
const CONTRACT_GAITS = Object.freeze([
  'none', 'follow_gait', 'walk', 'run', 'push', 'rest',
]);
const CONTRACT_TRANSITIONS = Object.freeze([
  'cut', 'blend', 'hold', 'return',
]);
const HOOK_KINDS = Object.freeze([
  'pose', 'ears', 'skull', 'lumps', 'tailShape', 'tailRadius',
  'paint', 'tailPaint', 'face', 'faceUnder',
]);
const KNOWN_CAPABILITIES = Object.freeze([
  'cc.raster.coat-calico.v1',
  'cc.raster.coat-mask.v1',
  'cc.raster.fur-shade.v1',
  'cc.raster.leg-shade.v1',
  'cc.raster.ear-lining.v1',
  'cc.raster.tail-material.v1',
  'cc.vector.canine-paint.v1',
]);
const CAPABILITY_ID_RE = /^[a-z][a-z0-9]*(\.[a-z0-9-]+)+\.v([0-9]+)$/;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest();
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function align8(n) {
  return (n + 7) & ~7;
}

function packDigest(buf) {
  if (buf.length < HEADER_SIZE) throw new Error('buffer is shorter than header');
  const h = crypto.createHash('sha256');
  h.update(buf.subarray(0, 32));
  h.update(buf.subarray(HEADER_SIZE));
  return h.digest();
}

function encodePack({
  major = SUPPORTED_MAJOR,
  minor = SUPPORTED_MINOR,
  flags = 0,
  sections = [],
  trailerPadding = 0,
} = {}) {
  const sorted = [...sections].sort((a, b) => a.type - b.type);
  const count = sorted.length;
  const tocOffset = HEADER_SIZE;
  const tocBytes = count * TOC_ENTRY_SIZE;
  let cursor = align8(tocOffset + tocBytes);

  const entries = [];
  const chunks = [];
  for (const sec of sorted) {
    if (!sec || typeof sec.type !== 'number' || !Buffer.isBuffer(sec.data)) {
      throw new Error('section requires numeric type and Buffer data');
    }
    if (sec.type < 0 || sec.type > 0xffffffff) throw new Error('section type out of range');
    const offset = cursor;
    const data = sec.data;
    const padded = align8(data.length);
    entries.push({
      type: sec.type,
      version: sec.version === undefined ? 1 : sec.version,
      flags: sec.flags === undefined ? 0 : sec.flags,
      offset,
      length: data.length,
      itemCount: sec.itemCount === undefined ? 0 : sec.itemCount,
      stride: sec.stride === undefined ? 0 : sec.stride,
      crc32: sec.crc32 === undefined ? crc32(data) : sec.crc32,
      reserved: sec.reserved === undefined ? 0 : sec.reserved,
    });
    chunks.push(data, Buffer.alloc(padded - data.length));
    cursor += padded;
  }
  cursor += trailerPadding;
  const total = cursor;

  const out = Buffer.alloc(total);
  MAGIC.copy(out, 0);
  out.writeUInt16LE(major, 8);
  out.writeUInt16LE(minor, 10);
  out.writeUInt32LE(flags >>> 0, 12);
  out.writeUInt32LE(count, 16);
  out.writeUInt32LE(tocOffset, 20);
  out.writeBigUInt64LE(BigInt(total), 24);

  let tp = tocOffset;
  for (const e of entries) {
    out.writeUInt32LE(e.type >>> 0, tp);
    out.writeUInt16LE(e.version & 0xffff, tp + 4);
    out.writeUInt16LE(e.flags & 0xffff, tp + 6);
    out.writeUInt32LE(e.offset >>> 0, tp + 8);
    out.writeUInt32LE(e.length >>> 0, tp + 12);
    out.writeUInt32LE(e.itemCount >>> 0, tp + 16);
    out.writeUInt32LE(e.stride >>> 0, tp + 20);
    out.writeUInt32LE(e.crc32 >>> 0, tp + 24);
    out.writeUInt32LE(e.reserved >>> 0, tp + 28);
    tp += TOC_ENTRY_SIZE;
  }

  let cp = align8(tocOffset + tocBytes);
  for (const ch of chunks) {
    ch.copy(out, cp);
    cp += ch.length;
  }
  packDigest(out).copy(out, 32);
  return out;
}

function decodeHeader(buf) {
  if (buf.length < HEADER_SIZE) return null;
  return {
    magic: buf.subarray(0, 8).toString('ascii'),
    major: buf.readUInt16LE(8),
    minor: buf.readUInt16LE(10),
    flags: buf.readUInt32LE(12),
    sectionCount: buf.readUInt32LE(16),
    tocOffset: buf.readUInt32LE(20),
    fileSize: Number(buf.readBigUInt64LE(24)),
    digest: Buffer.from(buf.subarray(32, 64)),
  };
}

function decodeTocEntry(buf, offset) {
  return {
    type: buf.readUInt32LE(offset),
    version: buf.readUInt16LE(offset + 4),
    flags: buf.readUInt16LE(offset + 6),
    offset: buf.readUInt32LE(offset + 8),
    length: buf.readUInt32LE(offset + 12),
    itemCount: buf.readUInt32LE(offset + 16),
    stride: buf.readUInt32LE(offset + 20),
    crc32: buf.readUInt32LE(offset + 24),
    reserved: buf.readUInt32LE(offset + 28),
  };
}

function sectionName(type) {
  return SECTION_TYPE_NAMES[type] || `UNKNOWN_0x${type.toString(16).padStart(8, '0')}`;
}

class StringTableBuilder {
  constructor() {
    this.entries = [];
    this.offsets = new Map();
    this.byteLength = 0;
  }
  add(value) {
    if (typeof value !== 'string') throw new Error('string table value must be string');
    if (this.offsets.has(value)) return this.offsets.get(value);
    const bytes = Buffer.from(value, 'utf8');
    if (bytes.length > 0xffff) throw new Error('string too long for u16 length');
    const offset = this.byteLength;
    this.entries.push({ value, offset, bytes });
    this.offsets.set(value, offset);
    this.byteLength += 2 + bytes.length;
    return offset;
  }
  encode() {
    const out = Buffer.alloc(this.byteLength);
    let p = 0;
    for (const e of this.entries) {
      out.writeUInt16LE(e.bytes.length, p);
      e.bytes.copy(out, p + 2);
      p += 2 + e.bytes.length;
    }
    return out;
  }
  get count() { return this.entries.length; }
  get(values) { return this.offsets.get(values); }
}

function buildStringTable(values) {
  const b = new StringTableBuilder();
  for (const v of values) b.add(v);
  return b;
}

function parseStringTable(data) {
  const entries = [];
  const map = new Map();
  let p = 0;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  while (p < data.length) {
    if (p + 2 > data.length) return { ok: false, error: `truncated u16 length at ${p}` };
    const len = data.readUInt16LE(p);
    if (p + 2 + len > data.length) return { ok: false, error: `string bytes out of bounds at ${p}` };
    let value;
    try {
      value = decoder.decode(data.subarray(p + 2, p + 2 + len));
    } catch {
      return { ok: false, error: `invalid UTF-8 at ${p}` };
    }
    entries.push({ offset: p, value });
    map.set(p, value);
    p += 2 + len;
  }
  return { ok: true, entries, map };
}

// Lossless pool transform used before DEFLATE: records are transposed to
// 32-bit field lanes, each lane is delta-coded (mod 2^32) from the previous
// record, then the 4 bytes of each delta word are split into byte planes.
// Layout is [field][byte-plane][record] (all little-endian byte order).
function encodePoolTransform(raw, stride) {
  if (stride % 4 !== 0 || raw.length % stride !== 0) {
    throw new Error(`pool transform requires 4-byte fields; stride ${stride}, bytes ${raw.length}`);
  }
  const count = raw.length / stride;
  const fields = stride / 4;
  const out = Buffer.alloc(raw.length);
  const words = new Uint32Array(count);
  let pos = 0;
  for (let c = 0; c < fields; c++) {
    let prev = 0;
    for (let i = 0; i < count; i++) {
      const v = raw.readUInt32LE(i * stride + c * 4);
      words[i] = (v - prev) >>> 0;
      prev = v;
    }
    for (let b = 0; b < 4; b++) {
      for (let i = 0; i < count; i++) out[pos++] = (words[i] >>> (b * 8)) & 0xff;
    }
  }
  return out;
}

function decodePoolTransform(transformed, stride) {
  if (stride % 4 !== 0 || transformed.length % stride !== 0) {
    throw new Error(`pool transform requires 4-byte fields; stride ${stride}, bytes ${transformed.length}`);
  }
  const count = transformed.length / stride;
  const fields = stride / 4;
  const out = Buffer.alloc(transformed.length);
  const words = new Uint32Array(count);
  let pos = 0;
  for (let c = 0; c < fields; c++) {
    words.fill(0);
    for (let b = 0; b < 4; b++) {
      for (let i = 0; i < count; i++) {
        words[i] = (words[i] | (transformed[pos++] << (b * 8))) >>> 0;
      }
    }
    let prev = 0;
    for (let i = 0; i < count; i++) {
      prev = (prev + words[i]) >>> 0;
      out.writeUInt32LE(prev, i * stride + c * 4);
    }
  }
  return out;
}

function decodeSectionData(stored, entry) {
  const flags = entry.flags >>> 0;
  if (flags === 0) return { data: stored, flags };
  if ((flags & ~0x000f) !== 0) throw new Error(`unsupported section flags 0x${flags.toString(16)}`);
  if ((flags & SECTION_FLAGS.DEFLATE) === 0) {
    throw new Error(`section flags 0x${flags.toString(16)} require DEFLATE bit`);
  }
  const transform = flags & (SECTION_FLAGS.PLANAR | SECTION_FLAGS.DELTA32 | SECTION_FLAGS.BYTEPLANE);
  if (transform !== 0) {
    if (entry.type !== SECTION.FRAMES && entry.type !== SECTION.TAILS) {
      throw new Error(`pool transform flags 0x${flags.toString(16)} are only valid for FRAMES/TAILS`);
    }
    if ((flags & SECTION_FLAGS.PLANAR) === 0) {
      throw new Error(`pool transform flags 0x${flags.toString(16)} require PLANAR bit`);
    }
    if (flags !== POOL_TRANSFORM_FLAGS) {
      throw new Error(`unsupported pool transform flag combination 0x${flags.toString(16)}`);
    }
  }
  const stride = entry.stride >>> 0;
  const rawLength = (entry.itemCount >>> 0) * stride;
  if (rawLength > MAX_SECTION_UNCOMPRESSED_BYTES) {
    throw new Error(`uncompressed section size ${rawLength} exceeds ${MAX_SECTION_UNCOMPRESSED_BYTES}`);
  }
  let inflated;
  try {
    inflated = zlib.inflateRawSync(stored, { maxOutputLength: rawLength + 1 });
  } catch (err) {
    throw new Error(`DEFLATE inflate failed: ${err.message}`);
  }
  if (inflated.length !== rawLength) {
    throw new Error(`inflated size ${inflated.length} != item_count ${entry.itemCount} * stride ${stride} (${rawLength})`);
  }
  if (flags === POOL_TRANSFORM_FLAGS) {
    return { data: decodePoolTransform(inflated, stride), flags };
  }
  return { data: inflated, flags };
}

function encodeCompressedPoolSection({ type, raw, itemCount, stride, level = 9 }) {
  const transformed = encodePoolTransform(raw, stride);
  const data = zlib.deflateRawSync(transformed, { level });
  return {
    type,
    data,
    flags: POOL_TRANSFORM_FLAGS,
    itemCount,
    stride,
    uncompressedLength: raw.length,
  };
}

module.exports = {
  MAGIC,
  HEADER_SIZE,
  TOC_ENTRY_SIZE,
  SUPPORTED_MAJOR,
  SUPPORTED_MINOR,
  MAX_STEP_LIMIT,
  SECTION_FLAGS,
  POOL_TRANSFORM_FLAGS,
  MAX_SECTION_UNCOMPRESSED_BYTES,
  SECTION,
  SECTION_DEFS,
  SECTION_TYPE_NAMES,
  CONTRACT_ROLES,
  CONTRACT_PLACEMENTS,
  CONTRACT_GAITS,
  CONTRACT_TRANSITIONS,
  HOOK_KINDS,
  KNOWN_CAPABILITIES,
  CAPABILITY_ID_RE,
  crc32,
  sha256,
  sha256Hex,
  align8,
  packDigest,
  encodePack,
  decodeHeader,
  decodeTocEntry,
  sectionName,
  StringTableBuilder,
  buildStringTable,
  parseStringTable,
  encodePoolTransform,
  decodePoolTransform,
  decodeSectionData,
  encodeCompressedPoolSection,
};
