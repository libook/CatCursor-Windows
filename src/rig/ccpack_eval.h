// CatPack v1 engine evaluation layer: input snapshot, CCIR v1 interpreter,
// DrawSink command stream, hook output map, event slot resolver and L1 eval.
#pragma once
#include <set>
#include <unordered_set>
#include "ccpack_core.h"
#include "ccpack_morph.h"

namespace ccpack {

inline JValue Gradient::toJson() const {
    JValue j = JValue::obj();
    j["type"] = JValue::str(type);
    if (type == "linear") { j["x0"] = JValue::num(x0); j["y0"] = JValue::num(y0); j["x1"] = JValue::num(x1); j["y1"] = JValue::num(y1); }
    else { j["x0"] = JValue::num(x0); j["y0"] = JValue::num(y0); j["r0"] = JValue::num(r0); j["x1"] = JValue::num(x1); j["y1"] = JValue::num(y1); j["r1"] = JValue::num(r1); }
    JValue stopsArr = JValue::arr();
    for (const auto& s : stops) {
        JValue o = JValue::obj(); o["offset"] = JValue::num(s.t); o["color"] = JValue::color(s.color); stopsArr.push(o);
    }
    j["stops"] = stopsArr;
    return j;
}

inline const std::vector<std::string>& knownCapabilities() {
    static const std::vector<std::string> k = {
        "cc.raster.coat-calico.v1", "cc.raster.coat-mask.v1", "cc.raster.fur-shade.v1",
        "cc.raster.leg-shade.v1", "cc.raster.ear-lining.v1", "cc.raster.tail-material.v1",
        "cc.vector.canine-paint.v1"};
    return k;
}
inline bool isKnownCapability(const std::string& id) {
    for (const auto& k : knownCapabilities()) if (k == id) return true;
    return false;
}

struct DrawState {
    uint32_t fill = 0x000000FFu, stroke = 0x000000FFu;
    double alpha = 1, lw = 1;
    bool hasFillGrad = false;
    Gradient fillGrad;
};

struct RuntimeCtx {
    const Pack* pack = nullptr;
    const Skin* skin = nullptr;
    std::vector<JValue> commands;
    std::vector<Gradient> grads;
    DrawState st;
    std::vector<DrawState> stack;
    std::vector<std::string> skipped; // insertion order, unique
    bool hasEnabled = false;
    std::set<std::string> enabled;
    std::set<std::string> disabled;
    std::set<std::string> skinCaps;
    void skip(const std::string& id) {
        if (std::find(skipped.begin(), skipped.end(), id) == skipped.end()) skipped.push_back(id);
    }
};
struct HookOut { std::string name; std::vector<std::pair<int, double>> values; };

struct Insn { uint16_t op = 0; uint32_t operand = 0; double imm = 0; };

class Engine {
public:
    explicit Engine(const Pack& pack) : pack_(pack) {}

    bool decodeProgram(const HookProgram& prog, std::vector<Insn>& out, std::string& err) const {
        if (prog.codeOff + prog.codeLen > pack_.hookCode_.size() || prog.codeLen < 24) { err = "hook code out of range/short"; return false; }
        const uint8_t* p = pack_.hookCode_.data() + prog.codeOff;
        if (std::memcmp(p, "CCIR", 4) != 0) { err = "bad CCIR magic"; return false; }
        if (rd16(p + 4) != 1 || rd16(p + 6) != 0) { err = "unsupported CCIR version/flags"; return false; }
        if ((prog.codeLen - 8) % 16 != 0) { err = "truncated CCIR stream"; return false; }
        size_t n = (prog.codeLen - 8) / 16;
        out.resize(n);
        for (size_t i = 0; i < n; i++) {
            const uint8_t* q = p + 8 + i * 16;
            out[i].op = rd16(q); out[i].operand = rd32(q + 4); out[i].imm = rdf64(q + 8);
            if (rd16(q + 2) != 0) { err = "nonzero CCIR instruction flags"; return false; }
        }
        return true;
    }

    static double speciesTailRadius(double u, const void* ctx, const AnimalCfg& spec) {
        return morphTailRadius(*static_cast<const Skin*>(ctx), u, spec);
    }

    // Reconstruct frame -> skeleton -> hook inputs. Tail curve overrides solved tail.
    bool buildInputs(const Skin& skin, const Clip& clip, uint32_t absFrame, InputSnapshot& snap, std::string& err) const {
        if (absFrame >= clip.frameCount) { err = "frame out of range"; return false; }
        uint32_t fi = clip.frameStart + absFrame;
        if (fi >= pack_.frames_.size()) { err = "frame index out of range"; return false; }
        const FrameRec& fr = pack_.frames_[fi];
        snap = InputSnapshot();
        snap.frameData = fr;
        snap.pose.assign(70, 0.0);
        double pa[70];
        for (int i = 0; i < 70; i++) { snap.pose[i] = fr.pose[i]; pa[i] = fr.pose[i]; }
        snap.board = fr.pose[70]; snap.height = fr.pose[71]; snap.fold = fr.pose[72];
        cc::Pose poseObj;
        cc::arrayToPose(pa, poseObj);
        AnimalCfg cfg = pack_.animalCfg(skin);
        AnimalCfg skCfg = pack_.skeletonCfg(skin);
        applySpeciesPose(skin, poseObj, skCfg);
        std::string morphKey = skin.key;
        snap.sk = solveSkeleton(poseObj, skCfg, morphEarsFn, &morphKey, speciesTailRadius, &skin);
        applySpeciesTailShape(skin, snap.sk, poseObj, skCfg);
        if (fr.tailIndex >= 0 && (size_t)(fr.tailIndex + 1) * 39 <= pack_.tails_.size()) {
            for (int i = 0; i < 13; i++) {
                const float* t = pack_.tails_.data() + (size_t)fr.tailIndex * 39 + i * 3;
                snap.sk.tail[i] = {t[0], t[1], t[2]};
            }
        }
        snap.fields.assign(96, InValue());
        // Coat palette
        static const char* coatKeys[14] = {"fur","rim","light","pink","nose","cream","back","tip","ear","stripe","eye","lid","pupil","mouth"};
        static const std::map<std::string, std::string> fallback = {
            {"pink","#F2A79BFF"},{"light","#FFF3DCFF"},{"cream","#FFF3DCFF"},{"back","#C4A486FF"},{"tip","#927460FF"},
            {"nose","#17100DFF"},{"stripe","#00000000"},{"ear","#56331EFF"}};
        const JValue& coats = pack_.specs_.get("coats");
        const JValue& pal = coats.has(skin.coat) ? coats.get(skin.coat) : JValue::null();
        // build name -> index map once
        const auto& inames = inputNames();
        std::map<std::string, int> idx;
        for (size_t i = 0; i < inames.size(); i++) idx[inames[i]] = (int)i + 1;
        snap.fields[idx["ctx.globalAlpha"]] = InValue::num(1);
        for (int i = 0; i < 14; i++) {
            std::string key = std::string("coat.") + coatKeys[i];
            std::string val;
            const JValue& cv = pal.get(coatKeys[i]);
            if (cv.isStr()) val = cv.s;
            std::string fb = fallback.count(coatKeys[i]) ? fallback.at(coatKeys[i]) : "#000000FF";
            snap.fields[idx[key]] = InValue::color(parseHexColor(val, fb.c_str()));
        }
        auto setVec = [&](const char* n, const SVec& v) { snap.fields[idx[std::string("rig.") + n]] = InValue::vec({v.x, v.y, v.z}); };
        setVec("head", snap.sk.head); setVec("pelvis", snap.sk.pelvis); setVec("chest", snap.sk.chest); setVec("spine", snap.sk.spine);
        setVec("headAxisX", snap.sk.hx); setVec("headAxisY", snap.sk.hy); setVec("headAxisZ", snap.sk.hz);
        setVec("legFL.foot", snap.sk.legFL.foot); setVec("legFR.foot", snap.sk.legFR.foot); setVec("legBL.foot", snap.sk.legBL.foot); setVec("legBR.foot", snap.sk.legBR.foot);
        setVec("legFL.knee", snap.sk.legFL.knee); setVec("legFR.knee", snap.sk.legFR.knee); setVec("legBL.knee", snap.sk.legBL.knee); setVec("legBR.knee", snap.sk.legBR.knee);
        setVec("legFL.paw", snap.sk.legFL.paw); setVec("legFR.paw", snap.sk.legFR.paw); setVec("legBL.paw", snap.sk.legBL.paw); setVec("legBR.paw", snap.sk.legBR.paw);
        setVec("earL.tip", snap.sk.earL.tip); setVec("earR.tip", snap.sk.earR.tip); setVec("earL.base", snap.sk.earL.base); setVec("earR.base", snap.sk.earR.base);
        setVec("tail0", snap.sk.tail[0]); setVec("tail3", snap.sk.tail[3]); setVec("tail6", snap.sk.tail[6]); setVec("tail12", snap.sk.tail[12]);
        auto setNum = [&](const char* n, double v) { snap.fields[idx[n]] = InValue::num(v); };
        setNum("g.DIM_skullX", cfg.skull.x); setNum("g.DIM_skullY", cfg.skull.y); setNum("g.DIM_skullZ", cfg.skull.z);
        setNum("g.DIM_tailN", cfg.tailN); setNum("g.DIM_tailLen", cfg.tailLen); setNum("g.DIM_tailR0", cfg.tailR0); setNum("g.DIM_tailR1", cfg.tailR1);
        const double PI = 3.14159265358979323846;
        setNum("g.SE", std::sin(22 * PI / 180)); setNum("g.CE", std::cos(22 * PI / 180)); setNum("g.TAU", PI * 2);
        setNum("rig.scale", skin.animalScale != 0 ? skin.animalScale : 1.0);
        static const std::map<std::string, int> poseIdx = {
            {"root.x",0},{"root.y",1},{"root.z",2},{"root.yaw",3},{"root.pitch",4},{"root.roll",5},
            {"head.x",16},{"head.y",17},{"head.z",18},{"head.yaw",19},{"head.pitch",20},{"head.roll",21},
            {"pelvis.y",9},{"chest.y",13},{"earL.pitch",22},{"earL.splay",23},{"earR.pitch",24},{"earR.splay",25},
            {"tail.lift",42},{"tail.side",43},{"tail.curlUp",44},{"tail.curlSide",45},{"tail.wave",46},{"tail.phase",47},{"tail.ground",48},
            {"eyes.open",49},
            {"legFL.x",26},{"legFL.y",27},{"legFL.z",28},{"legFL.curl",29},{"legFR.x",30},{"legFR.y",31},{"legFR.z",32},{"legFR.curl",33},
            {"legBL.x",34},{"legBL.y",35},{"legBL.z",36},{"legBL.curl",37},{"legBR.x",38},{"legBR.y",39},{"legBR.z",40},{"legBR.curl",41}};
        for (const auto& kv : poseIdx) setNum((std::string("pose.") + kv.first).c_str(), snap.pose[kv.second]);
        return true;
    }

    // ---- CCIR v1 interpreter ----
    bool runProgram(const HookProgram& prog, const InputSnapshot& inputs, RuntimeCtx& ctx, HookOut& out, std::string& err) const {
        std::vector<Insn> code;
        if (!decodeProgram(prog, code, err)) return false;
        std::vector<Val> st;
        std::vector<Val> locals(256);
        std::vector<bool> localSet(256, false);
        out.name = prog.name; out.values.clear();
        uint64_t steps = 0;
        auto pop = [&](Val& v) -> bool {
            if (st.empty()) { err = "stack underflow in " + prog.name; return false; }
            v = st.back(); st.pop_back(); return true;
        };
        auto popNum = [&](double& n) -> bool {
            Val v; if (!pop(v)) return false;
            if (v.kind != Val::NUM) { err = "expected number in " + prog.name; return false; }
            n = v.n; return true;
        };
        auto popVec = [&](Vec3& v) -> bool {
            Val a; if (!pop(a)) return false;
            if (a.kind != Val::VEC) { err = "expected vector in " + prog.name; return false; }
            v = a.v; return true;
        };
        auto pushNum = [&](double x) { st.push_back(Val::num(x)); };
        for (size_t pc = 0; pc < code.size(); ) {
            if (++steps > prog.stepLimit) { err = "hook step limit exceeded: " + prog.name; return false; }
            const Insn& ins = code[pc];
            auto next = [&]() { pc++; };
            switch (ins.op) {
                case 0x01: pushNum(ins.imm); next(); break;
                case 0x02: st.push_back(Val::color(ins.operand)); next(); break;
                case 0x03: st.push_back(Val::boolean((ins.operand & 255) != 0)); next(); break;
                case 0x04: {
                    if (ins.operand < 1 || ins.operand > 95) { err = "bad input id"; return false; }
                    const InValue& iv = inputs.fields[ins.operand];
                    if (iv.kind == InValue::NUM) pushNum(iv.n);
                    else if (iv.kind == InValue::VEC) st.push_back(Val::vec(iv.v));
                    else if (iv.kind == InValue::COLOR) st.push_back(Val::color(iv.c));
                    else { err = "input field unavailable"; return false; }
                    next(); break;
                }
                case 0x05: {
                    if (ins.operand >= 256 || !localSet[ins.operand]) { err = "load local before store"; return false; }
                    st.push_back(locals[ins.operand]); next(); break;
                }
                case 0x06: {
                    if (ins.operand >= 256) { err = "local index out of range"; return false; }
                    Val v; if (!pop(v)) return false;
                    locals[ins.operand] = v; localSet[ins.operand] = true; next(); break;
                }
                case 0x07: { Val v; if (!pop(v)) return false; if (v.kind != Val::NUM) { err = "RETURN_NUM type"; return false; } return true; }
                case 0x08: { Val v; if (!pop(v)) return false; if (v.kind != Val::VEC) { err = "RETURN_VEC type"; return false; } return true; }
                case 0x09: return true;
                case 0x0a: {
                    double n; if (!popNum(n)) return false;
                    if (ins.operand < 1 || ins.operand > 28) { err = "bad output id"; return false; }
                    bool found = false;
                    for (auto& kv : out.values) if (kv.first == (int)ins.operand) { kv.second = n; found = true; }
                    if (!found) out.values.push_back({(int)ins.operand, n});
                    next(); break;
                }
                case 0x10: { double b, a; if (!popNum(b) || !popNum(a)) return false; pushNum(a + b); next(); break; }
                case 0x11: { double b, a; if (!popNum(b) || !popNum(a)) return false; pushNum(a - b); next(); break; }
                case 0x12: { double b, a; if (!popNum(b) || !popNum(a)) return false; pushNum(a * b); next(); break; }
                case 0x13: { double b, a; if (!popNum(b) || !popNum(a)) return false; pushNum(a / b); next(); break; }
                case 0x14: { double b, a; if (!popNum(b) || !popNum(a)) return false; pushNum(std::fmod(a, b)); next(); break; }
                case 0x15: { double a; if (!popNum(a)) return false; pushNum(-a); next(); break; }
                case 0x16: { double a; if (!popNum(a)) return false; pushNum(std::fabs(a)); next(); break; }
                case 0x17: { double a; if (!popNum(a)) return false; pushNum(std::sqrt(a)); next(); break; }
                case 0x18: { double a; if (!popNum(a)) return false; pushNum(std::sin(a)); next(); break; }
                case 0x19: { double a; if (!popNum(a)) return false; pushNum(std::cos(a)); next(); break; }
                case 0x1a: { double b, a; if (!popNum(b) || !popNum(a)) return false; pushNum(std::atan2(a, b)); next(); break; }
                case 0x1b: { double a; if (!popNum(a)) return false; pushNum(std::floor(a)); next(); break; }
                case 0x1c: { double a; if (!popNum(a)) return false; pushNum(std::floor(a + 0.5)); next(); break; }
                case 0x1d: { double b, a; if (!popNum(b) || !popNum(a)) return false; pushNum(std::min(a, b)); next(); break; }
                case 0x1e: { double b, a; if (!popNum(b) || !popNum(a)) return false; pushNum(std::max(a, b)); next(); break; }
                case 0x20: case 0x21: case 0x22: case 0x23: case 0x24: case 0x25: {
                    double b, a; if (!popNum(b) || !popNum(a)) return false;
                    bool r = ins.op == 0x20 ? a < b : ins.op == 0x21 ? a <= b : ins.op == 0x22 ? a > b : ins.op == 0x23 ? a >= b : ins.op == 0x24 ? a == b : a != b;
                    st.push_back(Val::boolean(r)); next(); break;
                }
                case 0x26: case 0x27: {
                    Val b, a; if (!pop(b) || !pop(a)) return false;
                    if (a.kind != Val::BOOL || b.kind != Val::BOOL) { err = "boolean op type"; return false; }
                    st.push_back(Val::boolean(ins.op == 0x26 ? (a.b && b.b) : (a.b || b.b))); next(); break;
                }
                case 0x28: { Val a; if (!pop(a)) return false; if (a.kind != Val::BOOL) { err = "NOT type"; return false; } st.push_back(Val::boolean(!a.b)); next(); break; }
                case 0x29: pc = ins.operand; break;
                case 0x2a: { Val a; if (!pop(a)) return false; if (a.kind != Val::BOOL) { err = "JZ type"; return false; } if (!a.b) pc = ins.operand; else next(); break; }
                case 0x2b: { Val a; if (!pop(a)) return false; if (a.kind != Val::BOOL) { err = "JNZ type"; return false; } if (a.b) pc = ins.operand; else next(); break; }
                case 0x30: { double z, y, x; if (!popNum(z) || !popNum(y) || !popNum(x)) return false; st.push_back(Val::vec({x, y, z})); next(); break; }
                case 0x31: case 0x32: case 0x33: { Vec3 a; if (!popVec(a)) return false; pushNum(ins.op == 0x31 ? a.x : ins.op == 0x32 ? a.y : a.z); next(); break; }
                case 0x34: { Vec3 b, a; if (!popVec(b) || !popVec(a)) return false; st.push_back(Val::vec({a.x + b.x, a.y + b.y, a.z + b.z})); next(); break; }
                case 0x35: { Vec3 b, a; if (!popVec(b) || !popVec(a)) return false; st.push_back(Val::vec({a.x - b.x, a.y - b.y, a.z - b.z})); next(); break; }
                case 0x36: { double s; Vec3 a; if (!popNum(s) || !popVec(a)) return false; st.push_back(Val::vec({a.x * s, a.y * s, a.z * s})); next(); break; }
                case 0x37: { Vec3 b, a; if (!popVec(b) || !popVec(a)) return false; pushNum(a.x * b.x + a.y * b.y + a.z * b.z); next(); break; }
                case 0x38: { Vec3 b, a; if (!popVec(b) || !popVec(a)) return false; st.push_back(Val::vec({a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x})); next(); break; }
                case 0x39: { Vec3 a; if (!popVec(a)) return false; pushNum(std::sqrt(a.x * a.x + a.y * a.y + a.z * a.z)); next(); break; }
                case 0x3a: { Vec3 a; if (!popVec(a)) return false; st.push_back(Val::vec(vnorm(a))); next(); break; }
                case 0x3b: { double t; Vec3 b, a; if (!popNum(t) || !popVec(b) || !popVec(a)) return false; st.push_back(Val::vec({a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t})); next(); break; }
                case 0x40: { Vec3 a; if (!popVec(a)) return false; st.push_back(Val::vec(vproj(a))); next(); break; }
                case 0x41: { double x, b, a; if (!popNum(x) || !popNum(b) || !popNum(a)) return false; pushNum(jsSmooth(a, b, x)); next(); break; }
                case 0x42: { double c, b, a; if (!popNum(c) || !popNum(b) || !popNum(a)) return false; pushNum(0); next(); break; }
                case 0x43: {
                    const InValue& t0 = inputs.fields[39]; // rig.tail0 (id 39)
                    const InValue& ch = inputs.fields[18]; // rig.chest
                    Vec3 v = t0.kind == InValue::VEC && ch.kind == InValue::VEC ? Vec3{t0.v.x - ch.v.x, t0.v.y - ch.v.y, t0.v.z - ch.v.z} : Vec3{0, 0, 0};
                    st.push_back(Val::vec(vnorm(v))); next(); break;
                }
                case 0x44: { double t; if (!popNum(t)) return false; const InValue& sp = inputs.fields[19]; st.push_back(sp.kind == InValue::VEC ? Val::vec(sp.v) : Val::vec({0, 0, 0})); next(); break; }
                case 0x45: { double z, y, x; if (!popNum(z) || !popNum(y) || !popNum(x)) return false; const InValue& hd = inputs.fields[16]; Vec3 h = hd.kind == InValue::VEC ? hd.v : Vec3{0, 0, 0}; st.push_back(Val::vec({h.x + x, h.y + y, h.z + z})); next(); break; }
                case 0x50: if (!draw(ins.operand & 0xffu, st, ctx, prog.name, err)) return false; next(); break;
                case 0x5f: {
                    const Capability* cap = ins.operand < pack_.caps_.size() ? &pack_.caps_[ins.operand] : nullptr;
                    std::string id = cap ? cap->id : std::string();
                    bool active = !id.empty() && isKnownCapability(id) && ctx.skinCaps.count(id) && !ctx.disabled.count(id) && (!ctx.hasEnabled || ctx.enabled.count(id));
                    if (active) {
                        JValue c = JValue::obj(); c["op"] = JValue::str("capability"); c["capability"] = JValue::str(id);
                        ctx.commands.push_back(c);
                    } else {
                        ctx.skip(id.empty() ? ("unknown#" + std::to_string(ins.operand)) : id);
                    }
                    next(); break;
                }
                default: err = "unknown opcode " + std::to_string(ins.op) + " in " + prog.name; return false;
            }
            if (pc > code.size()) { err = "jump target out of range"; return false; }
        }
        err = "program fell off end: " + prog.name;
        return false;
    }

    bool draw(uint32_t sub, std::vector<Val>& st, RuntimeCtx& ctx, const std::string& hookName, std::string& err) const {
        auto pop = [&](Val& v) -> bool { if (st.empty()) { err = "draw stack underflow in " + hookName; return false; } v = st.back(); st.pop_back(); return true; };
        auto num = [&](double& out) -> bool {
            Val v; if (!pop(v)) return false;
            if (v.kind != Val::NUM) { err = "draw expects number in " + hookName; return false; }
            out = v.n; return true;
        };
        auto pushCmd = [&](const JValue& j) { ctx.commands.push_back(j); };
        DrawState& s = ctx.st;
        auto paintFill = [&](JValue& j) {
            if (s.hasFillGrad) j["gradient"] = s.fillGrad.toJson(); else j["color"] = JValue::color(s.fill);
        };
        switch (sub) {
            case 0: ctx.stack.push_back(s); { JValue j = JValue::obj(); j["op"] = JValue::str("save"); pushCmd(j); } return true;
            case 1: {
                if (ctx.stack.empty()) { err = "restore underflow"; return false; }
                s = ctx.stack.back(); ctx.stack.pop_back();
                JValue j = JValue::obj(); j["op"] = JValue::str("restore"); pushCmd(j); return true;
            }
            case 2: { JValue j = JValue::obj(); j["op"] = JValue::str("begin_path"); pushCmd(j); return true; }
            case 3: { JValue j = JValue::obj(); j["op"] = JValue::str("close_path"); pushCmd(j); return true; }
            case 4: { double y, x; if (!num(y) || !num(x)) return false; JValue j = JValue::obj(); j["op"] = JValue::str("move_to"); j["x"] = JValue::num(x); j["y"] = JValue::num(y); pushCmd(j); return true; }
            case 5: { double y, x; if (!num(y) || !num(x)) return false; JValue j = JValue::obj(); j["op"] = JValue::str("line_to"); j["x"] = JValue::num(x); j["y"] = JValue::num(y); pushCmd(j); return true; }
            case 6: { double y, x, cy, cx; if (!num(y) || !num(x) || !num(cy) || !num(cx)) return false; JValue j = JValue::obj(); j["op"] = JValue::str("quad_to"); j["cx"] = JValue::num(cx); j["cy"] = JValue::num(cy); j["x"] = JValue::num(x); j["y"] = JValue::num(y); pushCmd(j); return true; }
            case 7: {
                double a1, a0, r, y, x; if (!num(a1) || !num(a0) || !num(r) || !num(y) || !num(x)) return false;
                JValue j = JValue::obj(); j["op"] = JValue::str("arc"); j["x"] = JValue::num(x); j["y"] = JValue::num(y); j["radius"] = JValue::num(r);
                j["startAngle"] = JValue::num(a0); j["endAngle"] = JValue::num(a1); j["counterclockwise"] = JValue::boolean(false); pushCmd(j); return true;
            }
            case 8: { JValue j = JValue::obj(); j["op"] = JValue::str("fill"); paintFill(j); j["alpha"] = JValue::num(s.alpha); pushCmd(j); return true; }
            case 9: { JValue j = JValue::obj(); j["op"] = JValue::str("stroke"); j["color"] = JValue::color(s.stroke); j["alpha"] = JValue::num(s.alpha); j["lineWidth"] = JValue::num(s.lw); pushCmd(j); return true; }
            case 10: {
                double h, w, y, x; if (!num(h) || !num(w) || !num(y) || !num(x)) return false;
                JValue j = JValue::obj(); j["op"] = JValue::str("fill_rect"); j["x"] = JValue::num(x); j["y"] = JValue::num(y); j["width"] = JValue::num(w); j["height"] = JValue::num(h);
                paintFill(j); j["alpha"] = JValue::num(s.alpha); pushCmd(j); return true;
            }
            case 11: { JValue j = JValue::obj(); j["op"] = JValue::str("clip"); pushCmd(j); return true; }
            case 12: { Val c; if (!pop(c)) return false; s.fill = c.c; s.hasFillGrad = false; JValue j = JValue::obj(); j["op"] = JValue::str("set_fill"); j["color"] = JValue::color(s.fill); pushCmd(j); return true; }
            case 13: { Val c; if (!pop(c)) return false; s.stroke = c.c; JValue j = JValue::obj(); j["op"] = JValue::str("set_stroke"); j["color"] = JValue::color(s.stroke); pushCmd(j); return true; }
            case 14: { double w; if (!num(w)) return false; s.lw = w; JValue j = JValue::obj(); j["op"] = JValue::str("set_line_width"); j["width"] = JValue::num(s.lw); pushCmd(j); return true; }
            case 15: { double a; if (!num(a)) return false; s.alpha = std::max(0.0, std::min(1.0, a)); JValue j = JValue::obj(); j["op"] = JValue::str("set_alpha"); j["alpha"] = JValue::num(s.alpha); pushCmd(j); return true; }
            case 16: {
                double y1, x1, y0, x0; if (!num(y1) || !num(x1) || !num(y0) || !num(x0)) return false;
                Gradient g; g.type = "linear"; g.x0 = x0; g.y0 = y0; g.x1 = x1; g.y1 = y1; ctx.grads.push_back(g); st.push_back(Val::grad((int)ctx.grads.size() - 1)); return true;
            }
            case 17: {
                double r1, y1, x1, r0, y0, x0; if (!num(r1) || !num(y1) || !num(x1) || !num(r0) || !num(y0) || !num(x0)) return false;
                Gradient g; g.type = "radial"; g.x0 = x0; g.y0 = y0; g.r0 = r0; g.x1 = x1; g.y1 = y1; g.r1 = r1; ctx.grads.push_back(g); st.push_back(Val::grad((int)ctx.grads.size() - 1)); return true;
            }
            case 18: {
                Val c, t, g; if (!pop(c) || !pop(t) || !pop(g)) return false;
                if (g.kind != Val::GRAD || g.g < 0 || (size_t)g.g >= ctx.grads.size() || c.kind != Val::COLOR || t.kind != Val::NUM) { err = "grad add stop type"; return false; }
                ctx.grads[g.g].stops.push_back({std::max(0.0, std::min(1.0, t.n)), c.c}); return true;
            }
            case 19: {
                Val g; if (!pop(g)) return false;
                if (g.kind != Val::GRAD || g.g < 0 || (size_t)g.g >= ctx.grads.size()) { err = "set fill grad type"; return false; }
                s.fillGrad = ctx.grads[g.g]; s.hasFillGrad = true;
                JValue j = JValue::obj(); j["op"] = JValue::str("set_fill_gradient"); j["gradient"] = s.fillGrad.toJson(); pushCmd(j); return true;
            }
            default: err = "bad DRAW sub-op " + std::to_string(sub); return false;
        }
    }

    // Hook execution order per family (canonical lowering order).
    std::vector<const HookProgram*> hooksForSkin(const Skin& skin) const {
        static const std::map<std::string, std::vector<std::string>> order = {
            {"standard", {}}, {"calico", {"paint"}}, {"golden_shaded", {"paint"}},
            {"panda", {"ears","skull","paint","face"}}, {"maodie", {"ears","paint","face"}},
            {"canine", {"pose","ears","skull","paint"}}, {"canine_upstream", {"pose","ears","skull","lumps","paint"}},
            {"hamster", {"pose","ears","skull","paint","face"}}, {"rabbit", {"skull","ears","lumps","pose","paint","face"}},
            {"silver", {"pose","ears","paint","face","tailPaint"}}, {"devon", {"pose","ears","tailShape","paint","face"}},
            {"longhair", {"pose","ears","lumps","tailRadius","paint","face"}}};
        std::vector<const HookProgram*> out;
        auto it = order.find(skin.hookFamily);
        if (it == order.end()) return out;
        for (const auto& kind : it->second) {
            std::string name = skin.hookFamily + "." + kind;
            for (const auto& h : pack_.hooks_) if (h.name == name) { out.push_back(&h); break; }
        }
        return out;
    }

    JValue resolveEventSlot(const Skin& skin, const std::string& slotName, bool& found) const {
        found = false;
        const EventSlot* slot = nullptr;
        for (const auto& s : pack_.eventSlots_) if (s.slot == slotName) { slot = &s; break; }
        if (!slot) return JValue::null();
        for (uint32_t idx = 0; idx < slot->candidateCount; idx++) {
            uint32_t ci = slot->candidateStart + idx;
            if (ci >= pack_.eventCandidates_.size()) break;
            const EventCandidate& c = pack_.eventCandidates_[ci];
            if (c.role != slot->role) continue;
            const Clip* clip = nullptr;
            for (const auto& cl : skin.clips) if (cl.id == c.clipId || cl.contract == c.clipId) { clip = &cl; break; }
            if (!clip) continue;
            JValue j = JValue::obj();
            j["slot"] = JValue::str(slot->slot); j["role"] = JValue::str(c.role); j["clipId"] = JValue::str(clip->id);
            j["candidateIndex"] = JValue::num((double)ci); j["priority"] = JValue::num((double)c.priority);
            found = true; return j;
        }
        found = true; return JValue::null();
    }

    // L1 eval. disabledCaps from CC_PROTOCOL_DISABLE_CAPABILITIES; env disabled.
    bool evalRequest(const JValue& envelope, const std::set<std::string>& disabledCaps, JValue& response, std::string& err) const {
        if (!envelope.isObj()) { err = "envelope must be object"; return false; }
        if (envelope.has("protocolVersion") && envelope.get("protocolVersion").numOr(0) != 1) { err = "unsupported protocolVersion"; return false; }
        const JValue& req = envelope.has("request") ? envelope.get("request") : envelope;
        std::string packPath = envelope.get("packPath").isStr() ? envelope.get("packPath").s : std::string();
        const Pack* pack = &pack_;
        Pack localPack;
        if (req.has("packPath") && req.get("packPath").isStr() && req.get("packPath").s != packPath) {
            if (!Pack::loadFile(req.get("packPath").s, localPack, err)) return false;
            pack = &localPack;
        }
        std::string skinKey = req.get("skinKey").isStr() ? req.get("skinKey").s : std::string();
        std::string clipReq = req.get("clipId").isStr() ? req.get("clipId").s : std::string();
        const Skin* skin = pack->findSkin(skinKey);
        if (!skin) { err = "unknown skin " + skinKey; return false; }
        const Clip* clip = pack->findClip(*skin, clipReq);
        if (!clip) { err = "clip " + clipReq + " not found for skin " + skinKey; return false; }
        int yawIndex = (int)req.get("yawIndex").numOr(0), direction = (int)req.get("direction").numOr(1), frameNo = (int)req.get("frame").numOr(0);
        int dirs = std::max(1, direction);
        if (clip->frameCount % (uint32_t)dirs != 0) { err = "clip frameCount not divisible by direction"; return false; }
        uint32_t count = clip->frameCount / (uint32_t)dirs;
        if (yawIndex < 0 || yawIndex >= dirs) { err = "yawIndex out of range"; return false; }
        if (frameNo < 0 || (uint32_t)frameNo >= count) { err = "frame out of range"; return false; }
        uint32_t abs = (uint32_t)yawIndex * count + (uint32_t)frameNo;
        InputSnapshot inputs;
        if (!buildInputs(*skin, *clip, abs, inputs, err)) return false;

        RuntimeCtx ctx;
        ctx.pack = pack; ctx.skin = skin; ctx.disabled = disabledCaps; ctx.skinCaps.insert(skin->caps.begin(), skin->caps.end());
        if (req.has("useCapabilities") && req.get("useCapabilities").isArr()) {
            ctx.hasEnabled = true;
            for (const auto& v : req.get("useCapabilities").a) if (v.isStr()) {
                bool inPack = false; for (const auto& c : pack->caps_) if (c.id == v.s) { inPack = true; break; }
                if (inPack) ctx.enabled.insert(v.s);
            }
        }
        JValue hookOutputs = JValue::obj();
        for (const HookProgram* hp : hooksForSkin(*skin)) {
            HookOut out;
            if (!runProgram(*hp, inputs, ctx, out, err)) return false;
            if (!out.values.empty()) {
                JValue ho = JValue::obj();
                const auto& on = outputNames();
                for (const auto& kv : out.values) ho[on[kv.first - 1]] = JValue::num(kv.second);
                hookOutputs[hp->name] = ho;
            }
        }
        JValue result = JValue::obj();
        result["skinKey"] = JValue::str(skin->key); result["clipId"] = JValue::str(clipReq);
        result["yawIndex"] = JValue::num(yawIndex); result["direction"] = JValue::num(direction); result["frame"] = JValue::num(frameNo);
        JValue pose = JValue::arr(); for (double x : inputs.pose) pose.push(JValue::num(x)); result["pose"] = pose;
        auto vecJ = [](const SVec& v) { JValue a = JValue::arr(); a.push(JValue::num(v.x)); a.push(JValue::num(v.y)); a.push(JValue::num(v.z)); return a; };
        auto vecO = [](const SVec& v) { JValue o = JValue::obj(); o["x"] = JValue::num(v.x); o["y"] = JValue::num(v.y); o["z"] = JValue::num(v.z); return o; };
        const Skeleton& sk = inputs.sk;
        JValue skeleton = JValue::obj();
        skeleton["root"] = vecO(sk.root); skeleton["pelvis"] = vecO(sk.pelvis); skeleton["spine"] = vecO(sk.spine);
        skeleton["chest"] = vecO(sk.chest); skeleton["head"] = vecO(sk.head);
        { JValue e = JValue::obj(); e["base"] = vecO(sk.earL.base); e["tip"] = vecO(sk.earL.tip); skeleton["earL"] = e; }
        { JValue e = JValue::obj(); e["base"] = vecO(sk.earR.base); e["tip"] = vecO(sk.earR.tip); skeleton["earR"] = e; }
        auto legJ = [&](const LegNode& l) { JValue e = JValue::obj(); e["knee"] = vecO(l.knee); e["paw"] = vecO(l.paw); e["foot"] = vecO(l.foot); return e; };
        skeleton["legFL"] = legJ(sk.legFL); skeleton["legFR"] = legJ(sk.legFR); skeleton["legBL"] = legJ(sk.legBL); skeleton["legBR"] = legJ(sk.legBR);
        { JValue t = JValue::obj(); t["t0"] = vecO(sk.tail[0]); t["t3"] = vecO(sk.tail[3]); t["t6"] = vecO(sk.tail[6]); t["t12"] = vecO(sk.tail[12]); skeleton["tail"] = t; }
        skeleton["headAxisX"] = vecO(sk.hx); skeleton["headAxisY"] = vecO(sk.hy); skeleton["headAxisZ"] = vecO(sk.hz);
        result["skeleton"] = skeleton;
        JValue geometry = JValue::obj();
        geometry["width"] = JValue::num(600); geometry["height"] = JValue::num(600);
        JValue anchor = JValue::arr(); anchor.push(JValue::num(300)); anchor.push(JValue::num(300)); geometry["anchor"] = anchor;
        geometry["scale"] = JValue::num(2 * (skin->animalScale != 0 ? skin->animalScale : 1.0)); geometry["elevationDeg"] = JValue::num(22);
        JValue gf = JValue::obj(); gf["board"] = JValue::num(inputs.board); gf["height"] = JValue::num(inputs.height); gf["fold"] = JValue::num(inputs.fold); geometry["frame"] = gf;
        result["geometry"] = geometry;
        JValue cmds = JValue::arr(); for (const auto& c : ctx.commands) cmds.push(c); result["drawCommands"] = cmds;
        if (!hookOutputs.o.empty()) result["hookOutputs"] = hookOutputs;
        if (req.has("eventSlot") && req.get("eventSlot").isStr()) {
            bool found = false; JValue sel = resolveEventSlot(*skin, req.get("eventSlot").s, found);
            if (found) result["selectedSlot"] = sel;
        }
        JValue skipped = JValue::arr(), warnings = JValue::arr();
        for (const auto& w : pack->loadWarnings_) warnings.push(w.toJson());
        for (const auto& s : ctx.skipped) {
            skipped.push(JValue::str(s));
            JValue w = JValue::obj(); w["code"] = JValue::str("capability_skipped"); w["capability"] = JValue::str(s); warnings.push(w);
        }
        response = JValue::obj();
        response["protocolVersion"] = JValue::num(1); response["command"] = JValue::str("eval"); response["ok"] = JValue::boolean(true);
        response["result"] = result; response["skippedCapabilities"] = skipped; response["warnings"] = warnings;
        return true;
    }

private:
    const Pack& pack_;
};

} // namespace ccpack

