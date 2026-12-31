'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { sha256Hex, stableStringify, writeFileAtomic } = require('./canonical.cjs');

const CACHE_FORMAT_VERSION = 1;

class ConverterCache {
    constructor(dir, { enabled = true } = {}) {
        this.dir = dir;
        this.enabled = enabled;
        this.hits = 0;
        this.misses = 0;
        this.corrupt = 0;
        this.writes = 0;
        this.keys = { shared: [], skins: {} };
    }

    fileFor(kind, key) {
        const safe = kind === 'shared' ? 'shared' : `skin-${kind}`;
        return path.join(this.dir, `${safe}-${key}.json`);
    }

    read(kind, key) {
        if (!this.enabled) {
            this.misses++;
            return null;
        }
        const file = this.fileFor(kind, key);
        if (!fs.existsSync(file)) {
            this.misses++;
            return null;
        }
        let entry;
        try {
            entry = JSON.parse(fs.readFileSync(file, 'utf8'));
        } catch {
            this.corrupt++;
            this.misses++;
            return null;
        }
        if (!entry || entry.version !== CACHE_FORMAT_VERSION || entry.kind !== kind ||
            entry.key !== key || typeof entry.digest !== 'string' || entry.data === undefined) {
            this.corrupt++;
            this.misses++;
            return null;
        }
        const digest = sha256Hex(stableStringify(entry.data));
        if (digest !== entry.digest) {
            this.corrupt++;
            this.misses++;
            return null;
        }
        this.hits++;
        return entry.data;
    }

    write(kind, key, data) {
        if (!this.enabled) return;
        const entry = {
            version: CACHE_FORMAT_VERSION,
            kind,
            key,
            digest: sha256Hex(stableStringify(data)),
            data,
        };
        writeFileAtomic(this.fileFor(kind, key), JSON.stringify(entry));
        this.writes++;
    }

    stats() {
        return {
            enabled: this.enabled,
            dir: this.dir,
            hits: this.hits,
            misses: this.misses,
            corrupt: this.corrupt,
            writes: this.writes,
        };
    }
}

module.exports = { CACHE_FORMAT_VERSION, ConverterCache };
