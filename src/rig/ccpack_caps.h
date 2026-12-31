// Native C++ capability registry and hook-paint dispatcher for the six v1
// optional raster capabilities (+ the optional canine vector paint).
// Implementations are procedural (no pre-baked bitmaps / extra dependencies)
// and reuse the existing C++ family painting code; when a capability is absent
// from the eval draw command stream (disabled / not declared), its paint pass
// is skipped while core face/ears/shading continues.
#pragma once
#include <set>
#include <string>
#include <vector>
#include <utility>
#include "rig_engine.h"
#include "animal_hooks.h"

namespace ccpack {
namespace caps {

struct CapabilityEntry {
    const char* id;
    const char* kind;
    const char* family;
    const char* missingBehavior;
};

inline const std::vector<CapabilityEntry>& registry() {
    static const std::vector<CapabilityEntry> k = {
        {"cc.raster.coat-calico.v1", "whole-hook", "calico", "skip paint call; base fur fill and outline remain"},
        {"cc.raster.coat-mask.v1", "whole-hook", "panda/maodie", "skip paint call; base fur fill and outline remain"},
        {"cc.raster.fur-shade.v1", "whole-hook", "retriever", "skip paint call; base fur fill and outline remain"},
        {"cc.raster.leg-shade.v1", "in-paint-call", "silver/devon/longhair", "skip call; no leg depth shadow, rest of paint continues"},
        {"cc.raster.ear-lining.v1", "in-paint-call", "silver/devon/longhair", "skip call; no ear lining, rest of paint continues"},
        {"cc.raster.tail-material.v1", "whole-hook", "silver", "skip tailPaint; tail keeps base fur color"},
        {"cc.vector.canine-paint.v1", "whole-hook", "dog/pug/dachshund", "skip paint call; base fur fill and outline remain"},
    };
    return k;
}

inline bool isImplemented(const std::string& id) {
    for (const auto& e : registry()) if (id == e.id) return true;
    return false;
}

inline bool active(const std::set<std::string>* set, const char* id) {
    return set && set->count(id) != 0;
}

inline bool paint(const cc::AnimalHooks* base, cc::RigEngine& E, cc::DrawSink& g,
                  const cc::Pose& pose, bool hi, const std::set<std::string>* on) {
    const std::string fam = base && base->family() ? base->family() : "";
    if (fam == "calico") {
        if (active(on, "cc.raster.coat-calico.v1")) return base->paint(E, g, pose, hi);
        return true;
    }
    if (fam == "panda" || fam == "maodie") {
        if (active(on, "cc.raster.coat-mask.v1")) return base->paint(E, g, pose, hi);
        return true;
    }
    if (fam == "canine_upstream") {
        if (active(on, "cc.raster.fur-shade.v1")) return base->paint(E, g, pose, hi);
        return true;
    }
    if (fam == "canine") {
        if (active(on, "cc.vector.canine-paint.v1")) return base->paint(E, g, pose, hi);
        return true;
    }
    if (fam == "silver") {
        cc::ncShading(E, g, pose, {{0, 0xFF8C9198u}, {0.46, 0xFFC1C4C7u}, {0.82, 0xFFE6E5E0u}, {1, 0xFFF1EFE9u}});
        cc::ncCheekLight(E, g, cc::ncRgba(248, 245, 233, 0.88), 225, 225, 221);
        if (active(on, "cc.raster.leg-shade.v1")) cc::ncShadeLegs(E, g, 125, 128, 137, 0.31);
        if (active(on, "cc.raster.ear-lining.v1"))
            cc::ncEarLining(E, g, pose, cc::SilverHooks::earCfg(), {0xFFA49494u, 0xFFC6B1ADu}, {0xFFA49494u, 0xFFC6B1ADu});
        return true;
    }
    if (fam == "devon") {
        cc::ncShading(E, g, pose, {{0, 0xFFE1D5C1u}, {0.56, 0xFFF2E9D7u}, {1, 0xFFFAF1E1u}});
        cc::ncShoulderPatch(E, g, 1, 0.26, 0x46404A, 12);
        cc::ncShoulderPatch(E, g, -1, 0.60, 0xC28860, 9);
        cc::ncForeheadPaint(E, g);
        if (active(on, "cc.raster.leg-shade.v1")) cc::ncShadeLegs(E, g, 175, 151, 132, 0.20);
        cc::ncShortCurls(E, g);
        if (active(on, "cc.raster.ear-lining.v1"))
            cc::ncEarLining(E, g, pose, cc::DevonHooks::earCfg(), {0xFFAA7776u, 0xFFDBADA9u}, {0xFFB8897Cu, 0xFFE3B7A6u});
        return true;
    }
    if (fam == "longhair") {
        cc::ncShading(E, g, pose, {{0, 0xFF535963u}, {0.5, 0xFF69717Au}, {1, 0xFF838A93u}});
        const cc::Skeleton& sk = E.sk;
        cc::Proj chest = cc::project(sk.chest), neck = cc::project(sk.neck);
        std::vector<cc::DrawSink::GradStop> stops = {
            {0.0, cc::ncArgb(0x989DA5)}, {0.54, cc::ncRgba(139, 145, 155, 0.72)}, {1.0, cc::ncRgba(139, 145, 155, 0)}};
        g.fillRectRadialFocal(chest.x - 36, chest.y - 36, 72, 72, chest.x, chest.y - 3, neck.x, neck.y + 5, 1, 24, stops);
        cc::ncCheekLight(E, g, cc::ncRgba(155, 161, 169, 0.60), 225, 225, 221);
        if (active(on, "cc.raster.leg-shade.v1")) cc::ncShadeLegs(E, g, 38, 43, 52, 0.34);
        if (active(on, "cc.raster.ear-lining.v1"))
            cc::ncEarLining(E, g, pose, cc::LonghairHooks::earCfg(), {0xFF706673u, 0xFF97838Bu}, {0xFF706673u, 0xFF97838Bu});
        cc::Proj neckLine = cc::project(cc::mix3(sk.chest, sk.neck, 0.4));
        cc::Proj nearSide = cc::project(sk.chest + sk.back * -6);
        for (int i = 0; i < 4; i++) {
            double x = neckLine.x + (i - 1.5) * 5.2, y = neckLine.y + 8 + i * 1.2;
            g.st.cap = 1;
            g.setStroke(i % 2 ? cc::ncRgba(51, 56, 65, 0.27) : cc::ncRgba(192, 198, 204, 0.31));
            g.st.lw = 1.1;
            g.beginPath();
            g.moveTo(x - 3, y - 4);
            g.quadraticCurveTo(x, y + 2, nearSide.x + (i - 1.5) * 5.2, y + 7 + std::sin(i) * 2);
            g.stroke();
        }
        g.setStroke(cc::ncRgba(168, 175, 184, 0.27));
        g.st.lw = 1.05;
        int N = std::min(12, std::max(1, (int)std::lround(sk.tailN)));
        for (int i = 3; i < N; i += 2) {
            cc::Proj a = cc::project(sk.tail[i - 1]), b = cc::project(sk.tail[i + 1]);
            cc::Proj center = cc::project(sk.tail[i]);
            if (E.hq(center.x, center.y, 1 << 5) > center.depth + 5) continue;
            double dx = b.x - a.x, dy = b.y - a.y, length = std::hypot(dx, dy);
            if (length < 3) continue;
            double x = dx / length, y = dy / length;
            for (double side : {-1.0, 1.0}) {
                g.beginPath();
                g.moveTo(center.x - y * side * 3, center.y + x * side * 3);
                g.quadraticCurveTo(center.x + x * 2 - y * side * 5, center.y + y * 2 + x * side * 5,
                                   center.x + x * 5 - y * side * 5.8, center.y + y * 5 + x * side * 5.8);
                g.stroke();
            }
        }
        return true;
    }
    return base ? base->paint(E, g, pose, hi) : false;
}

// Wraps the legacy hook family instance so adapter rendering can turn optional
// capability passes on/off according to the eval draw-command markers.
class FilterHooks final : public cc::AnimalHooks {
public:
    FilterHooks(const cc::AnimalHooks* base, const std::set<std::string>* activeCaps)
        : base_(base), active_(activeCaps) {}
    const char* family() const override { return base_ ? base_->family() : "standard"; }
    uint32_t supports() const override { return base_ ? base_->supports() : 0; }
    void pose(cc::Pose& p, const cc::AnimalSpec& s) const override { if (base_) base_->pose(p, s); }
    bool ears(int side, const cc::Pose::Ear& e, bool hi, const cc::AnimalSpec& s,
              std::vector<cc::HookEar>& out) const override {
        return base_ ? base_->ears(side, e, hi, s, out) : false;
    }
    bool skull(const cc::Pose& p, const cc::AnimalSpec& s,
               std::vector<std::vector<cc::HookSkullLump>>& out) const override {
        return base_ ? base_->skull(p, s, out) : false;
    }
    bool lumps(const cc::Skeleton& sk, const cc::Pose& p, const cc::AnimalSpec& s,
               std::vector<std::vector<cc::HookLump>>& out) const override {
        return base_ ? base_->lumps(sk, p, s, out) : false;
    }
    bool paint(cc::RigEngine& E, cc::DrawSink& g, const cc::Pose& p, bool hi) const override {
        return caps::paint(base_, E, g, p, hi, active_);
    }
    bool faceUnder(cc::RigEngine& E, cc::DrawSink& g, const cc::Pose& p, double F, bool hi) const override {
        return base_ ? base_->faceUnder(E, g, p, F, hi) : false;
    }
    bool face(cc::RigEngine& E, cc::DrawSink& g, const cc::Pose& p, double F, bool hi) const override {
        return base_ ? base_->face(E, g, p, F, hi) : false;
    }
    double tailRadius(double u, const cc::AnimalSpec& s) const override {
        return base_ ? base_->tailRadius(u, s) : -1;
    }
    bool tailShape(cc::Skeleton& sk, const cc::Pose& p, const cc::AnimalSpec& s) const override {
        return base_ ? base_->tailShape(sk, p, s) : false;
    }
    void tailPaint(cc::RigEngine& E, cc::DrawSink& g, const cc::Pose& p) const override {
        if (!base_) return;
        const std::string fam = base_->family() ? base_->family() : "";
        if (fam == "silver" && !active(active_, "cc.raster.tail-material.v1")) return;
        base_->tailPaint(E, g, p);
    }
private:
    const cc::AnimalHooks* base_ = nullptr;
    const std::set<std::string>* active_ = nullptr;
};

} // namespace caps
} // namespace ccpack
