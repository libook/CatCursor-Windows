'use strict';

const fs = require('node:fs');
const path = require('node:path');
const cp = require('./lib/catpack.cjs');

const {
  HEADER_SIZE, TOC_ENTRY_SIZE, SUPPORTED_MAJOR, MAX_STEP_LIMIT,
  SECTION, SECTION_DEFS, SECTION_TYPE_NAMES, SECTION_FLAGS, POOL_TRANSFORM_FLAGS,
  CONTRACT_ROLES, CONTRACT_PLACEMENTS, CONTRACT_GAITS, CONTRACT_TRANSITIONS,
  HOOK_KINDS, KNOWN_CAPABILITIES, CAPABILITY_ID_RE,
  crc32, sha256Hex, packDigest, decodeHeader, decodeTocEntry, sectionName, parseStringTable,
} = cp;

const ROLE_SET = new Set(CONTRACT_ROLES);
const PLACEMENT_SET = new Set(CONTRACT_PLACEMENTS);
const GAIT_SET = new Set(CONTRACT_GAITS);
const TRANSITION_SET = new Set(CONTRACT_TRANSITIONS);
const HOOK_KIND_SET = new Set(HOOK_KINDS);
const KNOWN_CAP_SET = new Set(KNOWN_CAPABILITIES);

function validatePackBuffer(buf, { manifest = null } = {}) {
  const errors = [];
  const warnings = [];
  const stats = {};
  const fail = (code, message, extra = {}) => {
    errors.push({ code, message, ...extra });
  };
  const warn = (code, message, extra = {}) => {
    warnings.push({ code, message, ...extra });
  };
  const done = (header = null) => {
    if (manifest !== null && manifest !== undefined) {
      validateManifest(manifest, buf, header, {
        errors, warnings, stats,
      }, parsedSkins, parsedHooks);
    }
    return { ok: errors.length === 0, errors, warnings, stats, header, fileSha256: sha256Hex(buf) };
  };

  let parsedSkins = [];
  let parsedHooks = new Map();

  if (!Buffer.isBuffer(buf)) {
    fail('invalid_input', 'input is not a Buffer');
    return done();
  }
  if (buf.length < HEADER_SIZE) {
    fail('truncated_header', `file is ${buf.length} bytes, need at least ${HEADER_SIZE}`);
    return done();
  }
  const header = decodeHeader(buf);
  if (header.magic !== 'CCPACK\0\0') {
    fail('bad_magic', `expected "CCPACK\\\\0\\\\0", got ${JSON.stringify(header.magic)}`, { offset: 0 });
    return done(header);
  }
  if (header.major === 0) {
    fail('invalid_version', `format major ${header.major}.${header.minor} is invalid`, { offset: 8 });
  } else if (header.major !== SUPPORTED_MAJOR) {
    fail('unsupported_major', `format ${header.major}.${header.minor} is not supported (supported major: ${SUPPORTED_MAJOR})`, { offset: 8 });
    return done(header);
  }
  if (header.flags !== 0) {
    fail('unsupported_flags', `header flags 0x${header.flags.toString(16)} are not supported by v1.0`, { offset: 12 });
  }
  if (header.fileSize !== buf.length) {
    fail('file_size_mismatch', `header file_size ${header.fileSize} != actual ${buf.length}`, { offset: 24 });
  }
  const expectedDigest = packDigest(buf);
  if (!expectedDigest.equals(header.digest)) {
    fail('hash_mismatch', `header content digest ${header.digest.toString('hex')} != computed ${expectedDigest.toString('hex')}`, { offset: 32 });
  }
  if (header.tocOffset < HEADER_SIZE) {
    fail('toc_out_of_bounds', `toc_offset ${header.tocOffset} overlaps header`, { offset: 20 });
    return done(header);
  }
  if (header.tocOffset % 8 !== 0) {
    fail('misaligned_toc', `toc_offset ${header.tocOffset} is not 8-byte aligned`, { offset: 20 });
  }
  if (header.sectionCount > 4096) {
    fail('invalid_section_count', `section_count ${header.sectionCount} is unreasonable`, { offset: 16 });
    return done(header);
  }
  const tocEnd = header.tocOffset + header.sectionCount * TOC_ENTRY_SIZE;
  if (tocEnd > buf.length) {
    fail('toc_out_of_bounds', `section table [${header.tocOffset}, ${tocEnd}) exceeds file size ${buf.length}`, { offset: 20 });
    return done(header);
  }
  const dataStart = cp.align8(tocEnd);
  const tocEntries = [];
  for (let i = 0; i < header.sectionCount; i++) {
    const off = header.tocOffset + i * TOC_ENTRY_SIZE;
    const entry = decodeTocEntry(buf, off);
    tocEntries.push({ ...entry, tocOffset: off });
  }

  const seenKnownTypes = new Map();
  for (const e of tocEntries) {
    const name = sectionName(e.type);
    if (e.reserved !== 0) {
      fail('invalid_toc_reserved', `${name}: reserved field must be 0`, { section: name, offset: e.tocOffset + 28 });
    }
    if (e.offset % 8 !== 0) {
      fail('misaligned_section', `${name}: section offset ${e.offset} is not 8-byte aligned`, { section: name, offset: e.offset });
    }
    if (e.offset < dataStart) {
      fail('section_overlaps_toc', `${name}: offset ${e.offset} overlaps header/section table`, { section: name, offset: e.offset });
    }
    if (e.offset > buf.length || e.length > buf.length - e.offset) {
      fail('section_out_of_bounds', `${name}: range [${e.offset}, ${e.offset + e.length}) exceeds file size ${buf.length}`, { section: name, offset: e.offset });
      continue;
    }
    const def = SECTION_DEFS[e.type];
    if (!def) {
      warn('unknown_section', `skipping unknown section type 0x${e.type.toString(16).padStart(8, '0')} version ${e.version}, ${e.length} bytes`, { section: name, offset: e.offset });
      continue;
    }
    if (seenKnownTypes.has(e.type)) {
      fail('duplicate_section', `duplicate ${name} section (first at ${seenKnownTypes.get(e.type).offset})`, { section: name, offset: e.offset });
      continue;
    }
    seenKnownTypes.set(e.type, e);
    if (e.version !== 1) {
      fail('unsupported_section_version', `${name}: section version ${e.version} is not supported`, { section: name, offset: e.tocOffset + 4 });
    }
    const storedFlags = e.flags & 0xffff;
    const compressed = storedFlags !== 0;
    const validCompressedFlags = storedFlags === SECTION_FLAGS.DEFLATE || storedFlags === POOL_TRANSFORM_FLAGS;
    if (compressed) {
      if (!validCompressedFlags) {
        fail('unsupported_section_flags', `${name}: section flags 0x${storedFlags.toString(16)} are not supported`, { section: name, offset: e.tocOffset + 6 });
        continue;
      }
      if (e.type !== SECTION.FRAMES && e.type !== SECTION.TAILS) {
        fail('unsupported_section_flags', `${name}: compressed storage (flags 0x${storedFlags.toString(16)}) is only supported for FRAMES/TAILS in v1.0`, { section: name, offset: e.tocOffset + 6 });
        continue;
      }
      if (def.stride === null) {
        fail('unsupported_section_flags', `${name}: compressed storage is not supported for variable-length sections`, { section: name, offset: e.tocOffset + 6 });
        continue;
      }
    }
    const data = buf.subarray(e.offset, e.offset + e.length);
    const actualCrc = crc32(data);
    if (actualCrc !== e.crc32) {
      fail('section_crc_mismatch', `${name}: crc32 0x${e.crc32.toString(16)} != computed 0x${actualCrc.toString(16)}`, { section: name, offset: e.offset });
    }
    if (def.stride !== null) {
      if (e.stride !== def.stride) {
        fail('invalid_section_stride', `${name}: stride ${e.stride} != expected ${def.stride}`, { section: name, offset: e.tocOffset + 20 });
      }
      if (!compressed && e.length !== e.itemCount * def.stride) {
        fail('section_size_mismatch', `${name}: byte_length ${e.length} != item_count ${e.itemCount} * stride ${def.stride}`, { section: name, offset: e.offset });
      }
      if (compressed) {
        const rawLength = e.itemCount * def.stride;
        if (rawLength > cp.MAX_SECTION_UNCOMPRESSED_BYTES) {
          fail('section_size_mismatch', `${name}: uncompressed size ${rawLength} exceeds cap`, { section: name, offset: e.offset });
        }
      }
    } else if (e.stride !== 0) {
      fail('invalid_section_stride', `${name}: variable section stride must be 0, got ${e.stride}`, { section: name, offset: e.tocOffset + 20 });
    }
  }

  const intervals = [];
  for (const e of tocEntries) {
    if (e.length > 0) intervals.push(e);
  }
  intervals.sort((a, b) => a.offset - b.offset);
  for (let i = 1; i < intervals.length; i++) {
    const a = intervals[i - 1];
    const b = intervals[i];
    if (b.offset < a.offset + a.length) {
      fail('section_overlap', `${sectionName(a.type)} and ${sectionName(b.type)} overlap at ${b.offset}`, { section: sectionName(b.type), offset: b.offset });
    }
  }

  for (const [id, def] of Object.entries(SECTION_DEFS)) {
    if (def.required && !seenKnownTypes.has(Number(id))) {
      fail('missing_section', `required section ${def.name} (0x${Number(id).toString(16).padStart(4, '0')}) is missing`, { section: def.name });
    }
  }

  const sec = (id) => {
    const e = seenKnownTypes.get(id);
    if (!e) return null;
    if (e.offset > buf.length || e.length > buf.length - e.offset) return null;
    const stored = buf.subarray(e.offset, e.offset + e.length);
    let data = stored;
    if (e.flags !== 0) {
      try {
        data = cp.decodeSectionData(stored, e).data;
      } catch (err) {
        fail('section_decompress_error', `${sectionName(id)}: ${err.message}`, { section: sectionName(id), offset: e.offset });
        return null;
      }
    }
    return { ...e, data, storedLength: e.length, rawLength: data.length };
  };
  const fixedCount = (id, name, stride) => {
    const s = sec(id);
    if (!s) return null;
    if (s.stride !== stride || s.data.length !== s.itemCount * stride) return null;
    return s;
  };

  // ---------------------------------------------------------------- strings
  const stringsSec = sec(SECTION.STRINGS);
  let stringMap = new Map();
  let stringValues = [];
  if (stringsSec) {
    const parsed = parseStringTable(stringsSec.data);
    if (!parsed.ok) {
      fail('invalid_string_table', `STRINGS: ${parsed.error}`, { section: 'STRINGS', offset: stringsSec.offset });
    } else {
      stringMap = parsed.map;
      stringValues = parsed.entries;
      if (stringsSec.itemCount !== parsed.entries.length) {
        fail('section_size_mismatch', `STRINGS: item_count ${stringsSec.itemCount} != parsed ${parsed.entries.length}`, { section: 'STRINGS', offset: stringsSec.offset });
      }
      if (parsed.entries.length === 0 || parsed.entries[0].offset !== 0 || parsed.entries[0].value !== '') {
        fail('invalid_string_table', 'STRINGS: first entry must be the empty string at offset 0', { section: 'STRINGS', offset: stringsSec.offset });
      }
      if (stringsSec.data.length === 0) {
        fail('invalid_string_table', 'STRINGS: table must not be empty', { section: 'STRINGS', offset: stringsSec.offset });
      }
    }
    stats.strings = stringValues.length;
  }
  const readStr = (offset, where, { nonEmpty = false } = {}) => {
    if (!stringMap.has(offset)) {
      fail('bad_string_ref', `${where}: string offset ${offset} is not a string-table entry start`, { section: where });
      return null;
    }
    const value = stringMap.get(offset);
    if (nonEmpty && value.length === 0) {
      fail('empty_string', `${where}: string must not be empty`, { section: where });
    }
    return value;
  };

  // ---------------------------------------------------------------- frames/tails
  const framesSec = fixedCount(SECTION.FRAMES, 'FRAMES', 296);
  const tailsSec = fixedCount(SECTION.TAILS, 'TAILS', 156);
  const frameCount = framesSec ? framesSec.itemCount : 0;
  const tailCount = tailsSec ? tailsSec.itemCount : 0;
  stats.frames = frameCount;
  stats.tails = tailCount;
  if (framesSec) {
    for (let i = 0; i < frameCount; i++) {
      const base = i * 296;
      for (let j = 0; j < 73; j++) {
        const v = framesSec.data.readFloatLE(base + j * 4);
        if (!Number.isFinite(v)) {
          fail('non_finite_number', `FRAMES: frame ${i} field ${j} is not finite`, { section: 'FRAMES', offset: framesSec.offset + base + j * 4 });
          break;
        }
      }
      const tailIndex = framesSec.data.readInt32LE(base + 292);
      if (tailIndex < -1 || tailIndex >= tailCount) {
        fail('bad_reference', `FRAMES: frame ${i} tail index ${tailIndex} out of range [-1, ${tailCount - 1}]`, { section: 'FRAMES', offset: framesSec.offset + base + 292 });
      }
    }
  }
  if (tailsSec) {
    for (let i = 0; i < tailCount; i++) {
      const base = i * 156;
      for (let j = 0; j < 39; j++) {
        if (!Number.isFinite(tailsSec.data.readFloatLE(base + j * 4))) {
          fail('non_finite_number', `TAILS: tail ${i} field ${j} is not finite`, { section: 'TAILS', offset: tailsSec.offset + base + j * 4 });
          break;
        }
      }
    }
  }

  // ---------------------------------------------------------------- contracts
  const contractsSec = fixedCount(SECTION.CONTRACTS, 'CONTRACTS', 32);
  const contracts = [];
  if (contractsSec) {
    for (let i = 0; i < contractsSec.itemCount; i++) {
      const b = contractsSec.data.subarray(i * 32, i * 32 + 32);
      const c = {
        id: readStr(b.readUInt32LE(0), `CONTRACTS[${i}].id`, { nonEmpty: true }),
        role: readStr(b.readUInt32LE(4), `CONTRACTS[${i}].role`, { nonEmpty: true }),
        placement: readStr(b.readUInt32LE(8), `CONTRACTS[${i}].placement`, { nonEmpty: true }),
        gaitFamily: readStr(b.readUInt32LE(12), `CONTRACTS[${i}].gait_family`, { nonEmpty: true }),
        transition: readStr(b.readUInt32LE(16), `CONTRACTS[${i}].transition`, { nonEmpty: true }),
        version: b.readUInt16LE(20),
        flags: b.readUInt32LE(24),
        reserved2: b.readUInt32LE(28),
      };
      contracts.push(c);
      if (c.version === 0) fail('invalid_contract', `CONTRACTS[${i}]: version must be >= 1`, { section: 'CONTRACTS', offset: contractsSec.offset + i * 32 + 20 });
      if (c.flags !== 0 || c.reserved2 !== 0) fail('invalid_contract', `CONTRACTS[${i}]: flags/reserved must be 0`, { section: 'CONTRACTS', offset: contractsSec.offset + i * 32 + 24 });
      if (c.role && !ROLE_SET.has(c.role)) fail('invalid_contract', `CONTRACTS[${i}]: unknown role "${c.role}"`, { section: 'CONTRACTS', offset: contractsSec.offset + i * 32 + 4 });
      if (c.placement && !PLACEMENT_SET.has(c.placement)) fail('invalid_contract', `CONTRACTS[${i}]: unknown placement "${c.placement}"`, { section: 'CONTRACTS', offset: contractsSec.offset + i * 32 + 8 });
      if (c.gaitFamily && !GAIT_SET.has(c.gaitFamily)) fail('invalid_contract', `CONTRACTS[${i}]: unknown gait_family "${c.gaitFamily}"`, { section: 'CONTRACTS', offset: contractsSec.offset + i * 32 + 12 });
      if (c.transition && !TRANSITION_SET.has(c.transition)) fail('invalid_contract', `CONTRACTS[${i}]: unknown transition "${c.transition}"`, { section: 'CONTRACTS', offset: contractsSec.offset + i * 32 + 16 });
    }
    const ids = new Set();
    for (const c of contracts) {
      if (c.id) {
        if (ids.has(c.id)) fail('duplicate_contract', `CONTRACTS: duplicate contract id "${c.id}"`, { section: 'CONTRACTS' });
        ids.add(c.id);
      }
    }
    stats.contracts = contracts.length;
  }

  // ---------------------------------------------------------------- capabilities
  const capsSec = fixedCount(SECTION.CAPABILITIES, 'CAPABILITIES', 16);
  const capabilities = [];
  const capIds = new Set();
  if (capsSec) {
    for (let i = 0; i < capsSec.itemCount; i++) {
      const b = capsSec.data.subarray(i * 16, i * 16 + 16);
      const id = readStr(b.readUInt32LE(0), `CAPABILITIES[${i}].id`, { nonEmpty: true });
      const version = b.readUInt16LE(4);
      const flags = b.readUInt16LE(6);
      const r1 = b.readUInt32LE(8);
      const r2 = b.readUInt32LE(12);
      capabilities.push({ id, version });
      if (version === 0) fail('invalid_capability', `CAPABILITIES[${i}]: version must be >= 1`, { section: 'CAPABILITIES', offset: capsSec.offset + i * 16 + 4 });
      if (flags !== 0 || r1 !== 0 || r2 !== 0) fail('invalid_capability', `CAPABILITIES[${i}]: flags/reserved must be 0`, { section: 'CAPABILITIES', offset: capsSec.offset + i * 16 + 6 });
      if (id) {
        const m = CAPABILITY_ID_RE.exec(id);
        if (!m) {
          fail('invalid_capability', `CAPABILITIES[${i}]: id "${id}" must match <namespace>.<name>.v<N>`, { section: 'CAPABILITIES', offset: capsSec.offset + i * 16 });
        } else if (Number(m[2]) !== version) {
          fail('invalid_capability', `CAPABILITIES[${i}]: suffix .v${m[2]} != version ${version}`, { section: 'CAPABILITIES', offset: capsSec.offset + i * 16 + 4 });
        }
        if (capIds.has(id)) fail('duplicate_capability', `CAPABILITIES: duplicate id "${id}"`, { section: 'CAPABILITIES' });
        capIds.add(id);
        if (!KNOWN_CAP_SET.has(id)) {
          warn('unknown_capability', `CAPABILITIES: "${id}" is not in the v1 known-capability registry; conforming engines must skip it with a warning when called`, { section: 'CAPABILITIES' });
        }
      }
    }
    stats.capabilities = capabilities.length;
  }

  const capRefsSec = fixedCount(SECTION.CAPABILITY_REFS, 'CAPABILITY_REFS', 4);
  const capabilityRefs = [];
  if (capRefsSec) {
    for (let i = 0; i < capRefsSec.itemCount; i++) {
      const off = capRefsSec.data.readUInt32LE(i * 4);
      const id = readStr(off, `CAPABILITY_REFS[${i}]`);
      if (id !== null && !capIds.has(id)) {
        fail('bad_capability_ref', `CAPABILITY_REFS[${i}]: "${id}" is not declared in CAPABILITIES`, { section: 'CAPABILITY_REFS', offset: capRefsSec.offset + i * 4 });
      }
      capabilityRefs.push(id);
    }
    stats.capabilityRefs = capabilityRefs.length;
  }

  // ---------------------------------------------------------------- clips
  const clipsSec = fixedCount(SECTION.CLIPS, 'CLIPS', 32);
  const clips = [];
  if (clipsSec) {
    for (let i = 0; i < clipsSec.itemCount; i++) {
      const b = clipsSec.data.subarray(i * 32, i * 32 + 32);
      const c = {
        id: readStr(b.readUInt32LE(0), `CLIPS[${i}].id`, { nonEmpty: true }),
        contractIndex: b.readUInt32LE(4),
        frameStart: b.readUInt32LE(8),
        frameCount: b.readUInt32LE(12),
        duration: b.readDoubleLE(16),
        loop: b.readUInt8(24),
        flags: b.readUInt8(25),
        reserved16: b.readUInt16LE(26),
        reserved32: b.readUInt32LE(28),
      };
      clips.push(c);
      if (contractsSec && c.contractIndex >= contracts.length) {
        fail('bad_reference', `CLIPS[${i}]: contract_index ${c.contractIndex} out of range [0, ${contracts.length - 1}]`, { section: 'CLIPS', offset: clipsSec.offset + i * 32 + 4 });
      }
      if (framesSec && (c.frameStart > frameCount || c.frameCount > frameCount - c.frameStart)) {
        fail('bad_reference', `CLIPS[${i}]: frame range [${c.frameStart}, ${c.frameStart + c.frameCount}) out of range [0, ${frameCount})`, { section: 'CLIPS', offset: clipsSec.offset + i * 32 + 8 });
      }
      if (c.frameCount === 0) {
        fail('invalid_clip', `CLIPS[${i}]: frame_count must be >= 1`, { section: 'CLIPS', offset: clipsSec.offset + i * 32 + 12 });
      }
      if (!Number.isFinite(c.duration) || c.duration < 0) {
        fail('invalid_clip', `CLIPS[${i}]: duration must be finite and >= 0`, { section: 'CLIPS', offset: clipsSec.offset + i * 32 + 16 });
      }
      if (c.loop > 1) fail('invalid_clip', `CLIPS[${i}]: loop must be 0 or 1`, { section: 'CLIPS', offset: clipsSec.offset + i * 32 + 24 });
      if (c.flags !== 0 || c.reserved16 !== 0 || c.reserved32 !== 0) fail('invalid_clip', `CLIPS[${i}]: flags/reserved must be 0`, { section: 'CLIPS', offset: clipsSec.offset + i * 32 + 25 });
    }
    const ids = new Set();
    for (const c of clips) {
      if (c.id) {
        if (ids.has(c.id)) fail('duplicate_clip', `CLIPS: duplicate clip id "${c.id}"`, { section: 'CLIPS' });
        ids.add(c.id);
      }
    }
    stats.clips = clips.length;
  }
  const clipIdSet = new Set(clips.map(c => c.id).filter(Boolean));

  // ---------------------------------------------------------------- skins
  const skinsSec = fixedCount(SECTION.SKINS, 'SKINS', 64);
  const skins = [];
  if (skinsSec) {
    for (let i = 0; i < skinsSec.itemCount; i++) {
      const b = skinsSec.data.subarray(i * 64, i * 64 + 64);
      const s = {
        key: readStr(b.readUInt32LE(0), `SKINS[${i}].key`, { nonEmpty: true }),
        title: readStr(b.readUInt32LE(4), `SKINS[${i}].title`, { nonEmpty: true }),
        rig: readStr(b.readUInt32LE(8), `SKINS[${i}].rig`, { nonEmpty: true }),
        animal: readStr(b.readUInt32LE(12), `SKINS[${i}].animal`, { nonEmpty: true }),
        coat: readStr(b.readUInt32LE(16), `SKINS[${i}].coat`, { nonEmpty: true }),
        owner: readStr(b.readUInt32LE(20), `SKINS[${i}].owner`, { nonEmpty: true }),
        family: readStr(b.readUInt32LE(24), `SKINS[${i}].family`, { nonEmpty: true }),
        hookFamily: readStr(b.readUInt32LE(28), `SKINS[${i}].hook_family`, { nonEmpty: true }),
        animalScale: b.readDoubleLE(32),
        clipStart: b.readUInt32LE(40),
        clipCount: b.readUInt32LE(44),
        capabilityStart: b.readUInt32LE(48),
        capabilityCount: b.readUInt32LE(52),
        flags: b.readUInt32LE(56),
        reserved: b.readUInt32LE(60),
      };
      skins.push(s);
      if (!Number.isFinite(s.animalScale) || s.animalScale <= 0) {
        fail('invalid_skin', `SKINS[${i}]: animal_scale must be finite and > 0`, { section: 'SKINS', offset: skinsSec.offset + i * 64 + 32 });
      }
      if (clipsSec && (s.clipStart > clips.length || s.clipCount > clips.length - s.clipStart)) {
        fail('bad_reference', `SKINS[${i}]: clip range [${s.clipStart}, ${s.clipStart + s.clipCount}) out of range [0, ${clips.length})`, { section: 'SKINS', offset: skinsSec.offset + i * 64 + 40 });
      }
      if (s.clipCount === 0) {
        fail('invalid_skin', `SKINS[${i}]: clip_count must be >= 1`, { section: 'SKINS', offset: skinsSec.offset + i * 64 + 44 });
      }
      if (capRefsSec && (s.capabilityStart > capabilityRefs.length || s.capabilityCount > capabilityRefs.length - s.capabilityStart)) {
        fail('bad_reference', `SKINS[${i}]: capability range [${s.capabilityStart}, ${s.capabilityStart + s.capabilityCount}) out of range [0, ${capabilityRefs.length})`, { section: 'SKINS', offset: skinsSec.offset + i * 64 + 48 });
      }
      if (s.flags !== 0 || s.reserved !== 0) {
        fail('invalid_skin', `SKINS[${i}]: flags/reserved must be 0`, { section: 'SKINS', offset: skinsSec.offset + i * 64 + 56 });
      }
      s.capabilityIds = s.capabilityCount > 0 && capRefsSec && s.capabilityStart + s.capabilityCount <= capabilityRefs.length
        ? capabilityRefs.slice(s.capabilityStart, s.capabilityStart + s.capabilityCount)
        : [];
      s.clipIds = s.clipCount > 0 && clipsSec && s.clipStart + s.clipCount <= clips.length
        ? clips.slice(s.clipStart, s.clipStart + s.clipCount).map(c => c.id)
        : [];
    }
    const keys = new Set();
    for (const s of skins) {
      if (s.key) {
        if (keys.has(s.key)) fail('duplicate_skin', `SKINS: duplicate skin key "${s.key}"`, { section: 'SKINS' });
        keys.add(s.key);
      }
    }
    stats.skins = skins.length;
  }
  parsedSkins = skins;

  // ---------------------------------------------------------------- hook programs
  const hookCodeSec = sec(SECTION.HOOK_CODE);
  const hookCodeLen = hookCodeSec ? hookCodeSec.data.length : 0;
  if (hookCodeSec && hookCodeSec.itemCount !== hookCodeSec.data.length) {
    fail('section_size_mismatch', `HOOK_CODE: item_count ${hookCodeSec.itemCount} != byte length ${hookCodeSec.data.length}`, { section: 'HOOK_CODE', offset: hookCodeSec.offset });
  }
  const hooksSec = fixedCount(SECTION.HOOK_PROGRAMS, 'HOOK_PROGRAMS', 24);
  if (hooksSec) {
    const names = new Set();
    for (let i = 0; i < hooksSec.itemCount; i++) {
      const b = hooksSec.data.subarray(i * 24, i * 24 + 24);
      const name = readStr(b.readUInt32LE(0), `HOOK_PROGRAMS[${i}].name`, { nonEmpty: true });
      const kind = readStr(b.readUInt32LE(4), `HOOK_PROGRAMS[${i}].kind`, { nonEmpty: true });
      const codeOffset = b.readUInt32LE(8);
      const codeSize = b.readUInt32LE(12);
      const stepLimit = b.readUInt32LE(16);
      const reserved = b.readUInt32LE(20);
      if (name) {
        if (names.has(name)) fail('duplicate_hook', `HOOK_PROGRAMS: duplicate name "${name}"`, { section: 'HOOK_PROGRAMS' });
        names.add(name);
      }
      if (kind && !HOOK_KIND_SET.has(kind)) fail('invalid_hook', `HOOK_PROGRAMS[${i}]: unknown kind "${kind}"`, { section: 'HOOK_PROGRAMS', offset: hooksSec.offset + i * 24 + 4 });
      if (hookCodeSec && (codeOffset > hookCodeLen || codeSize > hookCodeLen - codeOffset)) {
        fail('bad_reference', `HOOK_PROGRAMS[${i}]: code range [${codeOffset}, ${codeOffset + codeSize}) out of range [0, ${hookCodeLen})`, { section: 'HOOK_PROGRAMS', offset: hooksSec.offset + i * 24 + 8 });
      } else if (hookCodeSec && name) {
        const code = hookCodeSec.data.subarray(codeOffset, codeOffset + codeSize);
        if (codeSize < 8 + 16 || code.toString('ascii', 0, 4) !== 'CCIR') {
          fail('invalid_hook', `HOOK_PROGRAMS[${i}] "${name}": missing CCIR program header`, { section: 'HOOK_PROGRAMS', offset: hooksSec.offset + i * 24 });
        } else if (code.readUInt16LE(4) !== 1) {
          fail('invalid_hook', `HOOK_PROGRAMS[${i}] "${name}": unsupported CCIR program version ${code.readUInt16LE(4)}`, { section: 'HOOK_PROGRAMS', offset: hooksSec.offset + i * 24 });
        } else if ((codeSize - 8) % 16 !== 0) {
          fail('invalid_hook', `HOOK_PROGRAMS[${i}] "${name}": code size ${codeSize} is not 8 + 16*N`, { section: 'HOOK_PROGRAMS', offset: hooksSec.offset + i * 24 + 12 });
        } else {
          parsedHooks.set(name, {
            kind,
            codeHash: sha256Hex(code),
            stepLimit,
            codeSize,
          });
        }
      }
      if (stepLimit === 0 || stepLimit > MAX_STEP_LIMIT) {
        fail('invalid_hook', `HOOK_PROGRAMS[${i}]: step_limit ${stepLimit} must be in [1, ${MAX_STEP_LIMIT}]`, { section: 'HOOK_PROGRAMS', offset: hooksSec.offset + i * 24 + 16 });
      }
      if (reserved !== 0) fail('invalid_hook', `HOOK_PROGRAMS[${i}]: reserved must be 0`, { section: 'HOOK_PROGRAMS', offset: hooksSec.offset + i * 24 + 20 });
    }
    stats.hookPrograms = hooksSec.itemCount;
  }

  // ---------------------------------------------------------------- event slots / candidates
  const eventsSec = fixedCount(SECTION.EVENT_CANDIDATES, 'EVENT_CANDIDATES', 16);
  const candidates = [];
  if (eventsSec) {
    for (let i = 0; i < eventsSec.itemCount; i++) {
      const b = eventsSec.data.subarray(i * 16, i * 16 + 16);
      const c = {
        clipId: readStr(b.readUInt32LE(0), `EVENT_CANDIDATES[${i}].clip_id`, { nonEmpty: true }),
        role: readStr(b.readUInt32LE(4), `EVENT_CANDIDATES[${i}].role`, { nonEmpty: true }),
        priority: b.readUInt32LE(8),
        flags: b.readUInt32LE(12),
      };
      candidates.push(c);
      if (c.clipId && !clipIdSet.has(c.clipId)) {
        fail('bad_reference', `EVENT_CANDIDATES[${i}]: clip "${c.clipId}" does not exist in CLIPS`, { section: 'EVENT_CANDIDATES', offset: eventsSec.offset + i * 16 });
      }
      if (c.role && !ROLE_SET.has(c.role)) fail('invalid_event', `EVENT_CANDIDATES[${i}]: unknown role "${c.role}"`, { section: 'EVENT_CANDIDATES', offset: eventsSec.offset + i * 16 + 4 });
      if (c.flags !== 0) fail('invalid_event', `EVENT_CANDIDATES[${i}]: flags must be 0`, { section: 'EVENT_CANDIDATES', offset: eventsSec.offset + i * 16 + 12 });
    }
    stats.eventCandidates = candidates.length;
  }
  const slotsSec = fixedCount(SECTION.EVENT_SLOTS, 'EVENT_SLOTS', 24);
  if (slotsSec) {
    const slotIds = new Set();
    for (let i = 0; i < slotsSec.itemCount; i++) {
      const b = slotsSec.data.subarray(i * 24, i * 24 + 24);
      const slot = readStr(b.readUInt32LE(0), `EVENT_SLOTS[${i}].slot`, { nonEmpty: true });
      const role = readStr(b.readUInt32LE(4), `EVENT_SLOTS[${i}].role`, { nonEmpty: true });
      const start = b.readUInt32LE(8);
      const count = b.readUInt32LE(12);
      const flags = b.readUInt32LE(16);
      const reserved = b.readUInt32LE(20);
      if (slot) {
        if (slotIds.has(slot)) fail('duplicate_event_slot', `EVENT_SLOTS: duplicate slot "${slot}"`, { section: 'EVENT_SLOTS' });
        slotIds.add(slot);
      }
      if (role && !ROLE_SET.has(role)) fail('invalid_event', `EVENT_SLOTS[${i}]: unknown role "${role}"`, { section: 'EVENT_SLOTS', offset: slotsSec.offset + i * 24 + 4 });
      if (eventsSec && (start > candidates.length || count > candidates.length - start)) {
        fail('bad_reference', `EVENT_SLOTS[${i}]: candidate range [${start}, ${start + count}) out of range [0, ${candidates.length})`, { section: 'EVENT_SLOTS', offset: slotsSec.offset + i * 24 + 8 });
      }
      if (flags !== 0 || reserved !== 0) {
        fail('invalid_event', `EVENT_SLOTS[${i}]: flags/reserved must be 0`, { section: 'EVENT_SLOTS', offset: slotsSec.offset + i * 24 + 16 });
      }
    }
    stats.eventSlots = slotsSec.itemCount;
  }

  // ---------------------------------------------------------------- optional specs (0x0040)
  const specsSec = sec(SECTION.SPECS);
  if (specsSec) {
    if (specsSec.itemCount !== specsSec.data.length) {
      fail('section_size_mismatch', `SPECS: item_count ${specsSec.itemCount} != byte length ${specsSec.data.length}`, { section: 'SPECS', offset: specsSec.offset });
    }
    let specsText;
    try {
      specsText = new TextDecoder('utf-8', { fatal: true }).decode(specsSec.data);
    } catch {
      fail('invalid_specs', 'SPECS: section is not valid UTF-8', { section: 'SPECS', offset: specsSec.offset });
    }
    if (specsText !== undefined) {
      let parsedSpecs;
      try {
        parsedSpecs = JSON.parse(specsText);
      } catch (err) {
        fail('invalid_specs', `SPECS: invalid JSON (${err.message})`, { section: 'SPECS', offset: specsSec.offset });
      }
      if (parsedSpecs !== undefined && (parsedSpecs === null || typeof parsedSpecs !== 'object' || Array.isArray(parsedSpecs))) {
        fail('invalid_specs', 'SPECS: JSON root must be an object', { section: 'SPECS', offset: specsSec.offset });
      }
    }
    stats.specsBytes = specsSec.data.length;
  }

  return done(header);
}

function validateManifest(manifest, packBuf, header, ctx, parsedSkins, parsedHooks = new Map()) {
  const { errors, stats } = ctx;
  const fail = (code, message) => errors.push({ code, message });
  if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)) {
    fail('invalid_manifest', 'manifest must be a JSON object');
    return;
  }
  const allowedTop = new Set([
    'schemaVersion', 'formatVersion', 'converter', 'hookCompiler', 'upstream', 'pack', 'pool', 'skins',
  ]);
  const requiredTop = [
    'schemaVersion', 'formatVersion', 'converter', 'hookCompiler', 'upstream', 'pack', 'skins',
  ];
  for (const k of Object.keys(manifest)) {
    if (!allowedTop.has(k)) fail('invalid_manifest', `manifest: unknown top-level field "${k}"`);
  }
  for (const k of requiredTop) {
    if (!(k in manifest)) fail('invalid_manifest', `manifest: missing required field "${k}"`);
  }
  if (manifest.schemaVersion !== 1) fail('invalid_manifest', 'manifest: schemaVersion must be 1');
  if (!manifest.formatVersion || typeof manifest.formatVersion !== 'object') {
    fail('invalid_manifest', 'manifest: formatVersion must be an object');
  } else {
    if (manifest.formatVersion.major !== header?.major || manifest.formatVersion.minor !== header?.minor) {
      fail('manifest_mismatch', `manifest: formatVersion ${manifest.formatVersion.major}.${manifest.formatVersion.minor} != pack ${header?.major}.${header?.minor}`);
    }
  }
  if (!manifest.converter || typeof manifest.converter.name !== 'string' || !manifest.converter.name ||
      typeof manifest.converter.version !== 'string' || !manifest.converter.version) {
    fail('invalid_manifest', 'manifest: converter requires non-empty name and version');
  }
  if (!manifest.hookCompiler || typeof manifest.hookCompiler.version !== 'string' || !manifest.hookCompiler.version) {
    fail('invalid_manifest', 'manifest: hookCompiler.version must be a non-empty string');
  }
  if (!manifest.upstream || typeof manifest.upstream !== 'object') {
    fail('invalid_manifest', 'manifest: upstream must be an object');
  } else {
    if (typeof manifest.upstream.commit !== 'string') fail('invalid_manifest', 'manifest: upstream.commit must be a string');
    if (!Array.isArray(manifest.upstream.files) || manifest.upstream.files.length === 0) {
      fail('invalid_manifest', 'manifest: upstream.files must be a non-empty array');
    } else {
      for (const [i, f] of manifest.upstream.files.entries()) {
        if (!f || typeof f.path !== 'string' || !f.path || typeof f.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(f.sha256)) {
          fail('invalid_manifest', `manifest: upstream.files[${i}] requires path and 64-hex sha256`);
        }
      }
    }
  }
  const pack = manifest.pack;
  if (!pack || typeof pack !== 'object') {
    fail('invalid_manifest', 'manifest: pack must be an object');
  } else {
    if (pack.sha256 !== sha256Hex(packBuf)) fail('manifest_mismatch', `manifest: pack.sha256 does not match asset file (${sha256Hex(packBuf)})`);
    if (pack.sizeBytes !== packBuf.length) fail('manifest_mismatch', `manifest: pack.sizeBytes ${pack.sizeBytes} != ${packBuf.length}`);
    if (pack.sectionCount !== header?.sectionCount) fail('manifest_mismatch', `manifest: pack.sectionCount ${pack.sectionCount} != ${header?.sectionCount}`);
    if (typeof pack.file !== 'string' || !pack.file) fail('invalid_manifest', 'manifest: pack.file must be a non-empty string');
  }
  if ('pool' in manifest) {
    const p = manifest.pool;
    if (!p || typeof p !== 'object' || Array.isArray(p)) {
      fail('invalid_manifest', 'manifest: pool must be an object');
    } else {
      for (const [field, statKey] of [
        ['frames', 'frames'], ['clips', 'clips'], ['uniqueTailCurves', 'tails'],
        ['hookPrograms', 'hookPrograms'], ['capabilities', 'capabilities'],
      ]) {
        if (!Number.isInteger(p[field]) || p[field] < 0) {
          fail('invalid_manifest', `manifest: pool.${field} must be a non-negative integer`);
        } else if (ctx.stats[statKey] !== undefined && p[field] !== ctx.stats[statKey]) {
          fail('manifest_mismatch', `manifest: pool.${field} ${p[field]} != pack ${ctx.stats[statKey]}`);
        }
      }
      if (!Number.isInteger(p.tailRefs) || p.tailRefs < (p.uniqueTailCurves || 0)) {
        fail('invalid_manifest', 'manifest: pool.tailRefs must be an integer >= pool.uniqueTailCurves');
      }
    }
  }
  if (!Array.isArray(manifest.skins) || manifest.skins.length === 0) {
    fail('invalid_manifest', 'manifest: skins must be a non-empty array');
  } else {
    const byKey = new Map(parsedSkins.map(s => [s.key, s]));
    const seen = new Set();
    for (const [i, s] of manifest.skins.entries()) {
      if (!s || typeof s.key !== 'string' || !s.key) {
        fail('invalid_manifest', `manifest: skins[${i}].key must be a non-empty string`);
        continue;
      }
      if (seen.has(s.key)) fail('invalid_manifest', `manifest: duplicate skin key "${s.key}"`);
      seen.add(s.key);
      const packSkin = byKey.get(s.key);
      if (!packSkin) {
        fail('manifest_mismatch', `manifest: skin "${s.key}" not found in pack`);
        continue;
      }
      for (const optKey of ['coat', 'hookFamily', 'family']) {
        if (optKey in s && (typeof s[optKey] !== 'string' || !s[optKey])) {
          fail('invalid_manifest', `manifest: skins[${i}].${optKey} must be a non-empty string`);
        }
      }
      if ('hooks' in s) {
        if (!Array.isArray(s.hooks)) {
          fail('invalid_manifest', `manifest: skins[${i}].hooks must be an array`);
        } else {
          const hookNames = new Set();
          for (const [j, h] of s.hooks.entries()) {
            if (!h || typeof h.name !== 'string' || !h.name || typeof h.kind !== 'string' || !h.kind) {
              fail('invalid_manifest', `manifest: skins[${i}].hooks[${j}] requires name and kind`);
              continue;
            }
            if (hookNames.has(h.name)) fail('invalid_manifest', `manifest: skins[${i}].hooks duplicate "${h.name}"`);
            hookNames.add(h.name);
            const pk = parsedHooks.get(h.name);
            if (!pk) {
              fail('manifest_mismatch', `manifest: skin "${s.key}" hook "${h.name}" not found in HOOK_PROGRAMS`);
              continue;
            }
            if (h.kind !== pk.kind) fail('manifest_mismatch', `manifest: skin "${s.key}" hook "${h.name}" kind ${h.kind} != pack ${pk.kind}`);
            if (typeof h.programHash !== 'string' || !/^[0-9a-f]{64}$/.test(h.programHash)) {
              fail('invalid_manifest', `manifest: skin "${s.key}" hook "${h.name}" programHash must be 64-hex`);
            } else if (h.programHash !== pk.codeHash) {
              fail('manifest_mismatch', `manifest: skin "${s.key}" hook "${h.name}" programHash does not match pack code (${pk.codeHash})`);
            }
            if (typeof h.sourceHash !== 'string' || !/^[0-9a-f]{64}$/.test(h.sourceHash)) {
              fail('invalid_manifest', `manifest: skin "${s.key}" hook "${h.name}" sourceHash must be 64-hex`);
            }
            if ('upstreamHash' in h && h.upstreamHash !== null && (typeof h.upstreamHash !== 'string' || !/^[0-9a-f]{64}$/.test(h.upstreamHash))) {
              fail('invalid_manifest', `manifest: skin "${s.key}" hook "${h.name}" upstreamHash must be 64-hex or null`);
            }
            if (typeof h.mode !== 'string' || !h.mode) {
              fail('invalid_manifest', `manifest: skin "${s.key}" hook "${h.name}" mode must be non-empty`);
            }
            if (Array.isArray(h.capabilities)) {
              for (const cap of h.capabilities) {
                if (!Array.isArray(s.capabilities) || !s.capabilities.includes(cap)) {
                  fail('manifest_mismatch', `manifest: skin "${s.key}" hook "${h.name}" references undeclared capability "${cap}"`);
                }
              }
            } else {
              fail('invalid_manifest', `manifest: skin "${s.key}" hook "${h.name}" capabilities must be an array`);
            }
          }
        }
      }
      if (typeof s.contentHash !== 'string' || !/^[0-9a-f]{64}$/.test(s.contentHash)) {
        fail('invalid_manifest', `manifest: skins[${i}].contentHash must be 64-hex sha256`);
      }
      if (!Array.isArray(s.capabilities) || s.capabilities.some(c => typeof c !== 'string')) {
        fail('invalid_manifest', `manifest: skins[${i}].capabilities must be a string array`);
      } else if (JSON.stringify([...s.capabilities].sort()) !== JSON.stringify([...packSkin.capabilityIds].sort())) {
        fail('manifest_mismatch', `manifest: skin "${s.key}" capabilities differ from pack (${s.capabilities.join(', ')} vs ${packSkin.capabilityIds.join(', ')})`);
      }
      if (!Array.isArray(s.clips) || s.clips.length === 0) {
        fail('invalid_manifest', `manifest: skins[${i}].clips must be a non-empty array`);
      } else {
        const clipIds = new Set(packSkin.clipIds);
        for (const [j, c] of s.clips.entries()) {
          if (!c || typeof c.id !== 'string' || !c.id) {
            fail('invalid_manifest', `manifest: skins[${i}].clips[${j}].id must be non-empty`);
            continue;
          }
          if (!clipIds.has(c.id)) fail('manifest_mismatch', `manifest: skin "${s.key}" clip "${c.id}" not found in pack`);
          if (typeof c.contentHash !== 'string' || !/^[0-9a-f]{64}$/.test(c.contentHash)) {
            fail('invalid_manifest', `manifest: skins[${i}].clips[${j}].contentHash must be 64-hex sha256`);
          }
          if (typeof c.contract !== 'string' || !c.contract) {
            fail('invalid_manifest', `manifest: skins[${i}].clips[${j}].contract must be non-empty`);
          }
        }
      }
    }
    for (const ps of parsedSkins) {
      if (!seen.has(ps.key)) fail('manifest_mismatch', `manifest: pack skin "${ps.key}" missing from manifest`);
    }
  }
  stats.manifestChecked = true;
}

function formatDiagnostic(d, level) {
  const prefix = level === 'warn' ? 'WARN' : 'ERROR';
  const section = d.section ? ` [${d.section}]` : '';
  return `${prefix} ${d.code}${section}: ${d.message}`;
}

function parseArgs(argv) {
  const args = [...argv];
  let packPath = null;
  let manifestPath = null;
  let json = false;
  while (args.length) {
    const a = args.shift();
    if (a === '--manifest') {
      manifestPath = args.shift();
      if (!manifestPath) throw new Error('--manifest requires a path');
    } else if (a === '--json') {
      json = true;
    } else if (a === '--help' || a === '-h') {
      return { help: true };
    } else if (a.startsWith('-')) {
      throw new Error(`unknown option: ${a}`);
    } else if (packPath === null) {
      packPath = a;
    } else {
      throw new Error(`unexpected argument: ${a}`);
    }
  }
  if (!packPath) throw new Error('usage: validate-pack.cjs <pack-file> [--manifest <manifest.json>] [--json]');
  return { packPath, manifestPath, json };
}

function main(argv) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    console.error(`ERROR usage: ${e.message}`);
    return 2;
  }
  if (opts.help) {
    console.log('usage: validate-pack.cjs <pack-file> [--manifest <manifest.json>] [--json]');
    console.log('Exit codes: 0 = valid, 1 = validation failed, 2 = usage/I/O error.');
    return 0;
  }
  let buf;
  let manifest;
  try {
    buf = fs.readFileSync(path.resolve(opts.packPath));
    if (opts.manifestPath) {
      manifest = JSON.parse(fs.readFileSync(path.resolve(opts.manifestPath), 'utf8'));
    }
  } catch (e) {
    console.error(`ERROR io: ${e.message}`);
    return 2;
  }
  const result = validatePackBuffer(buf, { manifest: opts.manifestPath ? manifest : null });
  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    for (const w of result.warnings) console.warn(formatDiagnostic(w, 'warn'));
    for (const e of result.errors) console.error(formatDiagnostic(e, 'error'));
    if (result.ok) {
      console.log(`OK: ${opts.packPath} — format ${result.header.major}.${result.header.minor}, ${result.header.sectionCount} sections, ${result.stats.skins ?? 0} skins, ${result.stats.clips ?? 0} clips, ${result.stats.frames ?? 0} frames, ${result.stats.tails ?? 0} tails`);
    } else {
      console.error(`FAILED: ${result.errors.length} error(s), ${result.warnings.length} warning(s)`);
    }
  }
  return result.ok ? 0 : 1;
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}

module.exports = { validatePackBuffer, validateManifest, main };
