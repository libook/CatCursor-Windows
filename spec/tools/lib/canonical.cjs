'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function sha256Hex(data) {
    return crypto.createHash('sha256').update(data).digest('hex');
}

function toPlainData(value, seen = new Set()) {
    if (value === null) return null;
    const t = typeof value;
    if (t === 'function' || t === 'undefined' || t === 'symbol') return undefined;
    if (t === 'number') {
        if (!Number.isFinite(value)) throw new Error('non-finite number in plain data');
        return value;
    }
    if (t === 'string' || t === 'boolean') return value;
    if (Array.isArray(value)) {
        if (seen.has(value)) throw new Error('cycle in plain data');
        seen.add(value);
        const arr = value.map(v => {
            const p = toPlainData(v, seen);
            return p === undefined ? null : p;
        });
        seen.delete(value);
        return arr;
    }
    if (t === 'object') {
        if (seen.has(value)) throw new Error('cycle in plain data');
        seen.add(value);
        const out = {};
        for (const key of Object.keys(value).sort()) {
            const p = toPlainData(value[key], seen);
            if (p !== undefined) out[key] = p;
        }
        seen.delete(value);
        return out;
    }
    return undefined;
}

function stableStringify(value) {
    return JSON.stringify(value, (key, v) => {
        if (v && typeof v === 'object' && !Array.isArray(v)) {
            const sorted = {};
            for (const k of Object.keys(v).sort()) sorted[k] = v[k];
            return sorted;
        }
        return v;
    });
}

function normalizeLineEndings(text) {
    return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function writeFileAtomic(file, data) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, file);
}

function readJsonLineEndingAgnostic(file) {
    if (!fs.existsSync(file)) return null;
    const raw = fs.readFileSync(file);
    if (raw.length >= 3 && raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf) {
        return raw.subarray(3).toString('utf8');
    }
    return raw.toString('utf8');
}

module.exports = {
    sha256Hex,
    toPlainData,
    stableStringify,
    normalizeLineEndings,
    writeFileAtomic,
    readJsonLineEndingAgnostic,
};
