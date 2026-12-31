// Pack-backed skin catalog and family-hook bridge.
//
// Animal specifications, coat palettes and hook metadata come from the single
// embedded CatPack (SPECS/SKINS/HOOK_PROGRAMS sections). No generated C++
// header or old exporter manifest is required.
#pragma once
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <deque>
#include <string>
#include <vector>
#include "animal_hooks.h"
#include "../catpack_host.h"

namespace ccgen {

struct SkinDef {
    const char* key;
    const char* title;
    const char* rig;
    const char* animal;
    const char* coat;
    const char* owner;
    const char* family;
    double animalScale;
    uint32_t jsHooks;
    cc::AnimalSpec spec;
};

namespace detail {

inline uint32_t parseHexColor(const ccpack::JValue& v) {
    if (v.isStr() && v.s.size() >= 7 && v.s[0] == '#')
        return (uint32_t)std::strtoul(v.s.c_str() + 1, nullptr, 16) & 0xFFFFFFu;
    return 0;
}
inline double arrNum(const ccpack::JValue& v, size_t i, double fallback) {
    return v.isArr() && v.a.size() > i ? v.a[i].numOr(fallback) : fallback;
}
inline uint32_t hookBitForKind(const std::string& k) {
    if (k == "face") return cc::HK_FACE;
    if (k == "faceUnder") return cc::HK_FACE_UNDER;
    if (k == "ears") return cc::HK_EARS;
    if (k == "skull") return cc::HK_SKULL;
    if (k == "paint") return cc::HK_PAINT;
    if (k == "pose") return cc::HK_POSE;
    if (k == "lumps") return cc::HK_LUMPS;
    if (k == "tailPaint") return cc::HK_TAIL_PAINT;
    if (k == "tailShape") return cc::HK_TAIL_SHAPE;
    if (k == "tailRadius") return cc::HK_TAIL_RADIUS;
    return 0;
}
inline cc::AnimalSpec specFromPack(const ccpack::Pack& pack, const ccpack::Skin& skin) {
    cc::AnimalSpec s;
    const ccpack::JValue& specs = pack.specs();
    const ccpack::JValue& skinSpecs = specs.get("skinSpecs");
    const ccpack::JValue* perSkin = skinSpecs.has(skin.key) ? &skinSpecs.get(skin.key) : nullptr;
    const ccpack::JValue& animals = specs.get("animals");
    const ccpack::JValue& coats = specs.get("coats");
    const ccpack::JValue& fallbackCoat = coats.has(skin.coat) ? coats.get(skin.coat) : ccpack::JValue::obj();
    const ccpack::JValue& coat = perSkin && perSkin->has("coat") ? perSkin->get("coat") : fallbackCoat;
    std::string animalName = skin.animal;
    if (coat.has("animal") && coat.get("animal").isStr() && animals.has(coat.get("animal").s))
        animalName = coat.get("animal").s;
    else if (animals.has(skin.coat))
        animalName = skin.coat;
    const ccpack::JValue& fallbackAnimal = animals.has(animalName) ? animals.get(animalName) : animals.get("cat");
    const ccpack::JValue& a = perSkin && perSkin->has("animal") ? perSkin->get("animal") : fallbackAnimal;
    const ccpack::JValue& dim = a.get("dim");
    const ccpack::JValue& body = a.get("body");
    if (dim.get("skull").isArr() && dim.get("skull").a.size() >= 3)
        s.skull = {dim.get("skull").a[0].numOr(26), dim.get("skull").a[1].numOr(20), dim.get("skull").a[2].numOr(21.5)};
    auto d = [&](const char* k, double& out) { if (dim.has(k)) out = dim.get(k).numOr(out); };
    d("thigh", s.thigh); d("shin", s.shin); d("upper", s.upper); d("fore", s.fore);
    d("tailN", s.tailN); d("tailLen", s.tailLen); d("tailR0", s.tailR0); d("tailR1", s.tailR1);
    d("outline", s.outline); d("eyeAz", s.eyeAz); d("eyeEl", s.eyeEl); d("eyeR", s.eyeR);
    d("eyeW", s.eyeW); d("spinEl", s.spinEl); d("spinR", s.spinR); d("spokeL", s.spokeL); d("spokeW", s.spokeW);
    auto pairR = [&](const char* k, double out[2]) {
        const ccpack::JValue& v = body.get(k);
        if (v.isArr() && v.a.size() >= 2) { out[0] = v.a[0].numOr(out[0]); out[1] = v.a[1].numOr(out[1]); }
    };
    pairR("pelvis", s.pelvisR); pairR("mid", s.midR); pairR("chest", s.chestR);
    pairR("neck", s.neckR); pairR("front", s.frontR);
    const ccpack::JValue& back = body.get("back");
    if (back.isArr() && back.a.size() >= 2) {
        pairR("back", s.backR[0]);
        // back is [[x,y],[x,y]]; copy rows explicitly.
        if (back.a[0].isArr() && back.a[0].a.size() >= 2) {
            s.backR[0][0] = back.a[0].a[0].numOr(s.backR[0][0]);
            s.backR[0][1] = back.a[0].a[1].numOr(s.backR[0][1]);
        }
        if (back.a[1].isArr() && back.a[1].a.size() >= 2) {
            s.backR[1][0] = back.a[1].a[0].numOr(s.backR[1][0]);
            s.backR[1][1] = back.a[1].a[1].numOr(s.backR[1][1]);
        }
    }
    if (body.has("paw")) s.pawR = body.get("paw").numOr(s.pawR);
    const ccpack::JValue& foot = body.get("foot");
    if (foot.isArr() && foot.a.size() >= 3) {
        for (int i = 0; i < 3; i++) s.footR[i] = foot.a[i].numOr(s.footR[i]);
    }
    s.scale = skin.animalScale > 0 ? skin.animalScale : (a.has("scale") ? a.get("scale").numOr(1.0) : 1.0);
    if (a.has("limbDefinition")) s.limbDefinition = a.get("limbDefinition").numOr(0);
    if (body.has("legSegments")) s.legSegments = body.get("legSegments").numOr(0);
    if (body.has("floorBridges") && body.get("floorBridges").type == ccpack::JValue::BOOL && !body.get("floorBridges").b)
        s.floorBridges = false;
    if (dim.has("pupilCloseAt")) s.pupilCloseAt = dim.get("pupilCloseAt").numOr(1e9);
    s.headScale = a.has("head") ? a.get("head").numOr(1.0) : 1.0;
    s.headPull = a.has("headPull") ? a.get("headPull").numOr(1.0) : 1.0;
    s.earMelt = a.has("earMelt") ? a.get("earMelt").numOr(0.0) : 0.0;
    s.earLoose = a.has("earLoose") && a.get("earLoose").type == ccpack::JValue::BOOL && a.get("earLoose").b;
    s.bubble = a.has("bubble") ? a.get("bubble").numOr(0.0) : 0.0;
    s.eyes = !(a.has("eyes") && a.get("eyes").type == ccpack::JValue::BOOL && !a.get("eyes").b);
    s.mouth = !(a.has("mouth") && a.get("mouth").type == ccpack::JValue::BOOL && !a.get("mouth").b);
    // word/kind are rare; point to stable process-lifetime copies.
    static std::deque<std::string> pool;
    pool.push_back(a.has("word") && a.get("word").isStr() ? a.get("word").s : std::string());
    s.word = pool.back().c_str();
    pool.push_back(a.has("kind") && a.get("kind").isStr() ? a.get("kind").s : std::string());
    s.kind = pool.back().c_str();
    auto hexField = [&](const char* k, uint32_t& out) {
        if (coat.has(k) && coat.get(k).isStr() && coat.get(k).s.size() >= 7) out = parseHexColor(coat.get(k));
    };
    hexField("fur", s.colors.fur); hexField("rim", s.colors.rim); hexField("eye", s.colors.eye);
    hexField("lid", s.colors.lid); hexField("mouth", s.colors.mouth);
    hexField("stripe", s.colors.stripe); hexField("ear", s.colors.ear); hexField("tan", s.colors.tan);
    hexField("cream", s.colors.cream); hexField("pink", s.colors.pink); hexField("light", s.colors.light);
    hexField("nose", s.colors.nose); hexField("tongue", s.colors.tongue); hexField("back", s.colors.back);
    hexField("tip", s.colors.tip);
    if (coat.has("pupil") && coat.get("pupil").isStr() && coat.get("pupil").s.size() >= 7) {
        s.colors.hasPupil = true; s.colors.pupil = parseHexColor(coat.get("pupil"));
    }
    if (coat.has("stripe") && coat.get("stripe").isStr()) s.colors.hasStripe = true;
    if (coat.has("socks") && coat.get("socks").type == ccpack::JValue::BOOL && coat.get("socks").b) s.colors.socks = true;
    const ccpack::JValue& spin = coat.get("spin");
    if (spin.isArr() && spin.a.size() >= 2) {
        auto rgb = [](const ccpack::JValue& v, uint32_t fallback) {
            if (v.isArr() && v.a.size() >= 3)
                return ((uint32_t)v.a[0].numOr(0) << 16) | ((uint32_t)v.a[1].numOr(0) << 8) | (uint32_t)v.a[2].numOr(0);
            if (v.isStr()) return parseHexColor(v);
            return fallback;
        };
        s.colors.spin0 = rgb(spin.a[0], s.colors.spin0);
        s.colors.spin1 = rgb(spin.a[1], s.colors.spin1);
    }
    return s;
}

inline const std::vector<SkinDef>& catalog() {
    static std::vector<SkinDef> skins;
    static bool built = false;
    if (built) return skins;
    built = true;
    if (!catpack_host::ensurePack()) return skins;
    const ccpack::Pack& pack = catpack_host::host().packs[0];
    skins.reserve(pack.skins().size());
    for (const auto& ps : pack.skins()) {
        SkinDef d{};
        d.key = ps.key.c_str(); d.title = ps.title.c_str(); d.rig = ps.rig.c_str();
        d.animal = ps.animal.c_str(); d.coat = ps.coat.c_str(); d.owner = ps.owner.c_str();
        d.family = ps.family.empty() ? ps.hookFamily.c_str() : ps.family.c_str();
        d.animalScale = ps.animalScale;
        d.spec = specFromPack(pack, ps);
        uint32_t mask = 0;
        const std::string prefix = ps.hookFamily + ".";
        for (const auto& h : pack.hooks())
            if (h.name.rfind(prefix, 0) == 0) mask |= hookBitForKind(h.kind);
        d.jsHooks = mask;
        skins.push_back(d);
    }
    return skins;
}

inline int skinCount() { return (int)catalog().size(); }
inline const SkinDef* allSkins() { return catalog().data(); }

} // namespace detail

using detail::skinCount;
using detail::allSkins;

} // namespace ccgen

namespace cc {

inline const ccgen::SkinDef* findSkin(const char* key) {
    if (!key) return nullptr;
    const auto& skins = ccgen::detail::catalog();
    for (const auto& s : skins) if (std::strcmp(s.key, key) == 0) return &s;
    return nullptr;
}

inline const AnimalHooks* hooksForSkin(const ccgen::SkinDef& skin) {
    const AnimalHooks* hooks = findFamilyHooks(skin.family);
    if (!hooks) return nullptr;
    if ((skin.jsHooks & ~hooks->supports()) != 0) return nullptr;
    return hooks;
}

inline bool skinRenderable(const ccgen::SkinDef& skin) {
    return hooksForSkin(skin) != nullptr;
}

} // namespace cc
