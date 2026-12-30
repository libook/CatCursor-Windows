// Native host bridge between CatCursor's sprite/state machine and the CatPack
// v1 C++ engine. Internal migration switch: only the batch-1 skins use the new
// path by default; all other skins stay on the legacy engine until their batch
// lands. No user-facing setting is exposed.
#pragma once
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <atomic>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>
#include "rig/ccpack_eval.h"

#ifndef IDR_CATPACK
#define IDR_CATPACK 900
#endif
#ifndef CATCURSOR_NEW_RIG_SKINS
#define CATCURSOR_NEW_RIG_SKINS "black,orange,golden,rabbit"
#endif

namespace catpack_host {

struct Host {
    bool loadTried = false;
    bool loaded = false;
    ccpack::Pack pack;
    std::string loadError;
    std::atomic<uint64_t> evalCount{0};
    std::atomic<uint64_t> packLoads{0};
};

inline Host& host() { static Host h; return h; }

inline bool ensurePack() {
    Host& h = host();
    if (h.loadTried) return h.loaded;
    h.loadTried = true;
    std::string err;
    HMODULE mod = GetModuleHandleW(nullptr);
    HRSRC res = FindResourceW(mod, MAKEINTRESOURCEW(IDR_CATPACK), RT_RCDATA);
    if (res) {
        HGLOBAL hg = LoadResource(mod, res);
        const void* data = hg ? LockResource(hg) : nullptr;
        DWORD size = SizeofResource(mod, res);
        if (data && size && ccpack::Pack::loadEmbedded(static_cast<const uint8_t*>(data), (size_t)size, h.pack, err)) {
            h.loaded = true;
            h.packLoads++;
            return true;
        }
        h.loadError = err.empty() ? "embedded CatPack resource failed to load" : err;
        return false;
    }
    // Tests and development builds run outside the resource-bearing executable.
    std::vector<std::string> candidates;
    if (const char* env = std::getenv("CATCURSOR_CATPACK_PATH")) if (*env) candidates.push_back(env);
    candidates.push_back("spec/generated/batch1.ccpack");
    candidates.push_back("spec/generated/all-skins.ccpack");
    candidates.push_back("../spec/generated/all-skins.ccpack");
    for (const auto& p : candidates) {
        if (ccpack::Pack::loadFile(p, h.pack, err)) {
            h.loaded = true;
            h.packLoads++;
            return true;
        }
    }
    h.loadError = err.empty() ? "CatPack file not found" : err;
    return false;
}

inline bool containsSkin(const char* list, const std::string& skin) {
    if (!list) return false;
    if (std::strcmp(list, "all") == 0 || std::strcmp(list, "1") == 0) return true;
    std::string s(list);
    size_t p = 0;
    while (p <= s.size()) {
        size_t q = s.find(',', p);
        std::string item = s.substr(p, q == std::string::npos ? std::string::npos : q - p);
        while (!item.empty() && item.front() == ' ') item.erase(item.begin());
        while (!item.empty() && item.back() == ' ') item.pop_back();
        if (item == skin) return true;
        if (q == std::string::npos) break;
        p = q + 1;
    }
    return false;
}

// Internal runtime override (not a UI setting): CATCURSOR_NEW_RIG_SKINS=all or
// a comma list; CATCURSOR_NEW_RIG=0 disables the new path entirely.
inline bool enabledForSkin(const char* skinKey) {
    if (!skinKey) return false;
    if (const char* off = std::getenv("CATCURSOR_NEW_RIG")) {
        if (std::strcmp(off, "0") == 0 || std::strcmp(off, "off") == 0 || std::strcmp(off, "false") == 0) return false;
        if (std::strcmp(off, "1") == 0 || std::strcmp(off, "all") == 0) return true;
    }
    const char* list = CATCURSOR_NEW_RIG_SKINS;
    if (const char* env = std::getenv("CATCURSOR_NEW_RIG_SKINS")) if (*env) list = env;
    return containsSkin(list, skinKey) && ensurePack();
}

inline const char* restContract(int kind) {
    static const char* names[] = {
        "nk.pushIdle", "nk.idle", "nk.slowWalk", "nk.lastStep", "nk.pushLastStep",
        "nk.pushSlowWalk", "nk.pushWalk", "nk.pushRun", "nk.circle", "nk.sitDown",
        "nk.sit", "nk.lieDown", "nk.earFlickLeft", "nk.earFlickRight", "nk.doze",
        "nk.sleep", "nk.sleepTurn", "nk.sleepOnBack", "nk.wake", "nk.wakeFromBack",
        "nk.wakeRearStretch", "nk.roll", "nk.spinFall", "nk.prone", "nk.lookLeft",
        "nk.lookRight", "nk.lowerChin", "nk.chinDown", "nk.followFromSit", "nk.followFromProne",
        "nk.followFromChinDown", "nk.jumpAfterWake", "nk.sleep0", "nk.sleep1", "nk.sleep2",
        "nk.turn0", "nk.turn1", "nk.turn2", "nk.wake0", "nk.wake1",
        "nk.wake2", "nk.recover0", "nk.recover1", "nk.recover2", "nk.stretchRear0",
        "nk.stretchRear1", "nk.stretchRear2", "nk.rearRecover0", "nk.rearRecover1", "nk.rearRecover2"
    };
    int idx = kind - 18;
    if (idx < 0 || idx >= (int)(sizeof(names) / sizeof(names[0]))) return nullptr;
    return names[idx];
}

struct FrameData {
    double pose[70]{};
    double board = 0, height = 0, fold = 0;
    std::vector<std::string> skippedCapabilities;
};

// Evaluate one skin clip frame through the CatPack C++ engine and return the
// asset-driven pose plus rest-frame geometry. The host state machine still
// supplies the same clip ids/yaw/frame indices as before; contract resolution,
// event slot candidates and capability skipping are handled by the pack.
inline bool evaluateFrame(const std::string& skinKey, const std::string& clipId, int yawIndex,
                          int direction, int frame, FrameData& out, std::string* errOut = nullptr) {
    if (!ensurePack()) {
        if (errOut) *errOut = host().loadError;
        return false;
    }
    Host& h = host();
    ccpack::JValue env = ccpack::JValue::obj();
    env["protocolVersion"] = ccpack::JValue::num(1);
    ccpack::JValue req = ccpack::JValue::obj();
    req["skinKey"] = ccpack::JValue::str(skinKey);
    req["clipId"] = ccpack::JValue::str(clipId);
    req["yawIndex"] = ccpack::JValue::num(yawIndex);
    req["direction"] = ccpack::JValue::num(direction);
    req["frame"] = ccpack::JValue::num(frame);
    env["request"] = req;
    std::set<std::string> disabled;
    if (const char* envDis = std::getenv("CATCURSOR_DISABLE_CAPABILITIES")) {
        std::string s(envDis); size_t p = 0;
        while (p <= s.size()) {
            size_t q = s.find(',', p);
            std::string id = s.substr(p, q == std::string::npos ? std::string::npos : q - p);
            if (!id.empty()) disabled.insert(id);
            if (q == std::string::npos) break;
            p = q + 1;
        }
    }
    ccpack::Engine engine(h.pack);
    ccpack::JValue resp; std::string err;
    if (!engine.evalRequest(env, disabled, resp, err)) {
        if (errOut) *errOut = err;
        return false;
    }
    const ccpack::JValue& result = resp.get("result");
    const ccpack::JValue& pa = result.get("pose");
    if (!pa.isArr() || pa.a.size() < 70) {
        if (errOut) *errOut = "eval result missing pose";
        return false;
    }
    for (size_t i = 0; i < 70; i++) out.pose[i] = pa.a[i].numOr(0);
    const ccpack::JValue& frameObj = result.get("geometry").get("frame");
    out.board = frameObj.get("board").numOr(0);
    out.height = frameObj.get("height").numOr(0);
    out.fold = frameObj.get("fold").numOr(0);
    out.skippedCapabilities.clear();
    const ccpack::JValue& sk = resp.get("skippedCapabilities");
    if (sk.isArr()) for (const auto& v : sk.a) if (v.isStr()) out.skippedCapabilities.push_back(v.s);
    h.evalCount++;
    return true;
}


// Asset-driven clip shape/timing queries for the host scheduler/timeline. If
// the pack carries the clip, frameCount/duration/loop replace legacy tables.
inline bool clipMeta(const std::string& skinKey, const std::string& clipId, int& frameCount, double& duration, bool& loop) {
    if (!ensurePack()) return false;
    const ccpack::Skin* skin = host().pack.findSkin(skinKey);
    if (!skin) return false;
    const ccpack::Clip* c = host().pack.findClip(*skin, clipId);
    if (!c) return false;
    frameCount = c->frameCount;
    duration = c->duration;
    loop = c->loop;
    return true;
}
inline bool clipShape(const std::string& skinKey, const std::string& clipId, int dirs, int& count) {
    int fc = 0; double dur = 0; bool loop = false;
    if (!clipMeta(skinKey, clipId, fc, dur, loop) || dirs <= 0 || fc <= 0 || (fc % dirs) != 0) return false;
    count = fc / dirs;
    return true;
}
inline double clipDuration(const std::string& skinKey, const std::string& clipId, double fallback) {
    int fc = 0; double dur = 0; bool loop = false;
    if (!clipMeta(skinKey, clipId, fc, dur, loop) || !(dur > 0)) return fallback;
    return dur;
}
// Resolve an event slot through the pack's ordered candidate chain.
inline bool resolveEventSlot(const std::string& skinKey, const std::string& slot, std::string& selected, std::string* errOut = nullptr) {
    if (!ensurePack()) { if (errOut) *errOut = host().loadError; return false; }
    Host& h = host();
    const ccpack::Skin* skin = h.pack.findSkin(skinKey);
    if (!skin) { if (errOut) *errOut = "unknown skin"; return false; }
    ccpack::Engine engine(h.pack);
    bool found = false;
    ccpack::JValue sel = engine.resolveEventSlot(*skin, slot, found);
    if (!found) return false;
    selected = sel.isObj() && sel.get("clipId").isStr() ? sel.get("clipId").s : std::string();
    return found;
}

} // namespace catpack_host



