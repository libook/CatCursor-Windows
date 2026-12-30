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
    std::string error;

    void fail(const char* what) {
        if (error.empty()) error = what;
    }

    void onFrame(const Sprite& fb, double x, double y, int) {
        ++frames;
        if (!pet) { fail("missing pet"); return; }
        if (fb.silhouette.empty()) { fail("empty silhouette"); return; }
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
    Checker checker;
    checker.pet = &pet;
    pet.presentCatLayer = [&](const Sprite& fb, double x, double y, int alpha) {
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
        if (std::fabs(checker.highestTop - topFence) > 0.5) {
            std::printf("FAIL coat=%d (%s) skin=%s: top fence not exercised (%.3f vs %.3f)\n",
                        coat, "top-fence", coats[coat].key, checker.highestTop, topFence);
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
        std::printf("PASS coat=%d skin=%s wakeClearance=%.2f\n", coat, coats[coat].key,
                    checker.worstClearance);
    }

    std::printf("PASS all %d skins: pointer clearance and top fence verified\n", kNumCoats);
    return 0;
}