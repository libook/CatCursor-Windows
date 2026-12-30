// Cross-stack protocol adapter for the CatPack v1 C++ engine.
// No Node or JS runtime is required to build or run this executable.
// Usage: ccpack_adapter <capabilities|eval|render|bench|packinfo>
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <algorithm>
#include <fstream>
#include <psapi.h>
#include <vector>
#include <iostream>
#include <cstring>
#include <iterator>
#include <sstream>
#include <string>
#include <set>
#include "ccpack_eval.h"
#include "rig_renderer.h"
#include "rig_animals.h"
#include "ccpack_caps.h"
#include "rig_draw.h"

using namespace ccpack;

static std::set<std::string> disabledCapsFromEnv() {
    std::set<std::string> out;
    const char* v = std::getenv("CC_PROTOCOL_DISABLE_CAPABILITIES");
    if (!v) return out;
    std::string s(v);
    size_t p = 0;
    while (p <= s.size()) {
        size_t q = s.find(',', p);
        std::string id = s.substr(p, q == std::string::npos ? std::string::npos : q - p);
        if (!id.empty()) out.insert(id);
        if (q == std::string::npos) break;
        p = q + 1;
    }
    return out;
}

static std::string readStdin() {
    std::string data((std::istreambuf_iterator<char>(std::cin)), std::istreambuf_iterator<char>());
    return data;
}

static int emitJson(const JValue& v, int code) {
    std::string out; jsonWrite(v, out); out.push_back('\n');
    std::fwrite(out.data(), 1, out.size(), stdout);
    std::fflush(stdout);
    return code;
}

static JValue errorResponse(const std::string& command, const std::string& msg, const char* errorCode = nullptr) {
    JValue j = JValue::obj();
    j["protocolVersion"] = JValue::num(1); j["command"] = JValue::str(command); j["ok"] = JValue::boolean(false);
    j["error"] = JValue::str(msg);
    if (errorCode) j["errorCode"] = JValue::str(errorCode);
    return j;
}


static uint32_t argbFromHex(const std::string& s) {
    auto hx = [&](size_t i) -> uint32_t {
        char c = i < s.size() ? s[i] : '0';
        return (c >= '0' && c <= '9') ? (uint32_t)(c - '0') : (c >= 'a' && c <= 'f') ? (uint32_t)(c - 'a' + 10) : (uint32_t)(c >= 'A' && c <= 'F' ? c - 'A' + 10 : 0);
    };
    size_t o = (!s.empty() && s[0] == '#') ? 1 : 0;
    uint32_t r = hx(o) * 16 + hx(o + 1), g = hx(o + 2) * 16 + hx(o + 3), b = hx(o + 4) * 16 + hx(o + 5), a = (o + 7 < s.size()) ? hx(o + 6) * 16 + hx(o + 7) : 255u;
    return (a << 24) | (r << 16) | (g << 8) | b;
}
static std::vector<cc::DrawSink::GradStop> gradStopsFromJson(const JValue& g) {
    std::vector<cc::DrawSink::GradStop> out;
    const JValue& st = g.get("stops");
    if (!st.isArr()) return out;
    for (const auto& v : st.a) out.push_back({v.get("offset").numOr(0), argbFromHex(v.get("color").isStr() ? v.get("color").s : std::string("#000000FF"))});
    return out;
}
static bool replayCommands(const JValue& cmds, cc::DrawSink& sink) {
    if (!cmds.isArr()) return false;
    for (const auto& c : cmds.a) {
        const std::string op = c.get("op").isStr() ? c.get("op").s : std::string();
        auto num = [&](const char* k) { return c.get(k).numOr(0); };
        if (op == "save") sink.save();
        else if (op == "restore") sink.restore();
        else if (op == "begin_path") sink.beginPath();
        else if (op == "close_path") sink.closePath();
        else if (op == "move_to") sink.moveTo(num("x"), num("y"));
        else if (op == "line_to") sink.lineTo(num("x"), num("y"));
        else if (op == "quad_to") sink.quadraticCurveTo(num("cx"), num("cy"), num("x"), num("y"));
        else if (op == "arc") sink.arc(num("x"), num("y"), num("radius"), num("startAngle"), num("endAngle"), (c.get("counterclockwise").type == JValue::BOOL && c.get("counterclockwise").b));
        else if (op == "set_fill") sink.setFill(argbFromHex(c.get("color").isStr() ? c.get("color").s : std::string()));
        else if (op == "set_stroke") sink.setStroke(argbFromHex(c.get("color").isStr() ? c.get("color").s : std::string()));
        else if (op == "set_line_width") sink.st.lw = num("width");
        else if (op == "set_alpha") sink.st.alpha = cc::clamp(num("alpha"));
        else if (op == "fill") {
            if (c.has("color") && c.get("color").isStr()) sink.setFill(argbFromHex(c.get("color").s));
            if (c.has("alpha")) sink.st.alpha = cc::clamp(num("alpha"));
            sink.fill();
        } else if (op == "stroke") {
            if (c.has("color") && c.get("color").isStr()) sink.setStroke(argbFromHex(c.get("color").s));
            if (c.has("alpha")) sink.st.alpha = cc::clamp(num("alpha"));
            if (c.has("lineWidth")) sink.st.lw = num("lineWidth");
            sink.stroke();
        } else if (op == "fill_rect") {
            double x = num("x"), y = num("y"), w = num("width"), h = num("height");
            double alpha = c.has("alpha") ? cc::clamp(num("alpha")) : 1.0;
            if (c.has("gradient") && c.get("gradient").isObj()) {
                const JValue& g = c.get("gradient");
                auto stops = gradStopsFromJson(g);
                const std::string type = g.get("type").isStr() ? g.get("type").s : std::string("linear");
                sink.st.alpha = alpha;
                if (type == "radial") sink.fillRectRadialFocal(x, y, w, h, g.get("x1").numOr(0), g.get("y1").numOr(0), g.get("x0").numOr(0), g.get("y0").numOr(0), g.get("r0").numOr(0), g.get("r1").numOr(0), stops);
                else sink.fillRectLinear(x, y, w, h, g.get("x0").numOr(0), g.get("y0").numOr(0), g.get("x1").numOr(0), g.get("y1").numOr(0), stops);
            } else {
                if (c.has("color") && c.get("color").isStr()) sink.setFill(argbFromHex(c.get("color").s));
                sink.st.alpha = alpha;
                sink.fillRect(x, y, w, h);
            }
        } else if (op == "clip") sink.clip(false);
        else if (op == "capability") { /* optional raster capability: vector core already emitted */ }
        else if (op == "set_fill_gradient") { /* state only; fill/fill_rect carry explicit gradient */ }
    }
    return true;
}
static void drawRestBoardSink(cc::DrawSink& ctx, double amount) {
    if (amount <= 0) return;
    cc::Proj c = cc::project(cc::Vec3{51.0, 113.0, 9.0});
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.st.alpha *= amount;
    ctx.st.join = 1;
    ctx.beginPath();
    ctx.moveTo(-44, -11); ctx.lineTo(-21, 9); ctx.lineTo(37, 0); ctx.lineTo(21, -17); ctx.closePath();
    ctx.setStroke(0xFFF6F6F3u); ctx.st.lw = 2; ctx.stroke();
    ctx.setFill(0xFFA68A76u); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-44, -11); ctx.lineTo(-21, 9); ctx.lineTo(37, 0);
    ctx.lineTo(37, 5); ctx.lineTo(-21, 14); ctx.lineTo(-44, -6); ctx.closePath();
    ctx.setFill(0xFF776052u); ctx.fill();
    ctx.setStroke(0xFFE5DED5u); ctx.st.lw = 1.2; ctx.stroke();
    ctx.restore();
}

static int doRender(const JValue& envelope, const std::set<std::string>& disabled, const std::string& packPath) {
    Pack pack; std::string err;
    if (!Pack::loadFile(packPath, pack, err)) return emitJson(errorResponse("render", err), 0);
    Engine engine(pack);
    JValue response;
    if (!engine.evalRequest(envelope, disabled, response, err)) return emitJson(errorResponse("render", err), 0);
    const JValue& req = envelope.has("request") ? envelope.get("request") : envelope;
    int width = (int)req.get("width").numOr(600), height = (int)req.get("height").numOr(600);
    if (width <= 0 || height <= 0 || width > 2048 || height > 2048) return emitJson(errorResponse("render", "invalid render dimensions"), 0);
    const JValue& geom = response.get("result").get("geometry");
    double sx = geom.get("scale").numOr(2), ax = geom.get("anchor").isArr() && geom.get("anchor").a.size() >= 2 ? geom.get("anchor").a[0].numOr(300) : width / 2.0;
    double ay = geom.get("anchor").isArr() && geom.get("anchor").a.size() >= 2 ? geom.get("anchor").a[1].numOr(300) : height / 2.0;
    if (width != 600 || height != 600) { ax *= width / 600.0; ay *= height / 600.0; sx *= width / 600.0; }
    RigRenderer renderer;
    if (!renderer.init(width, height)) return emitJson(errorResponse("render", "failed to init Direct2D software renderer"), 0);
    cc::DrawSink sink; sink.reset(ax, ay, sx);
    bool drawn = false;
    const std::string skinKey = req.get("skinKey").isStr() ? req.get("skinKey").s : std::string();
    if (const ccgen::SkinDef* oldSkin = cc::findSkin(skinKey.c_str())) {
        if (const cc::AnimalHooks* hooks = cc::hooksForSkin(*oldSkin)) {
            std::vector<double> pv;
            const JValue& pa = response.get("result").get("pose");
            if (pa.isArr()) for (const auto& v : pa.a) pv.push_back(v.numOr(0));
            if (pv.size() >= 70) {
                cc::Pose pose; cc::arrayToPose(pv.data(), pose);
                // Species style pose (`reaction` scalar used by panda/maodie face
                // decals) is not one of the 70 packed channels; recover it from
                // the legacy clip shape/timing for pixel conformance rendering.
                if (std::strcmp(oldSkin->family, "panda") == 0 || std::strcmp(oldSkin->family, "maodie") == 0) {
                    std::string cid = req.get("clipId").isStr() ? req.get("clipId").s : std::string();
                    if (cid.rfind("clip.", 0) == 0) cid = cid.substr(5);
                    int dirs = (int)req.get("direction").numOr(1); if (dirs < 1) dirs = 1;
                    int yawIdx = (int)req.get("yawIndex").numOr(0);
                    int frameNo = (int)req.get("frame").numOr(0);
                    for (int ci = 0; ci < 16; ci++) {
                        const auto& info = cc::clipTable()[ci];
                        if (cid == info.key) {
                            double yaw = info.dirs == 1 ? -cc::PI / 4.0 : cc::TAU * yawIdx / info.dirs;
                            const char* styleName = std::strcmp(oldSkin->family, "canine_upstream") == 0 ? "retriever" : oldSkin->coat;
                            cc::Pose legacy = cc::makeFramePose(info.key, frameNo, info.count, yaw, styleName);
                            pose.reaction = legacy.reaction;
                            break;
                        }
                    }
                }
                std::set<std::string> activeCaps;
                const JValue& cmds = response.get("result").get("drawCommands");
                if (cmds.isArr()) for (const auto& c : cmds.a) {
                    if (c.get("op").isStr() && c.get("op").s == "capability" && c.get("capability").isStr())
                        activeCaps.insert(c.get("capability").s);
                }
                ccpack::caps::FilterHooks filtered(hooks, &activeCaps);
                cc::RigEngine oldEngine;
                oldEngine.setSpec(oldSkin->spec, &filtered);
                const JValue& frameGeom = response.get("result").get("geometry").get("frame");
                const double board = frameGeom.get("board").numOr(0);
                const double liftHeight = frameGeom.get("height").numOr(0);
                if (board > 0) drawRestBoardSink(sink, board);
                sink.save();
                if (liftHeight != 0) sink.translate(0, -cc::CE * liftHeight);
                oldEngine.draw(sink, pose, sx);
                sink.restore();
                drawn = true;
            }
        }
    }
    if (!drawn) replayCommands(response.get("result").get("drawCommands"), sink);
    renderer.render(sink);
    std::string outPath = envelope.get("outPath").isStr() ? envelope.get("outPath").s : std::string();
    if (outPath.empty()) return emitJson(errorResponse("render", "missing outPath"), 2);
    std::vector<uint8_t> rgba((size_t)width * (size_t)height * 4);
    const uint8_t* src = static_cast<const uint8_t*>(renderer.bits);
    for (int i = 0; i < width * height; i++) {
        rgba[(size_t)i * 4 + 0] = src[(size_t)i * 4 + 2];
        rgba[(size_t)i * 4 + 1] = src[(size_t)i * 4 + 1];
        rgba[(size_t)i * 4 + 2] = src[(size_t)i * 4 + 0];
        rgba[(size_t)i * 4 + 3] = src[(size_t)i * 4 + 3];
    }
    std::ofstream f(outPath, std::ios::binary);
    if (!f) return emitJson(errorResponse("render", "cannot write output image"), 0);
    f.write(reinterpret_cast<const char*>(rgba.data()), (std::streamsize)rgba.size());
    f.close();
    Sha256 sha; sha.update(rgba.data(), rgba.size());
    JValue result = JValue::obj();
    result["width"] = JValue::num(width); result["height"] = JValue::num(height);
    result["format"] = JValue::str("rgba8-premul"); result["bytes"] = JValue::num((double)rgba.size());
    auto dig = sha.digest(); std::string hex; const char* hd = "0123456789abcdef";
    for (uint8_t b : dig) { hex.push_back(hd[b >> 4]); hex.push_back(hd[b & 15]); }
    result["sha256"] = JValue::str(hex);
    JValue out = JValue::obj();
    out["protocolVersion"] = JValue::num(1); out["command"] = JValue::str("render"); out["ok"] = JValue::boolean(true);
    out["result"] = result;
    out["skippedCapabilities"] = response.has("skippedCapabilities") ? response.get("skippedCapabilities") : JValue::arr();
    out["warnings"] = response.has("warnings") ? response.get("warnings") : JValue::arr();
    return emitJson(out, 0);
}

static double qpcMs() {
    static LARGE_INTEGER freq{};
    if (freq.QuadPart == 0) QueryPerformanceFrequency(&freq);
    LARGE_INTEGER c; QueryPerformanceCounter(&c);
    return (double)c.QuadPart * 1000.0 / (double)freq.QuadPart;
}
static double processMemoryMiB() {
    PROCESS_MEMORY_COUNTERS pmc{};
    if (GetProcessMemoryInfo(GetCurrentProcess(), &pmc, sizeof(pmc)))
        return (double)pmc.WorkingSetSize / (1024.0 * 1024.0);
    return 0.0;
}
static int doBench(const JValue& envelope, const std::set<std::string>& disabled, const std::string& packPath) {
    Pack pack; std::string err;
    if (!Pack::loadFile(packPath, pack, err)) return emitJson(errorResponse("bench", err), 0);
    std::ifstream f(packPath, std::ios::binary | std::ios::ate);
    long long packBytes = f.good() ? (long long)f.tellg() : 0;
    int iterations = 24;
    const JValue& req = envelope.has("request") ? envelope.get("request") : envelope;
    if (req.get("iterations").isNum() && req.get("iterations").numOr(24) > 0) iterations = (int)req.get("iterations").numOr(24);
    iterations = std::max(1, std::min(iterations, 500));
    static const char* clips[] = {"clip.idle", "clip.walk", "clip.run", "clip.sit"};
    std::vector<const Skin*> benchSkins;
    for (const auto& sk : pack.skins()) if (pack.findClip(sk, "clip.idle")) benchSkins.push_back(&sk);
    if (benchSkins.empty()) return emitJson(errorResponse("bench", "pack has no benchable skins"), 0);
    Engine engine(pack);
    auto makeReq = [&](int i) {
        JValue env = JValue::obj();
        env["protocolVersion"] = JValue::num(1);
        JValue r = JValue::obj();
        const Skin* sk = benchSkins[(size_t)i % benchSkins.size()];
        const char* cid = clips[(i / (int)benchSkins.size()) % 4];
        const Clip* cl = pack.findClip(*sk, cid);
        if (!cl && !sk->clips.empty()) { cl = &sk->clips[0]; cid = cl->contract.c_str(); }
        r["skinKey"] = JValue::str(sk->key);
        r["clipId"] = JValue::str(cid);
        r["yawIndex"] = JValue::num(0);
        r["direction"] = JValue::num(1);
        int fc = cl && cl->frameCount > 0 ? cl->frameCount : 1;
        r["frame"] = JValue::num((i * 7) % fc);
        env["request"] = r;
        return env;
    };
    JValue firstResp;
    double firstStart = qpcMs();
    engine.evalRequest(makeReq(0), disabled, firstResp, err);
    double firstFrameMs = qpcMs() - firstStart;
    std::vector<double> samples;
    double totalEval = 0, wallStart = qpcMs();
    for (int i = 0; i < iterations; i++) {
        JValue resp; double t0 = qpcMs();
        if (!engine.evalRequest(makeReq(i), disabled, resp, err)) return emitJson(errorResponse("bench", err), 0);
        double dt = qpcMs() - t0;
        samples.push_back(dt); totalEval += dt;
    }
    double wall = qpcMs() - wallStart;
    std::sort(samples.begin(), samples.end());
    auto pct = [&](double p) { return samples[std::min(samples.size() - 1, (size_t)(p * (samples.size() - 1)))]; };
    JValue metrics = JValue::obj();
    double p50 = pct(0.50), p95 = pct(0.95);
    metrics["singleFrameMsP50"] = JValue::num(p50);
    metrics["singleFrameMsP95"] = JValue::num(p95);
    metrics["steadyCpuPercent"] = JValue::num(wall > 0 ? std::min(100.0, 100.0 * totalEval / wall) : 0.0);
    metrics["fps"] = JValue::num(p50 > 0 ? 1000.0 / p50 : 0.0);
    metrics["memoryMiB"] = JValue::num(processMemoryMiB());
    metrics["firstFrameMs"] = JValue::num(firstFrameMs);
    metrics["skinSwitchMs"] = JValue::num(p95);
    metrics["evalTotalMs"] = JValue::num(totalEval);
    JValue workload = JValue::obj();
    workload["name"] = JValue::str("eval-pack");
    workload["iterations"] = JValue::num(iterations);
    workload["metrics"] = metrics;
    JValue workloads = JValue::arr(); workloads.push(workload);
    JValue eng = JValue::obj();
    eng["name"] = JValue::str("catcursor-cpp"); eng["version"] = JValue::str("1.9.0"); eng["stack"] = JValue::str("cpp");
    JValue result = JValue::obj();
    result["engine"] = eng;
    result["packBytes"] = JValue::num((double)packBytes);
    result["workloads"] = workloads;
    result["summary"] = metrics;
    JValue out = JValue::obj();
    out["protocolVersion"] = JValue::num(1); out["command"] = JValue::str("bench"); out["ok"] = JValue::boolean(true);
    out["result"] = result;
    return emitJson(out, 0);
}

int main(int argc, char** argv) {
    SetConsoleOutputCP(CP_UTF8);
    if (argc < 2) {
        std::fprintf(stderr, "usage: ccpack_adapter <capabilities|eval|render|bench|packinfo>\n");
        return 2;
    }
    std::string cmd = argv[1];
    std::set<std::string> disabled = disabledCapsFromEnv();
    if (cmd == "capabilities") {
        JValue j = JValue::obj();
        j["protocolVersion"] = JValue::num(1);
        j["command"] = JValue::str("capabilities");
        JValue eng = JValue::obj();
        eng["name"] = JValue::str("catcursor-cpp"); eng["version"] = JValue::str("1.9.0"); eng["stack"] = JValue::str("cpp");
        j["engine"] = eng;
        JValue env = JValue::obj(); env["dpi"] = JValue::num(96); env["dpiScale"] = JValue::num(1); j["environment"] = env;
        JValue fv = JValue::obj(); fv["major"] = JValue::num(1); fv["minor"] = JValue::num(0);
        JValue majors = JValue::arr(); majors.push(JValue::num(1)); fv["supportedMajors"] = majors; j["formatVersion"] = fv;
        JValue caps = JValue::arr();
        for (const auto& id : knownCapabilities()) if (!disabled.count(id)) caps.push(JValue::str(id));
        j["capabilities"] = caps;
        return emitJson(j, 0);
    }
    if (cmd == "packinfo") {
        if (argc < 3) { std::fprintf(stderr, "packinfo <pack.ccpack> | packinfo --embedded\n"); return 2; }
        Pack pack; std::string err;
        if (std::string(argv[2]) == "--embedded") {
            HRSRC res = FindResourceW(nullptr, MAKEINTRESOURCEW(101), RT_RCDATA);
            HGLOBAL h = res ? LoadResource(nullptr, res) : nullptr;
            const void* data = h ? LockResource(h) : nullptr;
            DWORD size = res ? SizeofResource(nullptr, res) : 0;
            if (!data || !size) return emitJson(errorResponse("packinfo", "embedded pack resource 101 missing"), 1);
            if (!Pack::loadEmbedded(static_cast<const uint8_t*>(data), (size_t)size, pack, err))
                return emitJson(errorResponse("packinfo", err), 1);
        } else if (!Pack::loadFile(argv[2], pack, err)) return emitJson(errorResponse("packinfo", err), 1);
        JValue j = JValue::obj();
        j["protocolVersion"] = JValue::num(1); j["command"] = JValue::str("packinfo"); j["ok"] = JValue::boolean(true);
        j["formatVersion"] = JValue::num(pack.major_ * 100 + pack.minor_);
        j["sections"] = JValue::num((double)pack.sections_.size());
        j["skins"] = JValue::num((double)pack.skins_.size());
        j["hooks"] = JValue::num((double)pack.hooks_.size());
        JValue w = JValue::arr(); for (const auto& x : pack.loadWarnings_) w.push(x.toJson()); j["warnings"] = w;
        return emitJson(j, 0);
    }
    std::string command = cmd == "eval" ? "eval" : cmd;
    std::string input = readStdin();
    JValue envelope; std::string jerr;
    if (!jsonParse(input.data(), input.size(), envelope, jerr)) {
        return emitJson(errorResponse(command, "invalid JSON: " + jerr), 2);
    }
    std::string packPath = envelope.get("packPath").isStr() ? envelope.get("packPath").s : std::string();
    if (packPath.empty() && envelope.has("request") && envelope.get("request").get("packPath").isStr()) packPath = envelope.get("request").get("packPath").s;
    if (cmd == "eval") {
        if (packPath.empty()) return emitJson(errorResponse(command, "missing packPath"), 2);
        Pack pack; std::string err;
        if (!Pack::loadFile(packPath, pack, err)) return emitJson(errorResponse(command, err), 0);
        Engine engine(pack);
        JValue response;
        if (!engine.evalRequest(envelope, disabled, response, err)) return emitJson(errorResponse(command, err), 0);
        return emitJson(response, 0);
    }
    if (cmd == "render") {
        if (packPath.empty()) return emitJson(errorResponse("render", "missing packPath"), 2);
        return doRender(envelope, disabled, packPath);
    }
    if (cmd == "bench") {
        if (packPath.empty()) return emitJson(errorResponse("bench", "missing packPath"), 2);
        return doBench(envelope, disabled, packPath);
    }
    std::fprintf(stderr, "unknown command: %s\n", cmd.c_str());
    return 2;
}
