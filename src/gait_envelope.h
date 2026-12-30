#pragma once
// Runtime view of the generated gait-family stable collision envelopes.
// The generated hull is sampled along its edges because the placement routine
// checks boundary points: a circle can touch a hull edge between two vertices,
// so vertices alone would under-estimate the required clearance.
#include <cmath>
#include <vector>
#include "placement.h"
#include "rig/gait_envelope_gen.h"

namespace animation {

inline placement::Silhouette gaitEnvelopeSilhouette(int coat, double spriteScale) {
    placement::Silhouette out;
    const auto* e = ccgen::gaitEnvelopeFor(coat);
    if (!e || e->pointCount < 3 || !e->points) return out;
    // The envelope was baked from scale=0.5 raster silhouettes. Inflation by a
    // few normalized units covers pixel-grid quantization between that bake
    // scale and arbitrary runtime scales (plus anti-aliased boundary pixels),
    // so the hull remains a conservative superset at every display size.
    constexpr float kQuantizationMargin = 4.0f;
    out.top = float((e->top - kQuantizationMargin) * spriteScale);
    // Normalized header coordinates use scale=1.0; sample every ~1 unit along
    // each hull edge so intermediate edge clearance is constrained too.
    for (int i = 0; i < e->pointCount; ++i) {
        const float x0 = e->points[2 * i], y0 = e->points[2 * i + 1];
        const int j = (i + 1) % e->pointCount;
        const float x1 = e->points[2 * j], y1 = e->points[2 * j + 1];
        const float dx = x1 - x0, dy = y1 - y0;
        const double len = std::hypot(dx, dy);
        const int steps = std::max(1, int(std::ceil(len)));
        for (int k = 0; k < steps; ++k) {
            const float t = float(k) / float(steps);
            const float px = x0 + dx * t, py = y0 + dy * t;
            const double r = std::hypot(px, py);
            const float grow = r > 1e-3 ? float((r + kQuantizationMargin) / r) : 1.0f;
            out.edge.push_back({px * grow * float(spriteScale),
                                py * grow * float(spriteScale)});
        }
    }
    return out;
}

}  // namespace animation