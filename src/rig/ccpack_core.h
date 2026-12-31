// CatPack v1 pure C++ engine core: container reader/validator, CCIR v1 VM,
// skeleton/geometry bridge and L1 evaluation contract. No Node, no JS engine.
#pragma once
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <map>
#include <set>
#include <string>
#include <unordered_map>
#include <vector>
#include "ccpack_json.h"
#include "ccpack_skeleton.h"
#include "../third_party/miniz_tinfl.h"

namespace ccpack {

// ------------------------------------------------------------------ hashing
inline uint32_t crc32(const uint8_t* p, size_t n) {
    static uint32_t table[256];
    static bool init = false;
    if (!init) {
        for (uint32_t i = 0; i < 256; i++) {
            uint32_t c = i;
            for (int k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320u ^ (c >> 1)) : (c >> 1);
            table[i] = c;
        }
        init = true;
    }
    uint32_t c = 0xffffffffu;
    for (size_t i = 0; i < n; i++) c = table[(c ^ p[i]) & 0xff] ^ (c >> 8);
    return c ^ 0xffffffffu;
}

struct Sha256 {
    uint32_t h[8] = {0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19};
    uint64_t bits = 0;
    uint8_t buf[64];
    size_t used = 0;
    static uint32_t rotr(uint32_t x, int n) { return (x >> n) | (x << (32 - n)); }
    void block(const uint8_t* p) {
        static const uint32_t K[64] = {
            0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
            0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
            0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
            0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
            0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
            0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
            0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
            0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2};
        uint32_t w[64];
        for (int i = 0; i < 16; i++) w[i] = ((uint32_t)p[i*4]<<24)|((uint32_t)p[i*4+1]<<16)|((uint32_t)p[i*4+2]<<8)|p[i*4+3];
        for (int i = 16; i < 64; i++) {
            uint32_t s0 = rotr(w[i-15],7) ^ rotr(w[i-15],18) ^ (w[i-15] >> 3);
            uint32_t s1 = rotr(w[i-2],17) ^ rotr(w[i-2],19) ^ (w[i-2] >> 10);
            w[i] = w[i-16] + s0 + w[i-7] + s1;
        }
        uint32_t a=h[0],b=h[1],c=h[2],d=h[3],e=h[4],f=h[5],g=h[6],hh=h[7];
        for (int i = 0; i < 64; i++) {
            uint32_t S1 = rotr(e,6) ^ rotr(e,11) ^ rotr(e,25);
            uint32_t ch = (e & f) ^ (~e & g);
            uint32_t t1 = hh + S1 + ch + K[i] + w[i];
            uint32_t S0 = rotr(a,2) ^ rotr(a,13) ^ rotr(a,22);
            uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
            uint32_t t2 = S0 + maj;
            hh=g; g=f; f=e; e=d+t1; d=c; c=b; b=a; a=t1+t2;
        }
        h[0]+=a; h[1]+=b; h[2]+=c; h[3]+=d; h[4]+=e; h[5]+=f; h[6]+=g; h[7]+=hh;
    }
    void update(const uint8_t* p, size_t n) {
        bits += (uint64_t)n * 8;
        while (n) {
            size_t take = std::min(n, 64 - used);
            std::memcpy(buf + used, p, take); used += take; p += take; n -= take;
            if (used == 64) { block(buf); used = 0; }
        }
    }
    std::array<uint8_t, 32> digest() {
        uint64_t b = bits;
        uint8_t pad = 0x80;
        update(&pad, 1);
        uint8_t z = 0;
        while (used != 56) update(&z, 1);
        uint8_t len[8];
        for (int i = 0; i < 8; i++) len[i] = (uint8_t)(b >> (56 - i * 8));
        // write length block directly to avoid double-counting in bits
        memcpy(buf + used, len, 8); block(buf);
        std::array<uint8_t, 32> out;
        for (int i = 0; i < 8; i++) { out[i*4] = (uint8_t)(h[i] >> 24); out[i*4+1] = (uint8_t)(h[i] >> 16); out[i*4+2] = (uint8_t)(h[i] >> 8); out[i*4+3] = (uint8_t)h[i]; }
        return out;
    }
};
inline std::array<uint8_t, 32> sha256(const uint8_t* p, size_t n) { Sha256 s; s.update(p, n); return s.digest(); }
inline std::string hex32(const std::array<uint8_t, 32>& d) {
    static const char* h = "0123456789abcdef"; std::string s(64, '0');
    for (int i = 0; i < 32; i++) { s[i*2] = h[d[i] >> 4]; s[i*2+1] = h[d[i] & 15]; }
    return s;
}

// ------------------------------------------------------------------ reader
inline uint16_t rd16(const uint8_t* p) { return (uint16_t)(p[0] | (p[1] << 8)); }
inline uint32_t rd32(const uint8_t* p) { return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24); }
inline int32_t rdi32(const uint8_t* p) { return (int32_t)rd32(p); }
inline float rdf32(const uint8_t* p) { float f; std::memcpy(&f, p, 4); return f; }
inline double rdf64(const uint8_t* p) { double f; std::memcpy(&f, p, 8); return f; }
inline uint64_t rd64(const uint8_t* p) { return (uint64_t)rd32(p) | ((uint64_t)rd32(p + 4) << 32); }

enum : uint32_t {
    SEC_STRINGS = 0x0001, SEC_FRAMES = 0x0010, SEC_TAILS = 0x0011, SEC_SKINS = 0x0020,
    SEC_CLIPS = 0x0021, SEC_CONTRACTS = 0x0022, SEC_CAP_REFS = 0x0023, SEC_CAPABILITIES = 0x0024,
    SEC_HOOK_PROGRAMS = 0x0030, SEC_HOOK_CODE = 0x0031, SEC_SPECS = 0x0040,
    SEC_EVENT_SLOTS = 0x0050, SEC_EVENT_CANDIDATES = 0x0051
};

struct Section { uint32_t type = 0, offset = 0, length = 0, itemCount = 0, stride = 0, crc = 0; uint16_t version = 0, flags = 0; uint32_t rawLength = 0; };
struct Warning { std::string code, detail; JValue toJson() const { JValue j = JValue::obj(); j["code"] = JValue::str(code); if (!detail.empty()) j["detail"] = JValue::str(detail); return j; } };
struct Clip { std::string id, contract; uint32_t contractIndex = 0, frameStart = 0, frameCount = 0; double duration = 0; bool loop = false; };
struct Contract { std::string id, role, placement, gaitFamily, transition; uint16_t version = 0; };
struct Capability { std::string id; uint16_t version = 0, flags = 0; };
struct Skin {
    std::string key, title, rig, animal, coat, owner, family, hookFamily;
    double animalScale = 1;
    uint32_t clipStart = 0, clipCount = 0, capStart = 0, capCount = 0;
    std::vector<Clip> clips;
    std::vector<std::string> caps;
};
struct HookProgram { std::string name, kind; uint32_t codeOff = 0, codeLen = 0, stepLimit = 0; };
struct EventSlot { std::string slot, role; uint32_t candidateStart = 0, candidateCount = 0; };
struct EventCandidate { std::string clipId, role; uint32_t priority = 0; };
struct FrameRec { float pose[73]; int32_t tailIndex; };

struct Pack {
    std::vector<uint8_t> owned_;
    std::unordered_map<uint32_t, std::vector<uint8_t>> inflated_;
    const uint8_t* data_ = nullptr;
    size_t size_ = 0;
    bool owns_ = false;
    uint16_t major_ = 0, minor_ = 0;
    std::vector<Section> sections_;
    std::vector<Warning> loadWarnings_;
    std::map<uint32_t, std::string> strings_;
    std::vector<FrameRec> frames_;
    std::vector<float> tails_;
    std::vector<Skin> skins_;
    std::vector<Clip> clips_;
    std::vector<Contract> contracts_;
    std::vector<std::string> capRefs_;
    std::vector<Capability> caps_;
    std::vector<HookProgram> hooks_;
    std::vector<uint8_t> hookCode_;
    std::vector<EventSlot> eventSlots_;
    std::vector<EventCandidate> eventCandidates_;
    JValue specs_ = JValue::obj();

    const Section* section(uint32_t t) const { for (const auto& s : sections_) if (s.type == t) return &s; return nullptr; }
    const uint8_t* secPtr(const Section* s) const {
        if (!s) return nullptr;
        auto it = inflated_.find(s->type);
        if (it != inflated_.end()) return it->second.data();
        return data_ + s->offset;
    }
    bool inflatePoolSection(const Section& s, std::vector<uint8_t>& decoded, std::string& err) const {
        const uint32_t f = s.flags;
        if (f != 0x0001u && f != 0x000fu) { err = "unsupported section flags"; return false; }
        if (f == 0x000fu && s.type != SEC_FRAMES && s.type != SEC_TAILS) { err = "pool transform flags on non-pool section"; return false; }
        const uint64_t rawLen = (uint64_t)s.itemCount * s.stride;
        if (rawLen > 64ull * 1024ull * 1024ull) { err = "uncompressed section too large"; return false; }
        std::vector<uint8_t> tmp((size_t)rawLen);
        const uint8_t* src = data_ + s.offset;
        size_t got = tinfl_decompress_mem_to_mem(tmp.data(), tmp.size(), src, s.length, 0);
        if (got == TINFL_DECOMPRESS_MEM_TO_MEM_FAILED || got != rawLen) { err = "section DEFLATE inflate failed"; return false; }
        if (f == 0x0001u) { decoded = std::move(tmp); return true; }
        if (s.stride % 4 != 0) { err = "pool stride not 4-byte aligned"; return false; }
        const uint32_t count = s.itemCount, fields = s.stride / 4;
        decoded.assign((size_t)rawLen, 0);
        std::vector<uint32_t> words(count);
        size_t pos = 0;
        for (uint32_t c = 0; c < fields; c++) {
            std::fill(words.begin(), words.end(), 0u);
            for (uint32_t b = 0; b < 4; b++) {
                for (uint32_t i = 0; i < count; i++) words[i] |= (uint32_t)tmp[pos++] << (b * 8);
            }
            uint32_t prev = 0;
            for (uint32_t i = 0; i < count; i++) {
                prev += words[i];
                uint8_t* dst = decoded.data() + (size_t)i * s.stride + c * 4;
                dst[0] = (uint8_t)(prev & 0xff); dst[1] = (uint8_t)((prev >> 8) & 0xff);
                dst[2] = (uint8_t)((prev >> 16) & 0xff); dst[3] = (uint8_t)((prev >> 24) & 0xff);
            }
        }
        return true;
    }
    std::string str(uint32_t off) const { auto it = strings_.find(off); return it == strings_.end() ? std::string() : it->second; }

    static bool loadFile(const std::string& path, Pack& out, std::string& err) {
        std::ifstream f(path, std::ios::binary);
        if (!f) { err = "cannot open pack file: " + path; return false; }
        std::vector<uint8_t> bytes((std::istreambuf_iterator<char>(f)), std::istreambuf_iterator<char>());
        bool ok = loadView(bytes.data(), bytes.size(), out, err);
        if (ok) { out.owned_ = std::move(bytes); out.data_ = out.owned_.data(); out.owns_ = true; }
        return ok;
    }
    // Zero-copy view over a compiled-in read-only pack segment. The caller
    // keeps the backing bytes alive for the lifetime of `out`.
    static bool loadEmbedded(const uint8_t* p, size_t n, Pack& out, std::string& err) {
        if (!p) { err = "embedded pack pointer is null"; return false; }
        return loadView(p, n, out, err);
    }
    static bool loadMemory(const uint8_t* p, size_t n, Pack& out, std::string& err) {
        std::vector<uint8_t> copy(p, p + n);
        bool ok = loadView(copy.data(), copy.size(), out, err);
        if (ok) { out.owned_ = std::move(copy); out.data_ = out.owned_.data(); out.owns_ = true; }
        return ok;
    }
    static bool loadView(const uint8_t* p, size_t n, Pack& out, std::string& err) {
        out = Pack();
        out.data_ = p; out.size_ = n;
        if (n < 64) { err = "pack shorter than 64-byte header"; return false; }
        if (std::memcmp(p, "CCPACK\0\0", 8) != 0) { err = "bad pack magic"; return false; }
        out.major_ = rd16(p + 8); out.minor_ = rd16(p + 10);
        if (out.major_ > 1) { err = "unsupported pack major version " + std::to_string(out.major_); return false; }
        if (out.major_ < 1) { err = "invalid pack major version 0"; return false; }
        uint32_t flags = rd32(p + 12), count = rd32(p + 16), toc = rd32(p + 20);
        uint64_t fileSize = rd64(p + 24);
        if (flags != 0) { err = "header flags must be 0"; return false; }
        if (fileSize != n) { err = "header fileSize mismatch"; return false; }
        if ((toc & 7u) != 0 || toc < 64 || (uint64_t)toc + (uint64_t)count * 32 > n) { err = "bad ToC range/alignment"; return false; }
        { Sha256 d2; d2.update(p, 32); d2.update(p + 64, n - 64); if (std::memcmp(d2.digest().data(), p + 32, 32) != 0) { err = "contentDigest mismatch"; return false; } }
        if (count > 1024) { err = "too many sections"; return false; }
        uint32_t prevType = 0;
        for (uint32_t i = 0; i < count; i++) {
            const uint8_t* e = p + toc + i * 32;
            Section s; s.type = rd32(e); s.version = rd16(e + 4); s.flags = rd16(e + 6);
            s.offset = rd32(e + 8); s.length = rd32(e + 12); s.itemCount = rd32(e + 16); s.stride = rd32(e + 20); s.crc = rd32(e + 24);
            uint32_t reserved = rd32(e + 28);
            if (i && s.type <= prevType) { err = "ToC not strictly sorted"; return false; }
            prevType = s.type;
            if (reserved != 0) { err = "section entry reserved must be 0"; return false; }
            if (s.flags != 0 && s.flags != 0x0001u && s.flags != 0x000fu) { err = "unsupported section flags"; return false; }
            if ((s.offset & 7u) != 0 || (uint64_t)s.offset + s.length > n) { err = "section range/alignment invalid"; return false; }
            if (s.offset < 64 && s.length != 0) { err = "section overlaps header"; return false; }
            if ((uint64_t)s.offset < (uint64_t)toc + (uint64_t)count * 32 && s.length) { err = "section overlaps ToC"; return false; }
            for (const auto& o : out.sections_) {
                if (s.length && o.length && s.offset < o.offset + o.length && o.offset < s.offset + s.length) { err = "sections overlap"; return false; }
            }
            if (crc32(p + s.offset, s.length) != s.crc) { err = "section CRC32 mismatch"; return false; }
            s.rawLength = s.length;
            if (s.flags != 0) {
                if (s.type != SEC_FRAMES && s.type != SEC_TAILS) { err = "compressed section must be FRAMES/TAILS"; return false; }
                std::vector<uint8_t> decoded;
                if (!out.inflatePoolSection(s, decoded, err)) return false;
                s.rawLength = (uint32_t)decoded.size();
                out.inflated_[s.type] = std::move(decoded);
            }
            out.sections_.push_back(s);
        }
        const uint32_t required[] = {SEC_STRINGS, SEC_FRAMES, SEC_TAILS, SEC_SKINS, SEC_CLIPS, SEC_CONTRACTS, SEC_CAP_REFS, SEC_CAPABILITIES, SEC_HOOK_PROGRAMS, SEC_HOOK_CODE, SEC_EVENT_SLOTS, SEC_EVENT_CANDIDATES};
        const uint32_t strides[] = {0, 296, 156, 64, 32, 32, 4, 16, 24, 0, 24, 16};
        for (size_t i = 0; i < sizeof(required) / sizeof(required[0]); i++) {
            const Section* s = out.section(required[i]);
            if (!s) { err = "missing required section 0x" + std::to_string(required[i]); return false; }
            if (s->version != 1) { err = "unsupported known section version"; return false; }
            if (s->rawLength != s->length && s->type != SEC_FRAMES && s->type != SEC_TAILS && s->type != SEC_SPECS) { err = "unexpected compressed section"; return false; }
            if (strides[i] && s->stride != strides[i]) { err = "unexpected section stride"; return false; }
            if (strides[i] && (uint64_t)s->itemCount * s->stride != s->rawLength) { err = "section raw length/count mismatch"; return false; }
            if (required[i] == SEC_HOOK_CODE && s->itemCount != s->rawLength) { err = "HOOK_CODE itemCount != byteLength"; return false; }
        }
        for (const auto& s : out.sections_) {
            bool known = false;
            for (uint32_t r : required) if (r == s.type) known = true;
            if (s.type == SEC_SPECS) known = true;
            if (!known) out.loadWarnings_.push_back({"unknown_section", "0x" + std::to_string(s.type)});
        }
        if (!out.parse(err)) return false;
        (void)out.owns_;
        return true;
    }

    bool parse(std::string& err) {
        // strings
        const Section* ss = section(SEC_STRINGS);
        const uint8_t* sp = secPtr(ss);
        size_t pos = 0;
        while (pos < ss->rawLength) {
            if (pos + 2 > ss->rawLength) { err = "truncated string table"; return false; }
            uint16_t len = rd16(sp + pos);
            if (pos + 2 + len > ss->rawLength) { err = "truncated string entry"; return false; }
            strings_[(uint32_t)pos] = std::string((const char*)sp + pos + 2, len);
            pos += 2 + len;
        }
        if (strings_.empty() || !strings_.count(0) || !strings_[0].empty()) { err = "string table entry 0 must be empty"; return false; }
        const Section* fs = section(SEC_FRAMES);
        if ((uint64_t)fs->itemCount * 296 != fs->rawLength) { err = "FRAMES length/count mismatch"; return false; }
        const uint8_t* fp = secPtr(fs);
        frames_.resize(fs->itemCount);
        for (uint32_t i = 0; i < fs->itemCount; i++) {
            for (int k = 0; k < 73; k++) frames_[i].pose[k] = rdf32(fp + i * 296 + k * 4);
            frames_[i].tailIndex = rdi32(fp + i * 296 + 292);
        }
        const Section* ts = section(SEC_TAILS);
        if ((uint64_t)ts->itemCount * 156 != ts->rawLength) { err = "TAILS length/count mismatch"; return false; }
        const uint8_t* tp = secPtr(ts);
        tails_.resize((size_t)ts->itemCount * 39);
        for (size_t i = 0; i < tails_.size(); i++) tails_[i] = rdf32(tp + i * 4);
        const Section* cs = section(SEC_CONTRACTS);
        if ((uint64_t)cs->itemCount * 32 != cs->length) { err = "CONTRACTS length mismatch"; return false; }
        for (uint32_t i = 0; i < cs->itemCount; i++) {
            const uint8_t* b = secPtr(cs) + i * 32;
            Contract c; c.id = str(rd32(b)); c.role = str(rd32(b + 4)); c.placement = str(rd32(b + 8));
            c.gaitFamily = str(rd32(b + 12)); c.transition = str(rd32(b + 16)); c.version = rd16(b + 20);
            contracts_.push_back(c);
        }
        const Section* cl = section(SEC_CLIPS);
        if ((uint64_t)cl->itemCount * 32 != cl->length) { err = "CLIPS length mismatch"; return false; }
        for (uint32_t i = 0; i < cl->itemCount; i++) {
            const uint8_t* b = secPtr(cl) + i * 32;
            Clip c; c.id = str(rd32(b)); c.contractIndex = rd32(b + 4);
            if (c.contractIndex >= contracts_.size()) { err = "clip contract index out of range"; return false; }
            c.contract = contracts_[c.contractIndex].id;
            c.frameStart = rd32(b + 8); c.frameCount = rd32(b + 12); c.duration = rdf64(b + 16); c.loop = b[24] != 0;
            if ((uint64_t)c.frameStart + c.frameCount > frames_.size()) { err = "clip frame range out of range"; return false; }
            clips_.push_back(c);
        }
        const Section* cr = section(SEC_CAP_REFS);
        if ((uint64_t)cr->itemCount * 4 != cr->length) { err = "CAPABILITY_REFS length mismatch"; return false; }
        for (uint32_t i = 0; i < cr->itemCount; i++) capRefs_.push_back(str(rd32(secPtr(cr) + i * 4)));
        const Section* ca = section(SEC_CAPABILITIES);
        if ((uint64_t)ca->itemCount * 16 != ca->length) { err = "CAPABILITIES length mismatch"; return false; }
        for (uint32_t i = 0; i < ca->itemCount; i++) {
            const uint8_t* b = secPtr(ca) + i * 16;
            caps_.push_back({str(rd32(b)), rd16(b + 4), rd16(b + 6)});
        }
        const Section* sk = section(SEC_SKINS);
        if ((uint64_t)sk->itemCount * 64 != sk->length) { err = "SKINS length mismatch"; return false; }
        for (uint32_t i = 0; i < sk->itemCount; i++) {
            const uint8_t* b = secPtr(sk) + i * 64;
            Skin s; s.key = str(rd32(b)); s.title = str(rd32(b + 4)); s.rig = str(rd32(b + 8)); s.animal = str(rd32(b + 12));
            s.coat = str(rd32(b + 16)); s.owner = str(rd32(b + 20)); s.family = str(rd32(b + 24)); s.hookFamily = str(rd32(b + 28));
            s.animalScale = rdf64(b + 32); s.clipStart = rd32(b + 40); s.clipCount = rd32(b + 44); s.capStart = rd32(b + 48); s.capCount = rd32(b + 52);
            if ((uint64_t)s.clipStart + s.clipCount > clips_.size()) { err = "skin clip range out of range"; return false; }
            if ((uint64_t)s.capStart + s.capCount > capRefs_.size()) { err = "skin capability range out of range"; return false; }
            s.clips.assign(clips_.begin() + s.clipStart, clips_.begin() + s.clipStart + s.clipCount);
            s.caps.assign(capRefs_.begin() + s.capStart, capRefs_.begin() + s.capStart + s.capCount);
            skins_.push_back(std::move(s));
        }
        const Section* hc = section(SEC_HOOK_CODE);
        hookCode_.assign(secPtr(hc), secPtr(hc) + hc->length);
        const Section* hp = section(SEC_HOOK_PROGRAMS);
        if ((uint64_t)hp->itemCount * 24 != hp->length) { err = "HOOK_PROGRAMS length mismatch"; return false; }
        for (uint32_t i = 0; i < hp->itemCount; i++) {
            const uint8_t* b = secPtr(hp) + i * 24;
            HookProgram h; h.name = str(rd32(b)); h.kind = str(rd32(b + 4)); h.codeOff = rd32(b + 8); h.codeLen = rd32(b + 12); h.stepLimit = rd32(b + 16);
            if ((uint64_t)h.codeOff + h.codeLen > hookCode_.size()) { err = "hook code range out of range"; return false; }
            if (h.stepLimit < 1 || h.stepLimit > 100000) { err = "hook stepLimit out of range"; return false; }
            hooks_.push_back(std::move(h));
        }
        const Section* es = section(SEC_EVENT_SLOTS);
        if ((uint64_t)es->itemCount * 24 != es->length) { err = "EVENT_SLOTS length mismatch"; return false; }
        for (uint32_t i = 0; i < es->itemCount; i++) {
            const uint8_t* b = secPtr(es) + i * 24;
            EventSlot s; s.slot = str(rd32(b)); s.role = str(rd32(b + 4)); s.candidateStart = rd32(b + 8); s.candidateCount = rd32(b + 12);
            eventSlots_.push_back(s);
        }
        const Section* ec = section(SEC_EVENT_CANDIDATES);
        if ((uint64_t)ec->itemCount * 16 != ec->length) { err = "EVENT_CANDIDATES length mismatch"; return false; }
        for (uint32_t i = 0; i < ec->itemCount; i++) {
            const uint8_t* b = secPtr(ec) + i * 16;
            EventCandidate c; c.clipId = str(rd32(b)); c.role = str(rd32(b + 4)); c.priority = rd32(b + 8);
            eventCandidates_.push_back(c);
        }
        const Section* sps = section(SEC_SPECS);
        if (sps) {
            std::string e;
            if (!jsonParse((const char*)secPtr(sps), sps->length, specs_, e)) { err = "bad SPECS JSON: " + e; return false; }
            if (!specs_.isObj()) { err = "SPECS must be a JSON object"; return false; }
        }
        return true;
    }

    const Skin* findSkin(const std::string& key) const { for (const auto& s : skins_) if (s.key == key) return &s; return nullptr; }
    const std::vector<Skin>& skins() const { return skins_; }
    const std::vector<HookProgram>& hooks() const { return hooks_; }
    const JValue& specs() const { return specs_; }
    const Clip* findClip(const Skin& skin, const std::string& id) const {
        for (const auto& c : skin.clips) if (c.contract == id) return &c;
        for (const auto& c : skin.clips) if (c.id == id) return &c;
        return nullptr;
    }
    AnimalCfg animalCfgByName(const std::string& name) const {
        AnimalCfg cfg;
        const JValue& root = specs_;
        const JValue& animals = root.get("animals");
        const JValue& a = animals.has(name) ? animals.get(name) : animals.get("cat");
        if (!a.isObj()) return cfg;
        const JValue& dim = a.get("dim");
        if (dim.isObj()) {
            const JValue& skull = dim.get("skull");
            if (skull.isArr() && skull.a.size() >= 3) cfg.skull = {skull.a[0].numOr(26), skull.a[1].numOr(20), skull.a[2].numOr(21.5)};
            cfg.thigh = dim.get("thigh").numOr(cfg.thigh); cfg.shin = dim.get("shin").numOr(cfg.shin);
            cfg.upper = dim.get("upper").numOr(cfg.upper); cfg.fore = dim.get("fore").numOr(cfg.fore);
            cfg.tailN = dim.get("tailN").numOr(cfg.tailN); cfg.tailLen = dim.get("tailLen").numOr(cfg.tailLen);
            cfg.tailR0 = dim.get("tailR0").numOr(cfg.tailR0); cfg.tailR1 = dim.get("tailR1").numOr(cfg.tailR1);
        }
        cfg.headScale = a.get("head").numOr(cfg.headScale);
        cfg.headPull = a.get("headPull").numOr(cfg.headPull);
        cfg.scale = a.get("scale").numOr(cfg.scale);
        return cfg;
    }
    // Animal used by CatRig.solve for this skin (coat -> animal mapping).
    AnimalCfg skeletonCfg(const Skin& skin) const {
        std::string name = skin.coat.empty() ? skin.animal : skin.coat;
        const JValue& coats = specs_.get("coats");
        if (coats.isObj() && coats.has(name)) {
            const JValue& c = coats.get(name);
            if (c.isObj() && c.get("animal").isStr() && !c.get("animal").s.empty()) name = c.get("animal").s;
        }
        const JValue& animals = specs_.get("animals");
        if (!animals.has(name) && !animals.has(skin.animal)) name = "cat";
        else if (!animals.has(name)) name = skin.animal;
        return animalCfgByName(name);
    }
    AnimalCfg animalCfg(const Skin& skin) const {
        // g.DIM / drawing environment uses the skin's clip animal, not the coat animal.
        return animalCfgByName(skin.animal);
    }
};

// ------------------------------------------------------------------ eval types
struct Vec3 { double x = 0, y = 0, z = 0; };
inline Vec3 v3(double x, double y, double z) { return {x, y, z}; }
inline Vec3 vproj(Vec3 p) { const double SE = 0.37460659341591201476, CE = 0.92718385456678740081; return {p.x, p.z * SE - p.y * CE, p.z * CE + p.y * SE}; }
inline Vec3 vnorm(Vec3 v) {
    double l = std::sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
    return l > 1e-12 ? Vec3{v.x / l, v.y / l, v.z / l} : Vec3{0, 0, 0};
}
inline double jsSmooth(double a, double b, double x) {
    if (a == b) return x < a ? 0 : 1;
    double t = std::max(0.0, std::min(1.0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
}

inline uint32_t parseHexColor(const std::string& s, const char* fallback) {
    std::string h = s;
    if (!h.empty() && h[0] == '#') h = h.substr(1);
    if (h.size() == 6) h += "FF";
    if (h.size() != 8) {
        h = fallback ? fallback : "#000000FF";
        if (!h.empty() && h[0] == '#') h = h.substr(1);
        if (h.size() == 6) h += "FF";
    }
    uint32_t v = 0;
    for (char c : h) {
        v <<= 4;
        if (c >= '0' && c <= '9') v |= (uint32_t)(c - '0');
        else if (c >= 'a' && c <= 'f') v |= (uint32_t)(c - 'a' + 10);
        else if (c >= 'A' && c <= 'F') v |= (uint32_t)(c - 'A' + 10);
    }
    return v;
}

struct InValue {
    enum Kind { NONE, NUM, VEC, COLOR } kind = NONE;
    double n = 0; Vec3 v; uint32_t c = 0;
    static InValue num(double x) { InValue i; i.kind = NUM; i.n = x; return i; }
    static InValue vec(Vec3 x) { InValue i; i.kind = VEC; i.v = x; return i; }
    static InValue color(uint32_t x) { InValue i; i.kind = COLOR; i.c = x; return i; }
};

// 94 input field names in canonical wire-ID order (ID = index + 1).
inline const std::vector<std::string>& inputNames() {
    static const std::vector<std::string> names = [] {
        std::vector<std::string> v;
        v.push_back("ctx.globalAlpha");
        for (const char* c : {"fur","rim","light","pink","nose","cream","back","tip","ear","stripe","eye","lid","pupil","mouth"}) v.push_back(std::string("coat.") + c);
        for (const char* r : {"head","pelvis","chest","spine","headAxisX","headAxisY","headAxisZ"}) v.push_back(std::string("rig.") + r);
        for (const char* l : {"legFL","legFR","legBL","legBR"}) v.push_back(std::string("rig.") + l + ".foot");
        for (const char* l : {"legFL","legFR","legBL","legBR"}) v.push_back(std::string("rig.") + l + ".knee");
        for (const char* l : {"legFL","legFR","legBL","legBR"}) v.push_back(std::string("rig.") + l + ".paw");
        for (const char* e : {"earL.tip","earR.tip","earL.base","earR.base","tail0","tail3","tail6","tail12"}) v.push_back(std::string("rig.") + e);
        for (const char* d : {"skullX","skullY","skullZ","tailN","tailLen","tailR0","tailR1"}) v.push_back(std::string("g.DIM_") + d);
        for (const char* g : {"g.SE","g.CE","g.TAU","rig.scale"}) v.push_back(g);
        for (const char* p : {"root.x","root.y","root.z","root.yaw","root.pitch","root.roll",
                              "head.x","head.y","head.z","head.yaw","head.pitch","head.roll",
                              "pelvis.y","chest.y","earL.pitch","earL.splay","earR.pitch","earR.splay",
                              "tail.lift","tail.side","tail.curlUp","tail.curlSide","tail.wave","tail.phase","tail.ground","eyes.open",
                              "legFL.x","legFL.y","legFL.z","legFL.curl","legFR.x","legFR.y","legFR.z","legFR.curl",
                              "legBL.x","legBL.y","legBL.z","legBL.curl","legBR.x","legBR.y","legBR.z","legBR.curl"}) v.push_back(std::string("pose.") + p);
        return v;
    }();
    return names;
}
inline const std::vector<std::string>& outputNames() {
    static const std::vector<std::string> names = {
        "pose.root.x","pose.root.y","pose.root.z","pose.root.yaw","pose.root.pitch","pose.root.roll",
        "pose.head.x","pose.head.y","pose.head.z","pose.head.yaw","pose.head.pitch","pose.head.roll",
        "pose.chest.y","pose.pelvis.y","pose.earL.pitch","pose.earL.splay","pose.earR.pitch","pose.earR.splay",
        "pose.tail.lift","pose.tail.side","pose.tail.curlUp","pose.tail.curlSide","pose.tail.wave","pose.tail.phase","pose.tail.ground",
        "pose.eyes.open","pose.rab.tip","pose.rab.nose"};
    return names;
}

struct Val {
    enum Kind { NUL, NUM, VEC, BOOL, COLOR, GRAD } kind = NUL;
    double n = 0; Vec3 v; bool b = false; uint32_t c = 0; int g = -1;
    static Val num(double x) { Val a; a.kind = NUM; a.n = x; return a; }
    static Val vec(Vec3 x) { Val a; a.kind = VEC; a.v = x; return a; }
    static Val boolean(bool x) { Val a; a.kind = BOOL; a.b = x; return a; }
    static Val color(uint32_t x) { Val a; a.kind = COLOR; a.c = x; return a; }
    static Val grad(int i) { Val a; a.kind = GRAD; a.g = i; return a; }
};

struct GradStop { double t; uint32_t color; };
struct Gradient { std::string type; double x0 = 0, y0 = 0, x1 = 0, y1 = 0, r0 = 0, r1 = 0; std::vector<GradStop> stops; JValue toJson() const; };

struct InputSnapshot {
    std::vector<InValue> fields; // index 1..94 (size 95)
    std::vector<double> pose; // 70 values
    Skeleton sk;
    FrameRec frameData;
    double board = 0, height = 0, fold = 0;
};

} // namespace ccpack
