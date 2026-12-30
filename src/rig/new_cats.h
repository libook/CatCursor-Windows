// Hook adapters for the three additional coats: silver shaded, Devon Rex calico
// and blue-gray British Longhair (from Resources/upstream/cat_models.cjs).
#pragma once
#include <cmath>
#include <vector>

namespace cc {

inline uint32_t ncArgb(uint32_t rgb) { return 0xFF000000u | (rgb & 0xFFFFFFu); }
inline uint32_t ncRgba(int r, int g, int b, double a) { return DrawSink::rgba(r, g, b, a); }

// ---- shared geometric helpers ----
inline void ncProportions(Pose& p, double width, double length, double legHeight, double reach,
                          double headPitch, double stanceW, double legFL, double legFR,
                          double legBL, double legBR) {
    const Pose original = p;
    auto scaleJoint = [&](auto& joint) {
        joint.x *= width;
        joint.z *= length;
        joint.y += legHeight * clamp((joint.y - 9.0) / 20.0);
    };
    scaleJoint(p.pelvis); scaleJoint(p.chest); scaleJoint(p.head);
    double upright = clamp((std::min(original.pelvis.y, original.chest.y) - 18.0) / 9.0);
    struct LRef { Pose::Leg* leg; double dz; };
    LRef legs[4] = {{&p.legFL, legFL}, {&p.legFR, legFR}, {&p.legBL, legBL}, {&p.legBR, legBR}};
    for (auto& l : legs) {
        l.leg->x *= width; l.leg->y *= reach; l.leg->z *= length;
        l.leg->x *= 1 + (stanceW - 1) * upright;
        l.leg->z += l.dz * upright;
    }
    p.head.pitch += headPitch;
}

struct NCEarConfig { double baseX, tipX, baseY, height, width, roundness, inner, sweep, cup; };
inline std::vector<HookEar> ncEars(const NCEarConfig& C, double side, const Pose::Ear& pose) {
    const int count = 17;
    std::vector<HookEar> out;
    out.reserve(count);
    double spread = pose.splay, pitch = pose.pitch;
    for (int i = 0; i < count; i++) {
        double u = i / (double)(count - 1);
        double x = C.tipX + (C.baseX - C.tipX) * u - C.sweep * std::sin(PI * u);
        double length = C.height * (1 - u);
        HookEar e;
        e.x = side * (x + length * std::sin(spread));
        e.y = C.baseY + length * std::cos(spread) * std::cos(pitch);
        e.z = -2 + length * std::sin(pitch) + C.inner * (1 - u) + C.cup * std::sin(PI * u);
        e.hw = C.roundness + C.width * std::sin(PI * u * 0.72);
        e.hh = std::max(1.5, C.height / 15.0) + u * 0.4;
        e.th = 1.4 + u * 3.6;
        e.a = pitch;
        e.b = side * spread;
        out.push_back(e);
    }
    return out;
}

inline void ncShading(RigEngine& E, DrawSink& g, const Pose& Q_, std::vector<std::pair<double, uint32_t>> colors) {
    const Skeleton& sk = E.sk;
    Proj upper = project(sk.spine + sk.back * 21.0);
    Proj lower = project(sk.spine + sk.back * -20.0);
    if (std::hypot(upper.x - lower.x, upper.y - lower.y) < 1) return;
    std::vector<DrawSink::GradStop> stops;
    for (auto& c : colors) stops.push_back({c.first, c.second});
    double a = g.st.alpha;
    g.st.alpha = 1;
    g.fillRectLinear(-260, -260, 520, 520, upper.x, upper.y, lower.x, lower.y, stops);
    g.st.alpha = a;
}

inline void ncCheekLight(RigEngine& E, DrawSink& g, uint32_t color, int er, int eg, int eb) {
    const Skeleton& sk = E.sk;
    Proj brow = project(sk.hp(0, 16, 9));
    Proj cheek = project(sk.hp(0, -10, 14));
    double radius = std::max(7.0, std::hypot(cheek.x - brow.x, cheek.y - brow.y));
    std::vector<DrawSink::GradStop> stops = {{0.0, color}, {1.0, ncRgba(er, eg, eb, 0)}};
    double a = g.st.alpha;
    g.fillRectRadial(cheek.x - radius, cheek.y - radius, 2 * radius, 2 * radius,
                     cheek.x, cheek.y, 0, radius, stops);
    g.st.alpha = a;
}

inline void ncShadeLegs(RigEngine& E, DrawSink& g, int cr, int cg, int cb, double strength) {
    const Skeleton& sk = E.sk;
    const LegNode* legs[4] = {&sk.legFL, &sk.legFR, &sk.legBL, &sk.legBR};
    struct Foot { int mask; Proj hip, foot, toe; double dx, dy, inv, shadow = 0; };
    Foot feet[4];
    double minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
    for (int i = 0; i < 4; i++) {
        Foot& f = feet[i];
        f.mask = 1 << (i + 1);
        f.hip = project(legs[i]->hip); f.foot = project(legs[i]->foot); f.toe = project(legs[i]->toe);
        f.dx = f.foot.x - f.hip.x; f.dy = f.foot.y - f.hip.y;
        f.inv = 1.0 / std::max(1.0, f.dx * f.dx + f.dy * f.dy);
        minX = std::min({minX, f.hip.x, f.toe.x, f.foot.x});
        maxX = std::max({maxX, f.hip.x, f.toe.x, f.foot.x});
        minY = std::min({minY, f.hip.y, f.foot.y});
        maxY = std::max({maxY, f.hip.y, f.foot.y});
    }
    int x0 = (int)std::floor(minX - 16), y0 = (int)std::floor(minY - 10);
    int w = (int)std::ceil(maxX + 16) - x0, h = (int)std::ceil(maxY + 10) - y0;
    if (w <= 0 || h <= 0 || w > 1024 || h > 1024) return;
    double nearFront = std::max(feet[0].foot.depth, feet[1].foot.depth);
    double nearBack = std::max(feet[2].foot.depth, feet[3].foot.depth);
    for (int i = 0; i < 4; i++) {
        double nearD = feet[i].mask < 8 ? nearFront : nearBack;
        feet[i].shadow = strength * ss(nearD - feet[i].foot.depth, 2, 14);
    }
    int W = 2 * w, H = 2 * h;
    std::vector<uint8_t> alpha((size_t)W * H, 0);
    for (int row = 0; row < H; row++) for (int col = 0; col < W; col++) {
        double px = x0 + (col + 0.5) / 2.0, py = y0 + (row + 0.5) / 2.0;
        double bodyDepth = E.hq(px, py, 30);
        double closest = bodyDepth, behind = -1e9;
        int covering = -1;
        for (int i = 0; i < 4; i++) {
            double depth = E.hq(px, py, 511 ^ feet[i].mask);
            if (depth > closest) { behind = closest; closest = depth; covering = i; }
            else if (depth > behind) behind = depth;
        }
        if (covering < 0) continue;
        const Foot& f = feet[covering];
        double along = ((px - f.hip.x) * f.dx + (py - f.hip.y) * f.dy) * f.inv;
        double visibility = ss(closest - behind, 0, 7);
        double shadow = ss(along, 0.08, 0.85) * f.shadow * visibility;
        alpha[(size_t)row * W + col] = (uint8_t)std::lround(shadow * 255.0);
    }
    std::vector<uint32_t> pixels((size_t)W * H, 0);
    for (int row = 1; row < H - 1; row++) for (int col = 1; col < W - 1; col++) {
        size_t i = (size_t)row * W + col;
        int sum = alpha[i] * 4 + alpha[i - 1] + alpha[i + 1] + alpha[i - W] + alpha[i + W];
        int a = (int)std::lround(sum / 8.0);
        pixels[i] = ((uint32_t)a << 24) | ((uint32_t)cr << 16) | ((uint32_t)cg << 8) | (uint32_t)cb;
    }
    g.drawImageRGBA(pixels, W, H, x0, y0, w, h);
}

inline Vec3 ncBezier(Vec3 a, Vec3 b, Vec3 c, double t) {
    double k = 1 - t;
    return a * (k * k) + b * (2 * k * t) + c * (t * t);
}

inline void ncEarLining(RigEngine& E, DrawSink& g, const Pose& pose,
                        const NCEarConfig& geom,
                        std::pair<uint32_t, uint32_t> c0, std::pair<uint32_t, uint32_t> c1) {
    const Skeleton& sk = E.sk;
    Vec3 localX{1, 0, 0}, localZ{0, 0, 1};
    struct EarRef { int side; int part; const Pose::Ear* pe; std::pair<uint32_t, uint32_t> colors; };
    EarRef ears[2] = {{1, 7, &pose.earL, c0}, {-1, 8, &pose.earR, c1}};
    for (const auto& ear : ears) {
        double pitch = ear.pe->pitch;
        Vec3 frontNormal = rotAxis(localZ, localX, pitch);
        Vec3 nsum = sk.hy * frontNormal.y + sk.hz * frontNormal.z;
        double facing = project(norm3(nsum)).depth;
        if (facing <= 0.12) continue;
        auto profile = ncEars(geom, ear.side, *ear.pe);
        auto point = [&](double fraction, double width) -> Proj {
            int idx = (int)std::lround(fraction * (profile.size() - 1));
            const HookEar& e = profile[idx];
            Vec3 offset = rotAxis(Vec3{width * e.hw, 0, 0} + frontNormal * (e.th * 0.66), localZ, e.b);
            return project(sk.hp(e.x + offset.x, e.y + offset.y, e.z + offset.z));
        };
        Proj tip = point(0.17, 0), bowl = point(0.68, 0);
        Proj left = point(0.50, -0.75), right = point(0.50, 0.75);
        Proj lowerLeft = point(0.68, -0.70), lowerRight = point(0.68, 0.70);
        Proj outline[6] = {tip, bowl, left, right, lowerLeft, lowerRight};
        double minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
        for (const auto& p : outline) {
            minX = std::min(minX, p.x); maxX = std::max(maxX, p.x);
            minY = std::min(minY, p.y); maxY = std::max(maxY, p.y);
        }
        int x0 = (int)std::floor(minX) - 1, y0 = (int)std::floor(minY) - 1;
        int w = (int)std::ceil(maxX) + 1 - x0, h = (int)std::ceil(maxY) + 1 - y0;
        if (w <= 0 || h <= 0 || w > 512 || h > 512) continue;
        // Flatten the Canvas quadratic path into a polygon in original coordinates.
        auto flatten = [&](Proj start, Proj ctl, Proj end, std::vector<std::pair<double,double>>& poly) {
            Proj p0 = start;
            for (int k = 1; k <= 16; k++) {
                double t = k / 16.0;
                double u = 1 - t;
                double x = u*u*p0.x + 2*u*t*ctl.x + t*t*end.x;
                double y = u*u*p0.y + 2*u*t*ctl.y + t*t*end.y;
                poly.push_back({x, y});
            }
        };
        std::vector<std::pair<double,double>> poly;
        poly.push_back({tip.x, tip.y});
        flatten(tip, left, lowerLeft, poly);
        flatten(lowerLeft, Proj{bowl.x, bowl.y + 1, 0}, lowerRight, poly);
        flatten(lowerRight, right, tip, poly);
        auto inside = [&](double px, double py) {
            bool in = false;
            size_t n = poly.size();
            for (size_t i = 0, j = n - 1; i < n; j = i++) {
                double xi = poly[i].first, yi = poly[i].second, xj = poly[j].first, yj = poly[j].second;
                bool hit = ((yi > py) != (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi);
                if (hit) in = !in;
            }
            return in;
        };
        double gx = tip.x - bowl.x, gy = tip.y - bowl.y;
        double gden = gx * gx + gy * gy;
        int W = 2 * w, H = 2 * h;
        int mask = 1 << ear.part;
        double opacity = ss(facing, 0.12, 0.58);
        std::vector<uint32_t> pixels((size_t)W * H, 0);
        for (int row = 0; row < H; row++) for (int col = 0; col < W; col++) {
            double px = x0 + (col + 0.5) / 2.0, py = y0 + (row + 0.5) / 2.0;
            int cov = 0;
            for (int sy = 0; sy < 2; sy++) for (int sx = 0; sx < 2; sx++) {
                double qx = x0 + (col + 0.5 + (sx - 0.5) * 0.5) / 2.0;
                double qy = y0 + (row + 0.5 + (sy - 0.5) * 0.5) / 2.0;
                if (inside(qx, qy)) cov++;
            }
            if (!cov) continue;
            double t = gden > 1e-9 ? clamp(((px - bowl.x) * gx + (py - bowl.y) * gy) / gden) : 0;
            auto mixc = [&](int shift) {
                double ca = (double)((ear.colors.first >> shift) & 255);
                double cb = (double)((ear.colors.second >> shift) & 255);
                return std::lround(lerp(ca, cb, t));
            };
            double surface = E.hq(px, py, 511 ^ mask);
            double occluder = E.hq(px, py, mask);
            double vis = opacity * ss(surface - occluder, 0, 2.5);
            double a = (cov / 4.0) * vis;
            if (a <= 0) continue;
            uint32_t argb = ((uint32_t)std::lround(clamp(a) * 255) << 24)
                          | ((uint32_t)mixc(16) << 16) | ((uint32_t)mixc(8) << 8) | (uint32_t)mixc(0);
            pixels[(size_t)row * W + col] = argb;
        }
        g.drawImageRGBA(pixels, W, H, x0, y0, w, h);
    }
}

inline void ncForeheadPaint(RigEngine& E, DrawSink& g) {
    const int width = 26, height = 18;
    struct Cell { std::array<Surfel, 4> pts; bool dark; };
    std::vector<Cell> cells;
    auto coord = [&](double x, double y, double& az, double& el) {
        az = -2.7 + x * 5.4 / width;
        el = -0.38 + y * 1.91 / height;
    };
    for (int row = 0; row < height; row++) for (int col = 0; col < width; col++) {
        double az, el; coord(col + 0.5, row + 0.5, az, el);
        double irregular = 0.06 * std::sin(el * 13) + 0.04 * std::cos(az * 11);
        auto sq = [](double v) { return v * v; };
        bool darkEye = sq((az - 0.61) / 0.43) + sq((el - 0.25) / 0.48) < 1 + irregular;
        bool darkTemple = sq((az - 1.02) / 0.65) + sq((el - 0.70) / 0.68) < 1 + irregular;
        bool warmCrown = sq((az + 0.70) / 0.77) + sq((el - 0.87) / 0.62) < 1 + irregular;
        bool backCap = el > 0.78 + 0.14 * std::cos(az * 2) && std::fabs(az) > 1.39;
        bool dark = darkEye || darkTemple;
        if (!dark && !warmCrown && !backCap) continue;
        static const double corners[4][2] = {{0,0},{1,0},{1,1},{0,1}};
        Cell cell; cell.dark = dark; bool ok = true;
        for (int k = 0; k < 4; k++) {
            double a2, e2;
            coord(col + 0.5 + (corners[k][0] - 0.5) * 1.12,
                  row + 0.5 + (corners[k][1] - 0.5) * 1.12, a2, e2);
            FaceSampler at = makeSampler(E, a2, e2);
            Surfel s = at(0, 0);
            if (!s.ok) { ok = false; break; }
            cell.pts[k] = s;
        }
        if (ok) cells.push_back(cell);
    }
    for (int pass = 0; pass < 2; pass++) {
        bool wantDark = pass == 1;
        bool any = false;
        g.beginPath();
        for (const auto& cell : cells) {
            if (cell.dark != wantDark) continue;
            any = true;
            for (int k = 0; k < 4; k++) {
                if (k) g.lineTo(cell.pts[k].u, cell.pts[k].v);
                else g.moveTo(cell.pts[k].u, cell.pts[k].v);
            }
            g.closePath();
        }
        if (!any) continue;
        g.setFill(ncArgb(wantDark ? 0x52454B : 0xBA9578));
        g.fill();
    }
}

inline void ncTailPaint(RigEngine& E, DrawSink& g) {
    const Skeleton& sk = E.sk;
    int N = std::min(12, std::max(1, (int)std::lround(E.spec.tailN)));
    struct Pt { Proj p; double radius; };
    std::vector<Pt> pts;
    for (int i = 0; i <= N; i++) pts.push_back({project(sk.tail[i]), sk.tr(i)});
    int last = (int)pts.size() - 1;
    double minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
    for (const auto& q : pts) {
        minX = std::min(minX, q.p.x - q.radius - 1); minY = std::min(minY, q.p.y - q.radius - 1);
        maxX = std::max(maxX, q.p.x + q.radius + 1); maxY = std::max(maxY, q.p.y + q.radius + 1);
    }
    int x0 = (int)std::floor(minX), y0 = (int)std::floor(minY);
    int w = (int)std::ceil(maxX) - x0, h = (int)std::ceil(maxY) - y0;
    if (w <= 0 || h <= 0 || w > 1024 || h > 1024) return;
    int scale = 2, width = w * scale, height = h * scale;
    std::vector<uint32_t> pixels((size_t)width * height, 0);
    for (int y = 0; y < height; y++) for (int x = 0; x < width; x++) {
        double px = x0 + (x + 0.5) / scale, py = y0 + (y + 0.5) / scale;
        double nearest = 1e300, distanceAlong = 0, depth = -1e300;
        for (int j = 0; j < last; j++) {
            const Pt& a = pts[j]; const Pt& b = pts[j + 1];
            double dx = b.p.x - a.p.x, dy = b.p.y - a.p.y;
            double inv = 1.0 / std::max(0.001, dx * dx + dy * dy);
            double ax = px - a.p.x, ay = py - a.p.y;
            double t = clamp((ax * dx + ay * dy) * inv);
            double d = (ax - t * dx) * (ax - t * dx) + (ay - t * dy) * (ay - t * dy);
            double radius = lerp(a.radius, b.radius, t);
            if (d > (radius + 1) * (radius + 1)) continue;
            double relative = d / (radius * radius);
            double surface = lerp(a.p.depth, b.p.depth, t) + std::sqrt(std::max(0.0, radius * radius - d));
            if (relative + 0.18 < nearest || (relative <= nearest + 0.18 && surface > depth)) {
                nearest = relative; distanceAlong = (j + t) / last; depth = surface;
            }
        }
        if (depth < -1e200 || E.hq(px, py, 1 << 5) > depth + 1.25) continue;
        double dark = std::pow(std::min(1.0, distanceAlong / 0.93), 1.65);
        int r = (int)std::lround(192 * (1 - dark));
        int gg = (int)std::lround(195 * (1 - dark));
        int bb = (int)std::lround(198 * (1 - dark));
        int aa = (int)std::lround(255 * ss(distanceAlong, 0, 0.20));
        pixels[(size_t)y * width + x] = ((uint32_t)aa << 24) | ((uint32_t)r << 16) | ((uint32_t)gg << 8) | (uint32_t)bb;
    }
    g.drawImageRGBA(pixels, width, height, x0, y0, w, h);
}

inline void ncNoseFace(RigEngine& E, DrawSink& g) {
    FaceSampler nose = makeSampler(E, 0, -0.19);
    const double coords[4][2] = {{-2.6, 0.6}, {0, 1.1}, {2.6, 0.6}, {0, -1.9}};
    Surfel pts[4];
    for (int i = 0; i < 4; i++) {
        pts[i] = nose(coords[i][0], coords[i][1]);
        if (!pts[i].ok) return;
    }
    if (nose(0, 0).f < 0.16) return;
    g.setFill(ncArgb(E.spec.colors.nose));
    g.beginPath();
    for (int i = 0; i < 4; i++) {
        if (i) g.lineTo(pts[i].u, pts[i].v); else g.moveTo(pts[i].u, pts[i].v);
    }
    g.closePath(); g.fill();
}

inline void ncShortCurls(RigEngine& E, DrawSink& g) {
    const Skeleton& sk = E.sk;
    Vec3 axis = norm3(sk.chest - sk.pelvis);
    Vec3 up = sk.back, across = norm3(cross(up, axis));
    g.setStroke(ncRgba(127, 90, 69, 0.24));
    g.st.cap = 1;
    g.st.lw = 0.65;
    g.beginPath();
    for (int row = 0; row < 3; row++) for (int col = 0; col < 9; col++) {
        double t = (col + 0.35 + 0.27 * std::sin(row * 5 + col * 3)) / 9.0;
        Vec3 center = qbez(sk.pelvis, sk.mid, sk.chest, t);
        double a = (row - 1) * 0.62 + 0.19 * std::sin(col * 2.4 + row);
        for (double side : {-1.0, 1.0}) {
            Vec3 normal = up * std::cos(0.84 + a);
            Vec3 n = normal + across * (side * std::sin(0.84 + a));
            Proj p = project(center + n * 13.1);
            if (E.hq(p.x, p.y, 1 << 0) > p.depth + 2.3) continue;
            g.moveTo(p.x - 1.4, p.y - 0.65);
            g.quadraticCurveTo(p.x - 0.65, p.y + 2.5, p.x + 1.4, p.y);
        }
    }
    g.stroke();
}

inline void ncShoulderPatch(RigEngine& E, DrawSink& g, double side, double t, uint32_t color, double size) {
    const Skeleton& sk = E.sk;
    Vec3 across = norm3(cross(sk.back, sk.chest - sk.pelvis));
    Vec3 center = qbez(sk.pelvis, sk.mid, sk.chest, t) + across * (side * 8.0);
    Proj p = project(center + sk.back * 9.0);
    if (E.hq(p.x, p.y, 0) > p.depth + 10) return;
    g.setFill(ncArgb(color));
    g.beginPath();
    g.moveTo(p.x - size, p.y - size * 0.12);
    g.bezierCurveTo(p.x - size * 0.7, p.y - size, p.x + size * 0.7, p.y - size * 0.82, p.x + size, p.y);
    g.bezierCurveTo(p.x + size * 0.8, p.y + size * 0.72, p.x - size * 0.66, p.y + size * 0.82,
                    p.x - size, p.y - size * 0.12);
    g.fill();
}

inline void ncNoseFaceHook(const AnimalHooks* self, RigEngine& E, DrawSink& g, const Pose& P, double F, bool hi) {
    (void)self; (void)P; (void)F; (void)hi;
    ncNoseFace(E, g);
}

// ---- Silver Shaded ----
struct SilverHooks final : AnimalHooks {
    const char* family() const override { return "silver"; }
    uint32_t supports() const override { return HK_FACE | HK_EARS | HK_PAINT | HK_POSE | HK_TAIL_PAINT; }
    static const NCEarConfig& earCfg() {
        static const NCEarConfig C{17, 20, 12, 18, 7.6, 2.2, 0, 0, 0};
        return C;
    }
    void pose(Pose& p, const AnimalSpec&) const override {
        ncProportions(p, 1.12, 1.03, 0.3, 0.86, 0.025, 0.86, 0, 1.6, -1, 1.5);
        p.eyes.open *= 0.81;
    }
    bool ears(int side, const Pose::Ear& pe, bool, const AnimalSpec&, std::vector<HookEar>& out) const override {
        out = ncEars(earCfg(), side, pe);
        return true;
    }
    bool paint(RigEngine& E, DrawSink& g, const Pose& pose, bool) const override {
        ncShading(E, g, pose, {{0, 0xFF8C9198u}, {0.46, 0xFFC1C4C7u}, {0.82, 0xFFE6E5E0u}, {1, 0xFFF1EFE9u}});
        ncCheekLight(E, g, ncRgba(248, 245, 233, 0.88), 225, 225, 221);
        ncShadeLegs(E, g, 125, 128, 137, 0.31);
        ncEarLining(E, g, pose, earCfg(), {0xFFA49494u, 0xFFC6B1ADu}, {0xFFA49494u, 0xFFC6B1ADu});
        return true;
    }
    void tailPaint(RigEngine& E, DrawSink& g, const Pose&) const override { ncTailPaint(E, g); }
    bool face(RigEngine& E, DrawSink& g, const Pose& P, double F, bool hi) const override {
        ncNoseFaceHook(this, E, g, P, F, hi); return true;
    }
};

// ---- Devon Rex Calico ----
struct DevonHooks final : AnimalHooks {
    const char* family() const override { return "devon"; }
    uint32_t supports() const override { return HK_FACE | HK_EARS | HK_PAINT | HK_POSE | HK_TAIL_SHAPE; }
    static const NCEarConfig& earCfg() {
        static const NCEarConfig C{17.4, 29, 5.8, 32, 10.4, 1.25, 2.5, 1.9, 2.4};
        return C;
    }
    void pose(Pose& p, const AnimalSpec&) const override {
        const Pose original = p;
        ncProportions(p, 0.93, 1.12, 8.2, 1.2, 0, 0.97, 0, 1.6, -1.4, 0.8);
        auto sm1 = [](double t) { t = clamp(t); return t * t * (3 - 2 * t); };
        double relaxed = sm1((std::min(original.pelvis.y, original.chest.y) - 19.0) / 6.0)
                       * sm1((original.tail.lift - 0.29) / 0.37);
        p.tail.lift *= 1 - relaxed;
        p.tail.curlUp *= 1 - relaxed;
        p.tail.side *= 1 - 0.55 * relaxed;
        p.tail.curlSide *= 1 - 0.65 * relaxed;
        p.devonTailRelaxed = relaxed;
        p.earL.splay += 0.045;
        p.earR.splay -= 0.055;
        p.earR.pitch += 0.045;
    }
    bool tailShape(Skeleton& sk, const Pose& p, const AnimalSpec&) const override {
        double relaxed = p.devonTailRelaxed;
        if (relaxed <= 0) return true;
        const int last = std::min(12, std::max(1, (int)std::lround(sk.tailN)));
        Vec3 root = sk.tail[0], tip = sk.tail[last];
        double dx = tip.x - root.x, dz = tip.z - root.z;
        double length = std::hypot(dx, dz);
        if (length < 1) return true;
        dx /= length; dz /= length;
        for (int i = 1; i <= last; i++) {
            double t = i / (double)last;
            double arc = 4 * t * (1 - t);
            double x = root.x + dx * t * 62 - dz * 5 * arc;
            double z = root.z + dz * t * 62 + dx * 5 * arc;
            double y = i == last ? root.y : std::max(p.root.y + sk.tr(i), root.y - 15 * arc);
            sk.tail[i].x += (x - sk.tail[i].x) * relaxed;
            sk.tail[i].z += (z - sk.tail[i].z) * relaxed;
            sk.tail[i].y += (y - sk.tail[i].y) * relaxed;
        }
        return true;
    }
    bool ears(int side, const Pose::Ear& pe, bool, const AnimalSpec&, std::vector<HookEar>& out) const override {
        out = ncEars(earCfg(), side, pe);
        return true;
    }
    bool paint(RigEngine& E, DrawSink& g, const Pose& pose, bool) const override {
        ncShading(E, g, pose, {{0, 0xFFE1D5C1u}, {0.56, 0xFFF2E9D7u}, {1, 0xFFFAF1E1u}});
        ncShoulderPatch(E, g, 1, 0.26, 0x46404A, 12);
        ncShoulderPatch(E, g, -1, 0.60, 0xC28860, 9);
        ncForeheadPaint(E, g);
        ncShadeLegs(E, g, 175, 151, 132, 0.20);
        ncShortCurls(E, g);
        ncEarLining(E, g, pose, earCfg(), {0xFFAA7776u, 0xFFDBADA9u}, {0xFFB8897Cu, 0xFFE3B7A6u});
        return true;
    }
    bool face(RigEngine& E, DrawSink& g, const Pose& P, double F, bool hi) const override {
        ncNoseFaceHook(this, E, g, P, F, hi); return true;
    }
};

// ---- Blue-Gray British Longhair ----
struct LonghairHooks final : AnimalHooks {
    const char* family() const override { return "longhair"; }
    uint32_t supports() const override { return HK_FACE | HK_EARS | HK_PAINT | HK_POSE | HK_LUMPS | HK_TAIL_RADIUS; }
    static const NCEarConfig& earCfg() {
        static const NCEarConfig C{17, 19.5, 12, 20, 7.9, 2, 0, 0, 0};
        return C;
    }
    void pose(Pose& p, const AnimalSpec&) const override {
        ncProportions(p, 1.10, 1.02, -4.5, 0.75, 0.032, 0.86, 0, 1.6, -1.2, 1.4);
    }
    bool ears(int side, const Pose::Ear& pe, bool, const AnimalSpec&, std::vector<HookEar>& out) const override {
        out = ncEars(earCfg(), side, pe);
        return true;
    }
    double tailRadius(double u, const AnimalSpec&) const override {
        return 6.7 + 3.5 * std::sin(PI * u) - 1.8 * u;
    }
    bool lumps(const Skeleton& sk, const Pose&, const AnimalSpec&, std::vector<std::vector<HookLump>>& out) const override {
        Vec3 direction = norm3(sk.chest - sk.pelvis);
        Vec3 across = norm3(cross(sk.back, direction));
        Vec3 neck = mix3(sk.chest, sk.neck, 0.26);
        std::vector<HookLump> tufts, flank;
        for (double side : {-1.0, 1.0}) {
            for (int i = 0; i < 4; i++) {
                Vec3 p = neck + across * (side * (15.5 + i * 0.83)) + sk.back * (4 - i * 3.6);
                p = p + direction * (4 - i * 3.5);
                tufts.push_back({p.x, p.y, p.z, 8.1 - i * 0.71, false});
            }
        }
        for (double side : {-1.0, 1.0}) {
            for (int i = 0; i < 4; i++) {
                double t = 0.08 + i * 0.19;
                Vec3 center = qbez(sk.pelvis, sk.mid, sk.chest, t) + across * (side * (13.6 + (i % 2) * 1.5));
                Vec3 p = center + sk.back * (-7 - (i % 2) * 1.8);
                flank.push_back({p.x, p.y, p.z, 7.6 - i * 0.5, false});
            }
        }
        out = {tufts, flank};
        return true;
    }
    bool paint(RigEngine& E, DrawSink& g, const Pose& pose, bool) const override {
        ncShading(E, g, pose, {{0, 0xFF535963u}, {0.5, 0xFF69717Au}, {1, 0xFF838A93u}});
        const Skeleton& sk = E.sk;
        Proj chest = project(sk.chest), neck = project(sk.neck);
        {
            std::vector<DrawSink::GradStop> stops = {
                {0.0, ncArgb(0x989DA5)}, {0.54, ncRgba(139, 145, 155, 0.72)}, {1.0, ncRgba(139, 145, 155, 0)}};
            g.fillRectRadialFocal(chest.x - 36, chest.y - 36, 72, 72, chest.x, chest.y - 3, neck.x, neck.y + 5, 1, 24, stops);
        }
        ncCheekLight(E, g, ncRgba(155, 161, 169, 0.60), 225, 225, 221);
        ncShadeLegs(E, g, 38, 43, 52, 0.34);
        ncEarLining(E, g, pose, earCfg(), {0xFF706673u, 0xFF97838Bu}, {0xFF706673u, 0xFF97838Bu});
        Proj neckLine = project(mix3(sk.chest, sk.neck, 0.4));
        Proj nearSide = project(sk.chest + sk.back * -6);
        for (int i = 0; i < 4; i++) {
            double x = neckLine.x + (i - 1.5) * 5.2, y = neckLine.y + 8 + i * 1.2;
            g.st.cap = 1;
            g.setStroke(i % 2 ? ncRgba(51, 56, 65, 0.27) : ncRgba(192, 198, 204, 0.31));
            g.st.lw = 1.1;
            g.beginPath();
            g.moveTo(x - 3, y - 4);
            g.quadraticCurveTo(x, y + 2, nearSide.x + (i - 1.5) * 5.2, y + 7 + std::sin(i) * 2);
            g.stroke();
        }
        g.setStroke(ncRgba(168, 175, 184, 0.27));
        g.st.lw = 1.05;
        int N = std::min(12, std::max(1, (int)std::lround(sk.tailN)));
        for (int i = 3; i < N; i += 2) {
            Proj a = project(sk.tail[i - 1]), b = project(sk.tail[i + 1]);
            Proj center = project(sk.tail[i]);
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
    bool face(RigEngine& E, DrawSink& g, const Pose& P, double F, bool hi) const override {
        ncNoseFaceHook(this, E, g, P, F, hi); return true;
    }
};

inline const SilverHooks& silverHooks() { static SilverHooks h; return h; }
inline const DevonHooks& devonHooks() { static DevonHooks h; return h; }
inline const LonghairHooks& longhairHooks() { static LonghairHooks h; return h; }

} // namespace cc