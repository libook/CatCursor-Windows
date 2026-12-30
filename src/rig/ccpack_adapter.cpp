// Cross-stack protocol adapter for the CatPack v1 C++ engine.
// No Node or JS runtime is required to build or run this executable.
// Usage: ccpack_adapter <capabilities|eval|render|bench|packinfo>
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <iostream>
#include <iterator>
#include <sstream>
#include <string>
#include <set>
#include "ccpack_eval.h"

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
    if (cmd == "render" || cmd == "bench") {
        return emitJson(errorResponse(command, cmd + " is not implemented in the core-only adapter slice", "unsupported"), 3);
    }
    std::fprintf(stderr, "unknown command: %s\n", cmd.c_str());
    return 2;
}
