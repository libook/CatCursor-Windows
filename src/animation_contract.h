#pragma once
// Animation contract for every clip kind the Windows runtime can present.
// Adding a clip kind requires an explicit contract entry; the native tests
// fail when a registered kind has no contract, no stable placement envelope,
// or breaks the pointer/top-fence/transition invariants.
#include <cstddef>
#include <cmath>
#include "clips.h"

namespace animation {

// Advance one pose-mixing step toward the target gait pose. All channels are
// linear except root yaw (pose channel 3, see cc::P_ROOT_YAW), which must take
// the shortest angular path so switching direction across the 0/2pi seam does
// not spin the rig the long way around.
inline void advanceGaitPose(double smooth[70], const double target[70], double alpha) {
    for (int i = 0; i < 70; ++i) {
        double d = target[i] - smooth[i];
        if (i == 3) d = std::remainder(d, kFrameTau);
        smooth[i] += d * alpha;
    }
}

enum class ClipRole {
    Unknown, Idle, Locomotion, Push, Rest, Sleep, Wake, Recovery, Gesture, Action, Prop
};

// How the displayed anchor is constrained against the pointer and top fence.
//  - StableEnvelope: target and display use the coat's gait-family convex hull
//    so every frame of the family is legal and the display anchor never jumps
//    with per-frame silhouette changes.
//  - ExactSilhouette: non-gait clips use their own frame silhouette.
//  - Interactive: close-hover interactions (drag, gestures) intentionally skip
//    desktop placement rules.
enum class PlacementClass { StableEnvelope, ExactSilhouette, Interactive };

enum class GaitFamily { None, FollowGait };

struct ClipContract {
    ClipRole role;
    PlacementClass placement;
    GaitFamily family;
    double blendTau;      // 0: cut; otherwise pose-mix time constant in seconds
    const char* name;
};

constexpr ClipContract C(ClipRole r, PlacementClass p, GaitFamily f, double tau, const char* name) {
    return {r, p, f, tau, name};
}

inline constexpr int kClipContractCount = NK_RearRecover2 + 1;
inline constexpr ClipContract kClipContracts[kClipContractCount] = {
    C(ClipRole::Idle,       PlacementClass::StableEnvelope, GaitFamily::FollowGait, .035, "clip.idle"),
    C(ClipRole::Locomotion, PlacementClass::StableEnvelope, GaitFamily::FollowGait, .035, "clip.walk"),
    C(ClipRole::Locomotion, PlacementClass::StableEnvelope, GaitFamily::FollowGait, .035, "clip.run"),
    C(ClipRole::Rest,       PlacementClass::ExactSilhouette, GaitFamily::None, 0, "clip.sit"),
    C(ClipRole::Action,     PlacementClass::ExactSilhouette, GaitFamily::None, 0, "clip.loading"),
    C(ClipRole::Rest,       PlacementClass::ExactSilhouette, GaitFamily::None, 0, "clip.lieDown"),
    C(ClipRole::Sleep,      PlacementClass::ExactSilhouette, GaitFamily::None, 0, "clip.sleep"),
    C(ClipRole::Wake,       PlacementClass::ExactSilhouette, GaitFamily::None, 0, "clip.wake"),
    C(ClipRole::Gesture,    PlacementClass::Interactive, GaitFamily::None, 0, "clip.pawLeft"),
    C(ClipRole::Gesture,    PlacementClass::Interactive, GaitFamily::None, 0, "clip.pawRight"),
    C(ClipRole::Gesture,    PlacementClass::Interactive, GaitFamily::None, 0, "clip.pawBoth"),
    C(ClipRole::Gesture,    PlacementClass::Interactive, GaitFamily::None, 0, "clip.spinFall"),
    C(ClipRole::Gesture,    PlacementClass::Interactive, GaitFamily::None, 0, "clip.purr360"),
    C(ClipRole::Action,     PlacementClass::ExactSilhouette, GaitFamily::None, 0, "clip.stretch"),
    C(ClipRole::Gesture,    PlacementClass::Interactive, GaitFamily::None, 0, "clip.meow"),
    C(ClipRole::Gesture,    PlacementClass::Interactive, GaitFamily::None, 0, "clip.roll"),
    C(ClipRole::Prop,       PlacementClass::Interactive, GaitFamily::None, 0, "clip.ball"),
    C(ClipRole::Prop,       PlacementClass::Interactive, GaitFamily::None, 0, "clip.ballFlip"),

    C(ClipRole::Push,       PlacementClass::Interactive, GaitFamily::None, 0, "nk.pushIdle"),
    C(ClipRole::Idle,       PlacementClass::StableEnvelope, GaitFamily::FollowGait, .035, "nk.idle"),
    C(ClipRole::Locomotion, PlacementClass::StableEnvelope, GaitFamily::FollowGait, .035, "nk.slowWalk"),
    C(ClipRole::Locomotion, PlacementClass::StableEnvelope, GaitFamily::FollowGait, .035, "nk.lastStep"),
    C(ClipRole::Push,       PlacementClass::Interactive, GaitFamily::None, 0, "nk.pushLastStep"),
    C(ClipRole::Push,       PlacementClass::Interactive, GaitFamily::None, 0, "nk.pushSlowWalk"),
    C(ClipRole::Push,       PlacementClass::Interactive, GaitFamily::None, 0, "nk.pushWalk"),
    C(ClipRole::Push,       PlacementClass::Interactive, GaitFamily::None, 0, "nk.pushRun"),
    C(ClipRole::Action,     PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.circle"),
    C(ClipRole::Rest,       PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.sitDown"),
    C(ClipRole::Rest,       PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.sit"),
    C(ClipRole::Rest,       PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.lieDown"),
    C(ClipRole::Rest,       PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.earFlickLeft"),
    C(ClipRole::Rest,       PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.earFlickRight"),
    C(ClipRole::Rest,       PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.doze"),
    C(ClipRole::Sleep,      PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.sleep"),
    C(ClipRole::Sleep,      PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.sleepTurn"),
    C(ClipRole::Sleep,      PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.sleepOnBack"),
    C(ClipRole::Wake,       PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.wake"),
    C(ClipRole::Wake,       PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.wakeFromBack"),
    C(ClipRole::Wake,       PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.wakeRearStretch"),
    C(ClipRole::Gesture,    PlacementClass::Interactive, GaitFamily::None, 0, "nk.roll"),
    C(ClipRole::Gesture,    PlacementClass::Interactive, GaitFamily::None, 0, "nk.spinFall"),
    C(ClipRole::Rest,       PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.prone"),
    C(ClipRole::Rest,       PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.lookLeft"),
    C(ClipRole::Rest,       PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.lookRight"),
    C(ClipRole::Rest,       PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.lowerChin"),
    C(ClipRole::Rest,       PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.chinDown"),
    C(ClipRole::Recovery,   PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.followFromSit"),
    C(ClipRole::Recovery,   PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.followFromProne"),
    C(ClipRole::Recovery,   PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.followFromChinDown"),
    C(ClipRole::Wake,       PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.jumpAfterWake"),
    C(ClipRole::Sleep,      PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.sleep0"),
    C(ClipRole::Sleep,      PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.sleep1"),
    C(ClipRole::Sleep,      PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.sleep2"),
    C(ClipRole::Rest,       PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.turn0"),
    C(ClipRole::Rest,       PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.turn1"),
    C(ClipRole::Rest,       PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.turn2"),
    C(ClipRole::Wake,       PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.wake0"),
    C(ClipRole::Wake,       PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.wake1"),
    C(ClipRole::Wake,       PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.wake2"),
    C(ClipRole::Recovery,   PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.recover0"),
    C(ClipRole::Recovery,   PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.recover1"),
    C(ClipRole::Recovery,   PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.recover2"),
    C(ClipRole::Wake,       PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.stretchRear0"),
    C(ClipRole::Wake,       PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.stretchRear1"),
    C(ClipRole::Wake,       PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.stretchRear2"),
    C(ClipRole::Recovery,   PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.rearRecover0"),
    C(ClipRole::Recovery,   PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.rearRecover1"),
    C(ClipRole::Recovery,   PlacementClass::ExactSilhouette, GaitFamily::None, 0, "nk.rearRecover2"),
};

inline constexpr ClipContract kInvalidContract =
    C(ClipRole::Unknown, PlacementClass::ExactSilhouette, GaitFamily::None, 0, "invalid");
inline constexpr const ClipContract& clipContract(int kind) {
    return (kind < 0 || kind >= kClipContractCount) ? kInvalidContract : kClipContracts[kind];
}
inline constexpr bool isStableGait(int kind) {
    const auto& c = clipContract(kind);
    return c.placement == PlacementClass::StableEnvelope && c.family == GaitFamily::FollowGait;
}
inline constexpr bool isGesture(int kind) {
    return clipContract(kind).role == ClipRole::Gesture;
}

}  // namespace animation