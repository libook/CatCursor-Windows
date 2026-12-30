// Placement regression test: every animal in `coats[]` must keep the pointer
// clearance (~one character) and the screen-top fence on non-interactive
// frames. It loops over kNumCoats, so adding a new animal automatically adds
// it to every scenario; any render path that bypasses `Pet::presentCat()` or
// skips constraints fails the frame-count/geometry checks.
#define NOMINMAX
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <shellscalingapi.h>
#include <objbase.h>
#include <cmath>
#include <cstdio>
#include <string>
#include <vector>
#include "../../src/pet.h"

namespace {

struct Checker {
    Pet* pet = nullptr;
    POINT pointer{};
    int frames = 0;
    double worstClearance = 1e9;
    double highestTop = 1e9;
    double highestEnvelopeTop = 1e9;
    std::string error;
    bool trace = false;
    std::vector<int> traceKind;
    std::vector<double> traceX, traceY, traceBlend, traceLogicX, traceLogicY;
    std::vector<int> traceLocal;
    // Existing scenarios validate placement on every frame; the long settle
    // trace samples geometry every N frames while checking every clip/anchor.
    int geometryStride = 1;

    void fail(const char* what) {
        if (error.empty()) error = what;
    }

    void resetTrace(bool enabled) {
        trace = enabled;
        traceKind.clear();
        traceX.clear();
        traceY.clear();
        traceBlend.clear();
        traceLogicX.clear();
        traceLogicY.clear();
        traceLocal.clear();
    }

    void onFrame(const Sprite& fb, double x, double y, int) {
        ++frames;
        if (!pet) { fail("missing pet"); return; }
        if (fb.silhouette.empty()) { fail("empty silhouette"); return; }
        if (trace) {
            traceKind.push_back(fb.id >> 16);
            traceX.push_back(x);
            traceY.push_back(y);
            traceBlend.push_back(pet->lastPresentBlended ? pet->lastPresentBlend : 0.0);
            traceLogicX.push_back(pet->x);
            traceLogicY.push_back(pet->y);
            traceLocal.push_back(fb.id & 0xFFF);
        }
        if (geometryStride > 1 && (frames - 1) % geometryStride != 0) return;
        const double radius = placement::kPointerClearanceLogicalPx * pet->dpi + 0.5;
        const double minTop = pet->area.top + placement::kTopFenceLogicalPx * pet->dpi;
        double nearest = 1e9;
        for (const auto& q : fb.silhouette.edge) {
            const double d = std::hypot(x + q.x - pointer.x, y + q.y - pointer.y);
            if (d < nearest) nearest = d;
        }
        const double top = y + fb.silhouette.top;
        if (nearest < worstClearance) worstClearance = nearest;
        if (top < highestTop) highestTop = top;
        if (animation::clipContract(pet->lastPresentKind).placement ==
            animation::PlacementClass::StableEnvelope) {
            const auto& env = pet->stableGaitEnvelope(fb.scale);
            if (!env.empty()) {
                const double envTop = y + env.top;
                if (envTop < highestEnvelopeTop) highestEnvelopeTop = envTop;
            }
        }
        // Allow a tiny floating-point tolerance; placement::place works in
        // continuous logical coordinates before Layer::show rounds the anchor.
        if (nearest + 0.05 < radius) {
            char buf[160];
            std::snprintf(buf, sizeof(buf), "pointer clearance %.3f < %.3f", nearest, radius);
            fail(buf);
        }
        if (top + 0.05 < minTop) {
            char buf[160];
            std::snprintf(buf, sizeof(buf), "top fence %.3f < %.3f", top, minTop);
            fail(buf);
        }
    }
};

struct Scenario {
    const char* name = "";
    int calls = 0;
    int frames = 0;
    bool ok = true;
    std::string error;
};

bool isLocomotionClip(int kind) {
    return animation::clipContract(kind).role == animation::ClipRole::Locomotion;
}

double segmentDistance(double px, double py, double ax, double ay, double bx, double by) {
    const double dx = bx - ax, dy = by - ay;
    const double len2 = dx * dx + dy * dy;
    double t = len2 > 1e-12 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0.0;
    t = std::clamp(t, 0.0, 1.0);
    return std::hypot(px - (ax + dx * t), py - (ay + dy * t));
}

bool insideEnvelope(const ccgen::GaitEnvelope& e, double x, double y, double tol) {
    bool inside = false;
    const int n = e.pointCount;
    for (int i = 0, j = n - 1; i < n; j = i++) {
        const double xi = e.points[2 * i], yi = e.points[2 * i + 1];
        const double xj = e.points[2 * j], yj = e.points[2 * j + 1];
        if (((yi > y) != (yj > y)) &&
            (x < (xj - xi) * (y - yi) / (yj - yi) + xi))
            inside = !inside;
    }
    if (inside) return true;
    double best = 1e9;
    for (int i = 0, j = n - 1; i < n; j = i++) {
        best = std::min(best, segmentDistance(x, y,
            e.points[2 * j], e.points[2 * j + 1], e.points[2 * i], e.points[2 * i + 1]));
    }
    return best <= tol;
}

void verifyEnvelopeCoverage(Pet& pet, int coat, std::string& error) {
    const auto* e = ccgen::gaitEnvelopeFor(coat);
    if (!e || e->pointCount < 3 || !e->points) {
        error = "missing gait envelope";
        return;
    }
    if (e->top >= 0) { error = "invalid envelope top"; return; }
    const double kScale = 0.5;
    auto checkClip = [&](int kind, int dirs, int count) {
        if (!error.empty()) return;
        const int dirsToCheck[4] = {0, dirs / 4, dirs / 2, (dirs * 3) / 4};
        const int framesToCheck[3] = {0, count / 2, count - 1};
        for (int d : dirsToCheck) for (int f : framesToCheck) {
            if (d < 0 || d >= dirs || f < 0 || f >= count) continue;
            const Clip c{kind, dirs, count};
            auto sp = pet.supply.sprite(spriteId(coat, c, d * count + f), kScale);
            if (!sp || sp->silhouette.empty()) {
                error = "empty sampled silhouette";
                return;
            }
            for (const auto& q : sp->silhouette.edge) {
                const double nx = q.x / kScale, ny = q.y / kScale;
                if (!insideEnvelope(*e, nx, ny, 1.0)) {
                    char buf[200];
                    std::snprintf(buf, sizeof(buf), "frame outside envelope kind=%d dir=%d frame=%d at %.1f,%.1f",
                                  kind, d, f, nx, ny);
                    error = buf;
                    return;
                }
            }
            if (sp->silhouette.top / kScale < e->top - 1.0) {
                error = "frame silhouette top above envelope";
                return;
            }
        }
    };
    if (supportsRestCycle(coat)) {
        const int kinds[] = {ClipWalk, ClipRun, NK_Idle, NK_SlowWalk, NK_LastStep};
        const auto* table = cc::clipTable();
        for (int kind : kinds) {
            if (kind < 16) {
                checkClip(kind, table[kind].dirs, table[kind].count);
                continue;
            }
            const char* contract = catpack_host::restContract(kind);
            const int dirs = catpack_host::restDirs(kind);
            int count = 0;
            if (!contract || !catpack_host::clipShape(coats[coat].key, contract, dirs, count)) {
                char buf[120];
                std::snprintf(buf, sizeof(buf), "missing rest clip kind %d", kind);
                error = buf;
                return;
            }
            checkClip(kind, dirs, count);
        }
    } else {
        const auto* table = cc::clipTable();
        for (int kind : {ClipIdle, ClipWalk, ClipRun})
            checkClip(kind, table[kind].dirs, table[kind].count);
    }
}

void verifyContracts(Pet& pet) {
    // Every clip kind must declare a contract; adding a kind without one is a
    // build-gate failure even if no current state machine reaches it yet.
    for (int kind = 0; kind < animation::kClipContractCount; ++kind) {
        const auto& c = animation::clipContract(kind);
        if (c.role == animation::ClipRole::Unknown || !c.name || !c.name[0]) {
            std::printf("FAIL clip kind %d has no animation contract\n", kind);
            std::exit(1);
        }
        if (c.family == animation::GaitFamily::FollowGait) {
            if (c.placement != animation::PlacementClass::StableEnvelope || c.blendTau <= 0) {
                std::printf("FAIL gait clip kind %d must use stable envelope + pose mixing\n", kind);
                std::exit(1);
            }
        }
        if (c.placement == animation::PlacementClass::StableEnvelope &&
            c.family != animation::GaitFamily::FollowGait) {
            std::printf("FAIL stable-envelope clip kind %d lacks a gait family\n", kind);
            std::exit(1);
        }
    }
    const int gestureKinds[] = {ClipPawLeft, ClipPawRight, ClipPawBoth, ClipRoll,
                                ClipSpinFall, ClipPurr360, ClipMeow, NK_Roll, NK_SpinFall};
    for (int kind : gestureKinds) {
        Clip c; c.kind = kind;
        if (!Pet::gestureClip(c) || animation::clipContract(kind).placement !=
                                    animation::PlacementClass::Interactive) {
            std::printf("FAIL gesture clip kind %d is not interactive in contract\n", kind);
            std::exit(1);
        }
    }
    const auto* table = cc::clipTable();
    for (int i = 0; i < 16; ++i) {
        if (animation::clipContract(i).role == animation::ClipRole::Unknown) {
            std::printf("FAIL clipTable row %d has no contract\n", i);
            std::exit(1);
        }
        if (table[i].count <= 0 || table[i].dirs <= 0) {
            std::printf("FAIL clipTable row %d has invalid timing\n", i);
            std::exit(1);
        }
    }
    for (int coat = 0; coat < kNumCoats; ++coat) {
        const auto* e = ccgen::gaitEnvelopeFor(coat);
        if (!e || e->pointCount < 3 || !animation::isStableGait(ClipWalk) ||
            animation::gaitEnvelopeSilhouette(coat, 1.0).empty()) {
            std::printf("FAIL coat=%d skin=%s has no gait envelope\n", coat, coats[coat].key);
            std::exit(1);
        }
        if (supportsRestCycle(coat)) {
            for (int kind = NK_PushIdle; kind <= NK_RearRecover2; ++kind) {
                const char* contract = catpack_host::restContract(kind);
                int count = 0;
                if (!contract || !catpack_host::clipShape(coats[coat].key, contract,
                                                          catpack_host::restDirs(kind), count) || count <= 0) continue;
                if (kind < 0 || kind >= animation::kClipContractCount ||
                    animation::clipContract(kind).role == animation::ClipRole::Unknown) {
                    std::printf("FAIL coat=%d rest clip kind %d has no contract\n", coat, kind);
                    std::exit(1);
                }
            }
        }
    }
    // Pose-level gait interpolation needs a raw pose for every frame of every
    // stable-gait clip on every skin; a new animal/clip that cannot supply a
    // pose would silently fall back to a hard cut or broken blend, so fail the
    // build gate here instead.
    {
        auto poseSupply = std::make_unique<SpriteSupply>();
        int restChecked = 0;
        const int legacyGait[] = {ClipIdle, ClipWalk, ClipRun};
        const int nkGait[] = {NK_Idle, NK_SlowWalk, NK_LastStep};
        for (int coat = 0; coat < kNumCoats; ++coat) {
            for (int kind : legacyGait) {
                const auto& ci = table[kind];
                for (int dir = 0; dir < ci.dirs; ++dir) {
                    for (int frame = 0; frame < ci.count; ++frame) {
                        const int id = (kind << 16) | ((coat & 15) << 12) |
                                       ((dir * ci.count + frame) & 0xFFF);
                        double pose[70];
                        if (!poseSupply->gaitPose(id, pose)) {
                            std::printf("FAIL coat=%d skin=%s gait kind %d dir %d frame %d has no pose for mixing\n",
                                        coat, coats[coat].key, kind, dir, frame);
                            std::exit(1);
                        }
                    }
                }
            }
            for (int kind : nkGait) {
                if (!supportsRestCycle(coat)) break;
                const char* contract = catpack_host::restContract(kind);
                const int dirs = catpack_host::restDirs(kind);
                int count = 0;
                if (!contract || !catpack_host::clipShape(coats[coat].key, contract, dirs, count)) continue;
                ++restChecked;
                for (int dir = 0; dir < dirs; ++dir) {
                    for (int frame = 0; frame < count; ++frame) {
                        const int id = (kind << 16) | ((coat & 15) << 12) |
                                       ((dir * count + frame) & 0xFFF);
                        double pose[70];
                        if (!poseSupply->gaitPose(id, pose)) {
                            std::printf("FAIL coat=%d skin=%s rest gait kind %d dir %d frame %d has no pose for mixing\n",
                                        coat, coats[coat].key, kind, dir, frame);
                            std::exit(1);
                        }
                    }
                }
            }
        }
        if (restChecked == 0) {
            std::printf("FAIL no skin supplied rest-cycle gait poses\n");
            std::exit(1);
        }
        // Direction changes across the 0/2pi seam must blend root yaw along the
        // shortest arc (8-direction walk dir 7 -> dir 0 is +45 deg, not -315).
        const auto& wi = table[ClipWalk];
        double pLast[70], p0[70], s[70];
        const int lastDir = wi.dirs - 1;
        const int idLast = (ClipWalk << 16) | ((lastDir * wi.count) & 0xFFF);
        const int id0 = (ClipWalk << 16);
        if (!poseSupply->gaitPose(idLast, pLast) || !poseSupply->gaitPose(id0, p0)) {
            std::printf("FAIL cannot sample gait poses for yaw seam test\n");
            std::exit(1);
        }
        std::memcpy(s, pLast, sizeof(s));
        animation::advanceGaitPose(s, p0, 0.5);
        const double delta = std::remainder(s[3] - pLast[3], kFrameTau);
        if (!(delta > 0.0 && delta < kFrameTau / wi.dirs)) {
            std::printf("FAIL gait pose mixing crossed yaw seam the long way (%.3f rad)\n", delta);
            std::exit(1);
        }
    }
    // gait() may only return contracted locomotion/idle/push kinds.
    Pet g;
    for (int pushing = 0; pushing <= 1; ++pushing) {
        const double speeds[] = {0, stopSpeed * 0.5, stopSpeed + 1, slowWalkSpeed + 1,
                                 walkSpeed + 1, runSpeed + 1};
        for (double v : speeds) {
            const auto& c = animation::clipContract(g.gait(v, pushing != 0).kind);
            if (c.role == animation::ClipRole::Unknown) {
                std::printf("FAIL gait() returned uncontracted kind\n");
                std::exit(1);
            }
            if (!pushing && !animation::isStableGait(g.gait(v, false).kind)) {
                std::printf("FAIL follow gait speed %.1f left stable-envelope family\n", v);
                std::exit(1);
            }
            if (pushing && c.placement != animation::PlacementClass::Interactive) {
                std::printf("FAIL push gait speed %.1f must remain interactive\n", v);
                std::exit(1);
            }
        }
    }
}

// After arrival the state machine must stay stopped: rest-cycle skins must
// render NK_Idle with a stable displayed anchor (no LastStep<->Idle limit
// cycle); legacy skins must not switch back to walk/run clips.
bool verifySettled(const Checker& checker, size_t from, size_t to, bool restCycle,
                   std::string& error) {
    if (to > checker.traceKind.size()) to = checker.traceKind.size();
    if (from >= to) {
        error = "empty settle window";
        return false;
    }
    for (size_t i = from; i < to; ++i) {
        const int kind = checker.traceKind[i];
        if (isLocomotionClip(kind) || (restCycle && kind != NK_Idle)) {
            char buf[160];
            std::snprintf(buf, sizeof(buf), "unstable clip %d at settle frame %zu/%zu",
                          kind, i - from, to - from);
            error = buf;
            return false;
        }
    }
    if (restCycle) {
        double minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
        for (size_t i = from; i < to; ++i) {
            minX = std::min(minX, checker.traceX[i]);
            maxX = std::max(maxX, checker.traceX[i]);
            minY = std::min(minY, checker.traceY[i]);
            maxY = std::max(maxY, checker.traceY[i]);
        }
        const double spread = std::max(maxX - minX, maxY - minY);
        if (spread > 0.2) {
            char buf[160];
            std::snprintf(buf, sizeof(buf), "settle anchor jitter %.3f px", spread);
            error = buf;
            return false;
        }
    }
    return true;
}

void resetPet(Pet& pet, int coat, POINT pointer) {
    pet.coat = coat;
    pet.renderedCoat = -1;
    pet.screen = nullptr;
    pet.area = {};
    pet.dpi = 1.0;
    pet.size = 55; // small size is quick to rasterize and stresses the top fence
    pet.capHz = 60;
    pet.opacity = 100;
    pet.drag = false;
    pet.tightFollow = false;
    pet.x = pet.y = 0;
    pet.last = pointer;
    pet.lastMove = 0;
    pet.action = Clip{};
    pet.duration = 0;
    pet.actionTime = -10;
    pet.wake = -10;
    pet.wakeFull = false;
    pet.restAnchored = false;
    pet.released = -10;
    pet.vx = pet.vy = 0;
    pet.pointerSamples = 0;
    pet.travelSpeed = pet.pushSpeed = pet.pushPhase = 0;
    pet.stoppedAt = pet.restStart = -1;
    pet.followAfter = -10;
    pet.rejoining = pet.slowWakeFollow = pet.fastWakeLaunch = pet.stepIntoFollow = false;
    pet.sleeping = pet.seated = pet.lyingDown = false;
    pet.sleepRoll = 0;
    pet.sleepPoseStart = -1;
    pet.breedAction = Pet::BreedAction::None;
    pet.turns = 0;
    pet.direction = 0;
    pet.lastTurn = -10;
}

void runScenario(Pet& pet, Checker& checker, int coat, const char* name, POINT pointer,
                 double t, double dt, int steps) {
    checker.frames = 0;
    checker.worstClearance = 1e9;
    checker.highestTop = 1e9;
    checker.highestEnvelopeTop = 1e9;
    checker.error.clear();
    checker.pointer = pointer;
    int calls = 0;
    for (int i = 0; i < steps; ++i) {
        checker.pointer = pointer;
        pet.render(pointer, t, dt);
        ++calls;
        if (!checker.error.empty()) break;
        t += dt;
    }
    if (!checker.error.empty()) {
        std::printf("FAIL coat=%d (%s) skin=%s: %s\n", coat, name, coats[coat].key, checker.error.c_str());
        std::exit(1);
    }
    if (checker.frames != calls) {
        std::printf("FAIL coat=%d (%s) skin=%s: rendered path bypassed presentCat (%d/%d frames)\n",
                    coat, name, coats[coat].key, checker.frames, calls);
        std::exit(1);
    }
}

} // namespace

int main() {
    CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    // Interactive gestures stay close to the pointer by design; rest, wake and
    // transition clips must stay under placement rules.
    const int gestureKinds[] = {ClipPawLeft, ClipPawRight, ClipPawBoth, ClipRoll,
                                ClipSpinFall, ClipPurr360, ClipMeow, NK_Roll, NK_SpinFall};
    for (int kind : gestureKinds) {
        Clip c; c.kind = kind;
        if (!Pet::gestureClip(c)) {
            std::printf("FAIL gesture clip kind %d is not classified as interactive\n", kind);
            return 1;
        }
    }
    const int placementKinds[] = {ClipIdle, ClipStretch, NK_Idle, NK_Wake, NK_WakeFromBack,
                                  NK_WakeRearStretch, NK_SitDown, NK_Sit, NK_LieDown, NK_Sleep,
                                  NK_SleepTurn};
    for (int kind : placementKinds) {
        Clip c; c.kind = kind;
        if (Pet::gestureClip(c)) {
            std::printf("FAIL non-gesture clip kind %d was classified as interactive\n", kind);
            return 1;
        }
    }
    Pet pet;
    verifyContracts(pet);
    Checker checker;
    checker.pet = &pet;
    pet.presentCatLayer = [&](const Sprite& fb, double x, double y, int alpha, double) {
        checker.onFrame(fb, x, y, alpha);
    };

    // The test monitor/area is discovered by the first render just like in the
    // app; compute a pointer near the real top edge for the fence scenario.
    MONITORINFO mi{};
    mi.cbSize = sizeof(mi);
    HMONITOR primary = MonitorFromPoint(POINT{0, 0}, MONITOR_DEFAULTTOPRIMARY);
    if (!primary || !GetMonitorInfoW(primary, &mi)) {
        std::printf("FAIL cannot query primary monitor\n");
        return 1;
    }
    const RECT mon = mi.rcMonitor;
    const POINT center{(mon.left + mon.right) / 2, (mon.top + mon.bottom) / 2};
    const POINT nearTop{center.x, mon.top + 4};

    for (int coat = 0; coat < kNumCoats; ++coat) {
        // 1) Following: move the pointer gently and verify every displayed
        //    frame keeps both the pointer circle and the top fence.
        resetPet(pet, coat, center);
        POINT p = center;
        double t = 0;
        const double dt = 1.0 / 30.0;
        checker.frames = 0;
        checker.worstClearance = 1e9;
        checker.highestTop = 1e9;
        checker.highestEnvelopeTop = 1e9;
        checker.error.clear();
        checker.pointer = p;
        int calls = 0;
        for (int i = 0; i < 14; ++i) {
            p = POINT{center.x + i * 6, center.y + (i % 3) * 2};
            checker.pointer = p;
            pet.render(p, t, dt);
            ++calls;
            if (!checker.error.empty()) break;
            t += dt;
        }
        if (!checker.error.empty() || checker.frames != calls) {
            std::printf("FAIL coat=%d (%s) skin=%s: %s\n", coat, "follow", coats[coat].key,
                        checker.error.empty() ? "presentCat bypassed" : checker.error.c_str());
            return 1;
        }

        // 2) Top fence: pointer near the screen top must push the silhouette
        //    below area.top + 44*dpi (not just clamp the anchor).
        resetPet(pet, coat, nearTop);
        runScenario(pet, checker, coat, "top-fence", nearTop, 0, dt, 6);
        const double topFence = pet.area.top + placement::kTopFenceLogicalPx * pet.dpi;
        if (std::fabs(checker.highestEnvelopeTop - topFence) > 0.5 ||
            checker.highestTop + 0.05 < topFence) {
            std::printf("FAIL coat=%d (%s) skin=%s: top fence not exercised (env %.3f actual %.3f vs %.3f)\n",
                        coat, "top-fence", coats[coat].key, checker.highestEnvelopeTop,
                        checker.highestTop, topFence);
            return 1;
        }

        // 3) Rest + wake: settle the follow position, jump the clock past the rest
//    threshold, advance into the rest clip, then nudge the pointer to trigger
//    waking; every rest and wake frame must also go through placement.
        resetPet(pet, coat, center);
        checker.pointer = center;
        checker.frames = 0;
        checker.worstClearance = 1e9;
        checker.highestTop = 1e9;
        checker.highestEnvelopeTop = 1e9;
        checker.error.clear();
        int restCalls = 0;
        bool sawRest = false;
        auto restFrame = [&](double t) {
            checker.pointer = center;
            const double hz = pet.render(center, t, 0.1);
            if (pet.seated || pet.lyingDown || pet.restStart >= 0 || pet.sleeping || hz == 0.0)
                sawRest = true;
            ++restCalls;
        };
        // Settle the follow target and decay displayed travelSpeed.
        for (int i = 0; i < 6; ++i) restFrame(i * 0.1);
        // Jump over the quiet threshold (8.1 s covers both legacy sleep at 8.0 s
        // and rest-cycle rest at 5 s), then advance through the approach/sit.
        for (int i = 0; i <= 21; ++i) restFrame(8.1 + i * 0.1);
        if (!checker.error.empty() || checker.frames != restCalls || !sawRest) {
            std::printf("FAIL coat=%d (%s) skin=%s: %s\n", coat, "rest", coats[coat].key,
                        !checker.error.empty() ? checker.error.c_str()
                        : (!sawRest ? "rest/sleep state was never reached" : "presentCat bypassed"));
            return 1;
        }
        POINT wakePointer{center.x + 20, center.y};
        checker.pointer = wakePointer;
        checker.frames = 0;
        checker.worstClearance = 1e9;
        checker.highestTop = 1e9;
        checker.highestEnvelopeTop = 1e9;
        checker.error.clear();
        bool sawWake = false;
        for (int i = 0; i < 10; ++i) {
            checker.pointer = wakePointer;
            pet.render(wakePointer, 10.3 + i * 0.1, 0.1);
            if (pet.wake >= 0 || pet.rejoining || pet.breedAction != Pet::BreedAction::None)
                sawWake = true;
            if (!checker.error.empty()) break;
        }
        if (!checker.error.empty() || checker.frames != 10 || !sawWake) {
            std::printf("FAIL coat=%d (%s) skin=%s: %s\n", coat, "wake", coats[coat].key,
                        !checker.error.empty() ? checker.error.c_str()
                        : (!sawWake ? "wake path was never entered" : "presentCat bypassed"));
            return 1;
        }

        // 4) Settle stability: after the cat arrives, it must stay idle with a
        //    stable displayed anchor (the LastStep/Idle placement feedback
        //    loop used to toggle every few frames). Check both stationary from
        //    start and moving to a new pointer location, at the default size.
        const bool restCycle = supportsRestCycle(coat);
        const double settleDt = 1.0 / 30.0;
        const int stationaryFrames = restCycle ? 135 : 90;
        const size_t settleFrom = restCycle ? 100u : 50u;
        checker.geometryStride = 10;
        resetPet(pet, coat, center);
        pet.size = 78;
        pet.angle = -pi / 4; // match the runtime's fresh-cat default orientation
        checker.resetTrace(true);
        checker.frames = 0;
        checker.error.clear();
        double settleTime = 0;
        int settleCalls = 0;
        for (int i = 0; i < stationaryFrames; ++i) {
            checker.pointer = center;
            pet.render(center, settleTime, settleDt);
            ++settleCalls;
            settleTime += settleDt;
            if (!checker.error.empty()) break;
        }
        std::string settleError;
        if (!checker.error.empty() || checker.frames != settleCalls) {
            std::printf("FAIL coat=%d (%s) skin=%s: %s\n", coat, "stationary-settle",
                        coats[coat].key,
                        !checker.error.empty() ? checker.error.c_str() : "presentCat bypassed");
            return 1;
        }
        if (!verifySettled(checker, settleFrom, size_t(stationaryFrames), restCycle,
                           settleError)) {
            std::printf("FAIL coat=%d (%s) skin=%s: %s\n", coat, "stationary-settle",
                        coats[coat].key, settleError.c_str());
            return 1;
        }

        resetPet(pet, coat, center);
        pet.size = 78;
        pet.angle = -pi / 4;
        checker.resetTrace(true);
        checker.frames = 0;
        checker.error.clear();
        settleTime = 0;
        settleCalls = 0;
        auto feed = [&](POINT q) {
            checker.pointer = q;
            pet.render(q, settleTime, settleDt);
            ++settleCalls;
            settleTime += settleDt;
        };
        for (int i = 0; i < 10 && checker.error.empty(); ++i) feed(center);
        const POINT moved{center.x, center.y - 80};
        for (int i = 0; i < 15 && checker.error.empty(); ++i) feed(moved);
        const size_t holdStart = checker.traceKind.size();
        const int holdFrames = restCycle ? 30 : 20;
        for (int i = 0; i < holdFrames && checker.error.empty(); ++i) feed(moved);
        if (!checker.error.empty() || checker.frames != settleCalls) {
            std::printf("FAIL coat=%d (%s) skin=%s: %s\n", coat, "move-settle",
                        coats[coat].key,
                        !checker.error.empty() ? checker.error.c_str() : "presentCat bypassed");
            return 1;
        }
        if (!verifySettled(checker, holdStart + 8, checker.traceKind.size(), restCycle,
                           settleError)) {
            std::printf("FAIL coat=%d (%s) skin=%s: %s\n", coat, "move-settle",
                        coats[coat].key, settleError.c_str());
            return 1;
        }
        checker.resetTrace(false);

        // 5) Smooth move then stop at 60 FPS: displayed anchor must advance
        //    monotonically (no step-forward-then-retract), never hide logical
        //    travel, blend every stable-gait switch continuously, and settle
        //    to Idle within 8 frames of visible motion ending.
        resetPet(pet, coat, center);
        pet.size = 78;
        pet.angle = -pi / 4;
        checker.geometryStride = 1;
        checker.resetTrace(true);
        checker.frames = 0;
        checker.error.clear();
        const double smoothDt = 1.0 / 60.0;
        double smoothTime = 0;
        int smoothCalls = 0;
        auto feedSmooth = [&](POINT q) {
            checker.pointer = q;
            pet.render(q, smoothTime, smoothDt);
            ++smoothCalls;
            smoothTime += smoothDt;
        };
        for (int i = 0; i < 30 && checker.error.empty(); ++i) feedSmooth(center);
        POINT q{center.x, center.y};
        for (int i = 0; i < 30 && checker.error.empty(); ++i) {
            q = POINT{center.x - (i + 1) * 5, center.y};
            feedSmooth(q);
        }
        const size_t stopStart = checker.traceKind.size();
        const int smoothHold = restCycle ? 40 : 21;
        for (int i = 0; i < smoothHold && checker.error.empty(); ++i) feedSmooth(q);
        if (!checker.error.empty() || checker.frames != smoothCalls) {
            std::printf("FAIL coat=%d (%s) skin=%s: %s\n", coat, "smooth-stop",
                        coats[coat].key,
                        !checker.error.empty() ? checker.error.c_str() : "presentCat bypassed");
            return 1;
        }
        const size_t ntraces = checker.traceKind.size();
        if (stopStart < 1 || ntraces < stopStart + size_t(smoothHold)) {
            std::printf("FAIL coat=%d (smooth-stop): incomplete trace\n", coat);
            return 1;
        }
        double prevX = checker.traceX[stopStart - 1];
        for (size_t i = stopStart; i < ntraces; ++i) {
            if (checker.traceX[i] > prevX + 0.08) {
                std::printf("FAIL coat=%d (%s) skin=%s: display anchor backtracked %.3f->%.3f at stop frame %zu\n",
                            coat, "smooth-stop", coats[coat].key, prevX, checker.traceX[i], i - stopStart);
                return 1;
            }
            prevX = checker.traceX[i];
        }
        int firstIdle = -1;
        for (size_t i = stopStart; i < ntraces; ++i) {
            const bool idle = restCycle ? checker.traceKind[i] == NK_Idle
                                        : checker.traceKind[i] == ClipIdle;
            if (idle) { firstIdle = int(i); break; }
        }
        if (firstIdle < 0) {
            std::printf("FAIL coat=%d (%s) skin=%s: never entered idle after stop\n",
                        coat, "smooth-stop", coats[coat].key);
            return 1;
        }
        for (size_t i = size_t(firstIdle); i < ntraces; ++i) {
            const bool idle = restCycle ? checker.traceKind[i] == NK_Idle
                                        : checker.traceKind[i] == ClipIdle;
            if (!idle) {
                std::printf("FAIL coat=%d (%s) skin=%s: left idle at frame %zu after stop (kind=%d, firstIdle=%d)\n",
                            coat, "smooth-stop", coats[coat].key, i - stopStart,
                            checker.traceKind[i], firstIdle);
                return 1;
            }
        }
        for (size_t i = size_t(firstIdle); i < ntraces; ++i) {
            const double hidden = std::hypot(checker.traceX[i] - checker.traceLogicX[i],
                                             checker.traceY[i] - checker.traceLogicY[i]);
            if (hidden > 0.1) {
                std::printf("FAIL coat=%d (%s) skin=%s: hidden display displacement %.3f px after stop\n",
                            coat, "smooth-stop", coats[coat].key, hidden);
                return 1;
            }
        }
        int stoppedAtFrame = -1;
        for (size_t i = stopStart + 2; i + 1 < ntraces; ++i) {
            const double d0 = std::hypot(checker.traceX[i] - checker.traceX[i - 1],
                                         checker.traceY[i] - checker.traceY[i - 1]);
            const double d1 = std::hypot(checker.traceX[i + 1] - checker.traceX[i],
                                         checker.traceY[i + 1] - checker.traceY[i]);
            if (d0 < 0.15 && d1 < 0.15) { stoppedAtFrame = int(i); break; }
        }
        if (stoppedAtFrame < 0 || firstIdle > stoppedAtFrame + 8) {
            std::printf("FAIL coat=%d (%s) skin=%s: stride-in-place after visible stop (idle %d, stopped %d)\n",
                        coat, "smooth-stop", coats[coat].key, firstIdle, stoppedAtFrame);
            return 1;
        }
        int gaitTransitions = 0;
        for (size_t i = stopStart; i < ntraces; ++i) {
            const int prev = checker.traceKind[i - 1], cur = checker.traceKind[i];
            if (prev == cur) continue;
            if (!animation::isStableGait(prev) || !animation::isStableGait(cur)) continue;
            ++gaitTransitions;
            if (!(checker.traceBlend[i] > 0.0 && checker.traceBlend[i] < 1.0)) {
                std::printf("FAIL coat=%d (%s) skin=%s: gait switch %d->%d bypassed pose mixer\n",
                            coat, "smooth-stop", coats[coat].key, prev, cur);
                return 1;
            }
            // Transition frames must be vector rasters of the interpolated
            // pose (synthetic local id >= 0x800), not a raw target frame or a
            // pixel composite of two sprites (which caused ghost limbs/trails).
            if (checker.traceLocal[i] < 0x800) {
                std::printf("FAIL coat=%d (%s) skin=%s: gait switch %d->%d mixed flag but presented raw frame\n",
                            coat, "smooth-stop", coats[coat].key, prev, cur);
                return 1;
            }
            if (i + 1 < ntraces && !(checker.traceBlend[i + 1] > 0.0)) {
                std::printf("FAIL coat=%d (%s) skin=%s: pose mix snapped off after switch %d->%d\n",
                            coat, "smooth-stop", coats[coat].key, prev, cur);
                return 1;
            }
        }
        if (gaitTransitions < (restCycle ? 2 : 1)) {
            std::printf("FAIL coat=%d (%s) skin=%s: gait transition/pose mix path not exercised (%d)\n",
                        coat, "smooth-stop", coats[coat].key, gaitTransitions);
            return 1;
        }
        // Smoothing must terminate so normal cached frame presentation resumes.
        if (checker.traceBlend.back() > 0.0 || checker.traceLocal.back() >= 0x800) {
            std::printf("FAIL coat=%d (%s) skin=%s: pose mixer never returned to cached frames (last mix %.3f local 0x%x, tail kinds",
                        coat, "smooth-stop", coats[coat].key, checker.traceBlend.back(), checker.traceLocal.back());
            for (size_t j = ntraces > 12 ? ntraces - 12 : 0; j < ntraces; ++j)
                std::printf(" %d/%.2f/%03x", checker.traceKind[j], checker.traceBlend[j], checker.traceLocal[j]);
            std::printf(")\n");
            return 1;
        }
        // 6) Envelope coverage: sampled frames of every gait-family clip must
        //    stay inside the generated stable collision hull for this coat.
        std::string envError;
        verifyEnvelopeCoverage(pet, coat, envError);
        if (!envError.empty()) {
            std::printf("FAIL coat=%d (%s) skin=%s: %s\n", coat, "envelope", coats[coat].key,
                        envError.c_str());
            return 1;
        }
        checker.resetTrace(false);
        checker.geometryStride = 1;

        std::printf("PASS coat=%d skin=%s wakeClearance=%.2f\n", coat, coats[coat].key,
                    checker.worstClearance);
    }

    std::printf("PASS all %d skins: pointer clearance and top fence verified\n", kNumCoats);
    return 0;
}