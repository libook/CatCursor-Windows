// Pure C++ skeleton solver for CatPack v1 frames. Mirrors the upstream
// CatRig.solve pipeline (root transform -> spine -> limbs -> tail -> ears)
// without any JS engine or legacy AnimalSpec/hook dependency.
#pragma once
#include <algorithm>
#include <vector>
#include <cmath>
#include "pose_clips.h"

namespace ccpack {

struct SVec { double x = 0, y = 0, z = 0; };
inline SVec sv(double x, double y, double z) { return {x, y, z}; }
inline SVec operator+(SVec a, SVec b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
inline SVec operator-(SVec a, SVec b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
inline SVec operator*(SVec a, double s) { return {a.x * s, a.y * s, a.z * s}; }
inline double sdot(SVec a, SVec b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
inline SVec scross(SVec a, SVec b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
inline double slen(SVec a) { return std::sqrt(a.x * a.x + a.y * a.y + a.z * a.z); }
inline SVec snorm(SVec a, SVec fb = {0, 0, 1}) { double l = slen(a); return l > 1e-6 ? a * (1.0 / l) : fb; }
inline SVec smix(SVec a, SVec b, double t) { return {a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t}; }
inline SVec srot(SVec o, SVec q, double y) {
    double F = std::cos(y), J = std::sin(y), G = sdot(o, q) * (1 - F);
    SVec X = scross(q, o);
    return o * F + X * J + q * G;
}

struct AnimalCfg {
    SVec skull{26, 20, 21.5};
    double thigh = 11.5, shin = 11, upper = 10.5, fore = 10.5;
    double tailN = 12, tailLen = 52, tailR0 = 4.5, tailR1 = 1.7;
    double headScale = 0.8, headPull = 0.85;
    double scale = 1;
};

struct RootXf {
    double sq = 1, kx = 1, pivotY = 0, cy = 1, sy = 0, cp = 1, sp = 0, cr = 1, sr = 0;
    double px = 0, py = 0, pz = 0, lift = 0;
    SVec rot(double x, double y, double z) const {
        double a = x * cr - y * sr, b = x * sr + y * cr;
        double c = b * cp - z * sp, d = b * sp + z * cp;
        double e = a * cy + d * sy;
        return {e, c, -a * sy + d * cy};
    }
    SVec dir(SVec p) const { return rot(p.x, p.y, p.z); }
    SVec vec(SVec p) const { return rot(p.x * kx, p.y * sq, p.z * kx); }
    SVec pt(SVec p) const {
        SVec t = rot(p.x * kx, p.y * sq - pivotY, p.z * kx);
        return {t.x + px, t.y + pivotY + py + lift, t.z + pz};
    }
};
inline RootXf makeRootXf(const cc::Pose::Root& r) {
    RootXf f;
    f.sq = cc::clamp(r.squash, 0.4, 2.0);
    f.kx = 1.0 / std::sqrt(f.sq);
    f.pivotY = r.pivotY;
    f.cy = std::cos(r.yaw); f.sy = std::sin(r.yaw);
    f.cp = std::cos(r.pitch); f.sp = std::sin(r.pitch);
    f.cr = std::cos(r.roll); f.sr = std::sin(r.roll);
    f.px = r.x; f.py = r.y; f.pz = r.z;
    return f;
}

struct LegNode { SVec hip, knee, paw, foot, toe, dir, floor; int side = 1; bool front = true; };
struct EarNode { SVec base, tip; };
struct MorphEar { double x=0, y=0, z=0, a=0, b=0, hw=0, hh=0, th=0; };
typedef void (*EarFn)(int side, const cc::Pose::Ear&, const void* ctx, std::vector<MorphEar>& out);
typedef double (*TailRadiusFn)(double u, const void* ctx, const AnimalCfg& spec);
struct Skeleton {
    RootXf F;
    SVec root, pelvis, spine, chest, neck, mid, neckCtl, back, head;
    SVec hx, hy, hz;
    double up = 0, sl = 0, chestAt = 0;
    SVec tail[13];
    EarNode earL, earR;
    LegNode legFL, legFR, legBL, legBR;
    double tailR0 = 4.5, tailR1 = 1.7, tailN = 12;
};

inline void legIK(const SVec& o, const SVec& Q, double y, double F, const SVec& J, SVec& knee, SVec& paw) {
    SVec G = Q - o;
    double X = slen(G);
    const double A = (y + F) * 0.985;
    SVec e = Q;
    if (X > A) {
        double R = std::min(X / A, 1.7);
        y *= R; F *= R;
        if (X > A * 1.7) { e = o + G * ((A * 1.7) / X); G = e - o; X = A * 1.7; }
    }
    SVec a = snorm(G, {0, -1, 0});
    double c = std::max(X, std::fabs(y - F) + 0.5);
    SVec h = J + a * (-sdot(J, a));
    if (slen(h) < 0.05) h = SVec{0, 1, 0} + a * (-a.y);
    h = snorm(h, {0, 1, 0});
    double p = cc::clamp((y * y - F * F + c * c) / (2 * c), -y, y);
    double T = std::sqrt(std::max(0.0, y * y - p * p));
    knee = o + a * p + h * T;
    paw = e;
}

struct EarShape { double x, y, z, hw, th, a, b; };
inline EarShape earShape(double side, double pitch, double splay, double y) {
    auto A_ = [](double o, double Q, double yy) {
        double x = std::min(o / 34.0, 1.0);
        return Q * std::pow(1.0 - std::pow(1.0 - x, yy), 0.86);
    };
    double fo = 1 + A_(y, 10.4, 1.9);
    double fi = 1 + A_(y, 12.5, 1.6);
    double th = 1 + A_(y, 9.5, 1.5);
    double J = cc::ss(-y, -34, -10);
    double G = 15.5 + (fo - fi) / 2.0;
    double X = 41.0 - y;
    double A = -2.5 + 0.06 * y;
    const double e = 15, a = 13, c = -2;
    double h = -pitch * J;
    double p = -splay * J;
    double T = G - e, R = X - a, iA = A - c, W;
    W = R * std::cos(h) - iA * std::sin(h);
    iA = R * std::sin(h) + iA * std::cos(h);
    R = W;
    W = T * std::cos(p) - R * std::sin(p);
    R = T * std::sin(p) + R * std::cos(p);
    T = W;
    return {side * (e + T), a + R, c + iA, (fo + fi) / 2.0, th, h, side * p};
}

inline Skeleton solveSkeleton(const cc::Pose& Q, const AnimalCfg& spec, EarFn earFn = nullptr, const void* earCtx = nullptr,
                              TailRadiusFn tailRadiusFn = nullptr, const void* tailRadiusCtx = nullptr) {
    Skeleton o;
    RootXf y = ccpack::makeRootXf(Q.root);
    SVec F = {Q.pelvis.x, Q.pelvis.y, Q.pelvis.z};
    SVec J = {Q.chest.x, Q.chest.y, Q.chest.z};
    SVec G = J - F;
    SVec X = snorm(G);
    double A = slen(G);
    double e = cc::ss(X.y, 0.05, 0.85);
    SVec a = snorm({G.x, 0, std::max(G.z, -6.0) + 9 + 6 * e});
    SVec c = {a.z, 0, -a.x};
    auto hfun = [&](SVec Yq, double CA, double sq, double Vq, double Mq, double Jq) {
        double sV = std::cos(Jq), CV = std::sin(Jq);
        double cV = CA * sq, UV = -Vq;
        double dV = cV * sV - UV * CV, GV = cV * CV + UV * sV;
        return Yq + SVec{0, GV, 0} + c * dV + a * Mq;
    };
    SVec p = snorm(SVec{-a.x * e, 1 - e, -a.z * e} - X * sdot(SVec{-a.x * e, 1 - e, -a.z * e}, X), {0, 1, 0});
    SVec mid = smix(F, J, 0.5);
    double T = cc::clamp(1.5 + (28 - A) * 0.35, -2, 7);
    SVec R = mid + p * T;
    double iA = 8 - std::min(y.pt(F).y - y.py, y.pt(J).y - y.py);
    y.lift = std::max(0.0, iA);

    SVec W = {Q.head.x, Q.head.y, Q.head.z};
    double b = std::cos(Q.head.yaw), qA = std::sin(Q.head.yaw);
    double i = std::cos(Q.head.pitch), I = std::sin(Q.head.pitch);
    double E = std::cos(Q.head.roll), S = std::sin(Q.head.roll);
    auto U = [&](double Yq, double CA, double sq) {
        double Vq = Yq * E - CA * S, Mq = Yq * S + CA * E;
        double Jq = Mq * i - sq * I, sV = Mq * I + sq * i;
        return SVec{Vq * b + sV * qA, Jq, -Vq * qA + sV * b};
    };
    const double m = spec.headScale;
    SVec D = y.vec(U(m, 0, 0));
    SVec u = y.vec(U(0, m, 0));
    SVec k = y.vec(U(0, 0, m));
    SVec f = y.pt(smix(J, W, spec.headPull));
    SVec v = spec.skull;
    double BA = std::hypot(D.y * v.x, u.y * v.y, k.y * v.z);
    f.y += std::max(0.0, BA - (f.y - y.py));
    auto uA = [&](double x, double yy, double z) { return f + D * x + u * yy + k * z; };

    auto solveLeg = [&](const cc::Pose::Leg& Vq, int side, bool front) -> LegNode {
        SVec Mq = front ? hfun(J, side, 8.6, 5 + 1 * e, 1 + 9.5 * e, Q.chest.roll)
                        : hfun(F, side, 9.2 + 2 * e, 5 - 4 * e, 2.5 * e, Q.pelvis.roll);
        double Jq = cc::ss(Vq.y, 4, 16);
        double sV = cc::clamp(Vq.curl, 0, 1);
        SVec CV = snorm(SVec{0.1 * side, 0, 1} + a * 0.6);
        SVec cV = {Vq.x, Vq.y + 4.6, Vq.z};
        SVec UV = snorm(cV - Mq, {0, -1, 0});
        SVec dV = scross(UV, c);
        double GV = front ? -1.0 : 1.0;
        SVec FV = snorm(dV * GV + (front ? SVec{0, 1, 0} : a) * (0.7 * GV * sdot(UV, c) * sdot(UV, c)) + c * (0.28 * side));
        SVec knee, paw;
        if (front) legIK(Mq, cV, spec.upper, spec.fore, FV, knee, paw);
        else legIK(Mq, cV, spec.thigh, spec.shin, FV, knee, paw);
        SVec LV = snorm(snorm(paw - knee, {0, -1, 0}) + a * (front ? 0.9 : 0.0));
        SVec fV = snorm(smix(CV, LV, Jq * 0.85), CV);
        fV = snorm(smix(fV, {0, -1, -0.25}, sV * 0.8), CV);
        SVec TV = paw + fV * 1.8; TV.y -= 0.2;
        LegNode ln;
        ln.hip = y.pt(Mq); ln.knee = y.pt(knee); ln.paw = y.pt(paw);
        ln.foot = y.pt(TV); ln.toe = y.pt(TV + fV * 6.5);
        ln.dir = fV; ln.side = side; ln.front = front; ln.floor = y.pt(cV);
        return ln;
    };
    o.legFL = solveLeg(Q.legFL, 1, true);
    o.legFR = solveLeg(Q.legFR, -1, true);
    o.legBL = solveLeg(Q.legBL, 1, false);
    o.legBR = solveLeg(Q.legBR, -1, false);

    o.tailR0 = spec.tailR0; o.tailR1 = spec.tailR1; o.tailN = spec.tailN;
    {
        const cc::Pose::Tail& O = Q.tail;
        const int H = std::min(12, std::max(1, (int)std::lround(spec.tailN)));
        const double aA = spec.tailLen / H;
        SVec MA = {-a.x * std::cos(O.lift), std::sin(O.lift), -a.z * std::cos(O.lift)};
        SVec x = {a.x * std::sin(O.lift), std::cos(O.lift), a.z * std::sin(O.lift)};
        MA = srot(MA, {0, 1, 0}, -O.side);
        x = srot(x, {0, 1, 0}, -O.side);
        SVec gA = F + X * (-9 - 1 * e) + a * (-3 - 7 * e) + p * (3 * (1 - e));
        MA = y.dir(MA); x = y.dir(x);
        SVec TA[13];
        TA[0] = y.pt(gA);
        double NA = Q.root.y;
        double Cq = cc::clamp(O.ground, 0, 1);
        if (Cq) TA[0].y = std::max(TA[0].y, cc::lerp(TA[0].y, NA + spec.tailR0, Cq));
        double sA = 0;
        SVec Yq = y.dir(srot({-a.x, 0, -a.z}, {0, 1, 0}, -O.side));
        double cax = std::hypot(Yq.x, Yq.z);
        double dAx = cax > 0.05 ? Yq.x / cax : 0.0;
        double dAz = cax > 0.05 ? Yq.z / cax : 1.0;
        for (int n = 1; n <= H; n++) {
            SVec CA = scross(x, MA);
            double sq = (double)n / H;
            double Vq = O.wave * std::sin(O.phase - 3.6 * sq) * (0.15 + 0.85 * sq);
            double Mq = O.curlSide / H + (Vq - sA);
            double Jq = O.curlUp / H;
            sA = Vq;
            SVec sV = snorm(MA + CA * (-std::tan(cc::clamp(Mq, -1.2, 1.2))));
            SVec CV = SVec{sV.x * std::cos(Jq), sV.y * std::cos(Jq), sV.z * std::cos(Jq)} + x * std::sin(Jq);
            x = snorm(x + sV * (-std::sin(Jq) / std::max(0.2, std::cos(Jq))));
            MA = snorm(CV);
            x = snorm(x - MA * sdot(x, MA));
            SVec cV = TA[n - 1];
            SVec UV = cV + MA * aA;
            double tailU = cc::clamp(n, 0.0, spec.tailN) / spec.tailN;
            double rad = tailRadiusFn ? tailRadiusFn(tailU, tailRadiusCtx, spec)
                                      : cc::lerp(spec.tailR0, spec.tailR1, std::pow(tailU, 0.9));
            double dV = NA + rad;
            if (Cq && UV.y < dV) {
                SVec GV = UV, FV = x;
                double KV = cc::clamp((dV - UV.y) / aA, 0, 1);
                double LV = cc::lerp(UV.y, dV, Cq);
                double fV = cc::clamp(LV - cV.y, -aA, aA);
                double TV = std::sqrt(std::max(0.05, aA * aA - fV * fV));
                double ZV = std::max(0.0, 0.45 - (MA.x * dAx + MA.z * dAz));
                double zV = MA.x + dAx * ZV, WV = MA.z + dAz * ZV;
                double jV = std::hypot(zV, WV);
                zV /= jV; WV /= jV;
                UV = {cV.x + zV * TV, LV, cV.z + WV * TV};
                MA = snorm(UV - cV);
                x = x + SVec{0, 1, 0} * (3 * KV * Cq);
                x = snorm(x - MA * sdot(x, MA), {0, 1, 0});
                if (Cq < 1) {
                    UV = smix(GV, UV, Cq);
                    MA = snorm(UV - cV);
                    x = smix(FV, x, Cq);
                    x = snorm(x - MA * sdot(x, MA), FV);
                }
            }
            double GV = std::hypot(MA.x, MA.z);
            double FV = dAx * (1 - GV) + MA.x;
            double KV = dAz * (1 - GV) + MA.z;
            double LV = std::hypot(FV, KV); if (LV == 0) LV = 1;
            dAx = FV / LV; dAz = KV / LV;
            TA[n] = UV;
        }
        for (int ti = 0; ti < 13; ti++) o.tail[ti] = TA[ti];
    }

    o.F = y;
    o.root = {Q.root.x, Q.root.y, Q.root.z};
    o.pelvis = y.pt(F);
    o.chest = y.pt(J);
    o.spine = y.pt(smix(smix(F, J, 0.5), R, 0.5));
    SVec Dq = J + X * 6.0;
    o.mid = y.pt(R);
    o.neckCtl = y.pt(Dq);
    o.back = y.dir(p);
    o.up = e; o.sl = A; o.chestAt = 0;
    o.neck = smix(y.pt(Dq), f, 0.45);
    o.head = f; o.hx = D; o.hy = u; o.hz = k;
    auto solveEar = [&](int side, const cc::Pose::Ear& pe) -> EarNode {
        if (earFn) {
            std::vector<MorphEar> custom;
            earFn(side, pe, earCtx, custom);
            if (!custom.empty()) {
                const MorphEar& tipH = custom.front();
                const MorphEar& baseH = custom.back();
                return {uA(baseH.x, baseH.y, baseH.z), uA(tipH.x, tipH.y, tipH.z)};
            }
        }
        EarShape b = earShape(side, pe.pitch, pe.splay, 25);
        EarShape t = earShape(side, pe.pitch, pe.splay, 0);
        return {uA(b.x, b.y, b.z), uA(t.x, t.y, t.z)};
    };
    o.earL = solveEar(1, Q.earL);
    o.earR = solveEar(-1, Q.earR);
    return o;
}

} // namespace ccpack



