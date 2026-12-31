// Minimal dependency-free JSON value/parser/writer used by the CatPack v1
// C++ engine and its cross-stack adapter. No exceptions cross the module:
// parse failures return false and fill an error string.
#pragma once
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <map>
#include <string>
#include <vector>

namespace ccpack {

struct JValue {
    enum Type { NUL, BOOL, NUM, STR, ARR, OBJ } type = NUL;
    bool b = false;
    double n = 0;
    std::string s;
    std::vector<JValue> a;
    std::map<std::string, JValue> o;

    static JValue null() { return JValue(); }
    static JValue boolean(bool v) { JValue j; j.type = BOOL; j.b = v; return j; }
    static JValue num(double v) { JValue j; j.type = NUM; j.n = v; return j; }
    static JValue str(const std::string& v) { JValue j; j.type = STR; j.s = v; return j; }
    static JValue arr() { JValue j; j.type = ARR; return j; }
    static JValue obj() { JValue j; j.type = OBJ; return j; }
    static JValue color(uint32_t rgba) {
        char buf[16];
        std::snprintf(buf, sizeof(buf), "#%02X%02X%02X%02X", (rgba >> 24) & 255u, (rgba >> 16) & 255u, (rgba >> 8) & 255u, rgba & 255u);
        return str(buf);
    }
    bool isNull() const { return type == NUL; }
    bool isNum() const { return type == NUM; }
    bool isObj() const { return type == OBJ; }
    bool isArr() const { return type == ARR; }
    bool isStr() const { return type == STR; }
    bool has(const std::string& k) const { return type == OBJ && o.find(k) != o.end(); }
    const JValue& get(const std::string& k) const {
        static const JValue nil;
        if (type != OBJ) return nil;
        auto it = o.find(k);
        return it == o.end() ? nil : it->second;
    }
    JValue& operator[](const std::string& k) {
        if (type != OBJ) { type = OBJ; o.clear(); }
        return o[k];
    }
    void push(const JValue& v) { if (type != ARR) { type = ARR; a.clear(); } a.push_back(v); }
    double numOr(double d = 0) const { return type == NUM ? n : d; }
};

inline std::string jsonEscape(const std::string& in) {
    std::string out; out.reserve(in.size() + 8);
    for (unsigned char c : in) {
        switch (c) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (c < 0x20) { char b[8]; std::snprintf(b, sizeof(b), "\\u%04x", c); out += b; }
                else out.push_back((char)c);
        }
    }
    return out;
}

inline void jsonWrite(const JValue& v, std::string& out) {
    switch (v.type) {
        case JValue::NUL: out += "null"; break;
        case JValue::BOOL: out += v.b ? "true" : "false"; break;
        case JValue::NUM: {
            if (!std::isfinite(v.n)) { out += "null"; break; }
            char b[64];
            if (v.n == (double)(long long)v.n && std::fabs(v.n) < 9e15) std::snprintf(b, sizeof(b), "%lld", (long long)v.n);
            else std::snprintf(b, sizeof(b), "%.17g", v.n);
            out += b;
            break;
        }
        case JValue::STR: out += '"'; out += jsonEscape(v.s); out += '"'; break;
        case JValue::ARR: {
            out += '[';
            for (size_t i = 0; i < v.a.size(); i++) { if (i) out += ','; jsonWrite(v.a[i], out); }
            out += ']';
            break;
        }
        case JValue::OBJ: {
            out += '{';
            bool first = true;
            for (const auto& kv : v.o) {
                if (!first) out += ',';
                first = false;
                out += '"'; out += jsonEscape(kv.first); out += "\":"; jsonWrite(kv.second, out);
            }
            out += '}';
            break;
        }
    }
}

class JsonParser {
public:
    JsonParser(const char* p, size_t n) : s_(p), n_(n) {}
    bool parse(JValue& out, std::string& err) {
        skip();
        if (!value(out, err, 0)) return false;
        skip();
        if (pos_ != n_) { err = "trailing characters in JSON"; return false; }
        return true;
    }
private:
    const char* s_; size_t n_; size_t pos_ = 0;
    void skip() { while (pos_ < n_ && (s_[pos_] == ' ' || s_[pos_] == '\n' || s_[pos_] == '\r' || s_[pos_] == '\t')) pos_++; }
    bool value(JValue& out, std::string& err, int depth) {
        if (depth > 64) { err = "JSON nesting too deep"; return false; }
        skip();
        if (pos_ >= n_) { err = "unexpected end of JSON"; return false; }
        char c = s_[pos_];
        if (c == '{') return object(out, err, depth);
        if (c == '[') return array(out, err, depth);
        if (c == '"') { out.type = JValue::STR; return string(out.s, err); }
        if (c == 't' && pos_ + 4 <= n_ && !std::memcmp(s_ + pos_, "true", 4)) { pos_ += 4; out = JValue::boolean(true); return true; }
        if (c == 'f' && pos_ + 5 <= n_ && !std::memcmp(s_ + pos_, "false", 5)) { pos_ += 5; out = JValue::boolean(false); return true; }
        if (c == 'n' && pos_ + 4 <= n_ && !std::memcmp(s_ + pos_, "null", 4)) { pos_ += 4; out = JValue::null(); return true; }
        return number(out, err);
    }
    bool string(std::string& out, std::string& err) {
        if (pos_ >= n_ || s_[pos_] != '"') { err = "expected string"; return false; }
        pos_++; out.clear();
        while (pos_ < n_) {
            unsigned char c = (unsigned char)s_[pos_++];
            if (c == '"') return true;
            if (c == '\\') {
                if (pos_ >= n_) { err = "truncated escape"; return false; }
                char e = s_[pos_++];
                switch (e) {
                    case '"': out.push_back('"'); break;
                    case '\\': out.push_back('\\'); break;
                    case '/': out.push_back('/'); break;
                    case 'b': out.push_back('\b'); break;
                    case 'f': out.push_back('\f'); break;
                    case 'n': out.push_back('\n'); break;
                    case 'r': out.push_back('\r'); break;
                    case 't': out.push_back('\t'); break;
                    case 'u': {
                        if (pos_ + 4 > n_) { err = "truncated unicode escape"; return false; }
                        unsigned cp = 0;
                        for (int i = 0; i < 4; i++) {
                            char h = s_[pos_++]; cp <<= 4;
                            if (h >= '0' && h <= '9') cp |= (unsigned)(h - '0');
                            else if (h >= 'a' && h <= 'f') cp |= (unsigned)(h - 'a' + 10);
                            else if (h >= 'A' && h <= 'F') cp |= (unsigned)(h - 'A' + 10);
                            else { err = "bad unicode escape"; return false; }
                        }
                        if (cp < 0x80) out.push_back((char)cp);
                        else if (cp < 0x800) { out.push_back((char)(0xc0 | (cp >> 6))); out.push_back((char)(0x80 | (cp & 0x3f))); }
                        else { out.push_back((char)(0xe0 | (cp >> 12))); out.push_back((char)(0x80 | ((cp >> 6) & 0x3f))); out.push_back((char)(0x80 | (cp & 0x3f))); }
                        break;
                    }
                    default: err = "bad escape"; return false;
                }
            } else out.push_back((char)c);
        }
        err = "unterminated string"; return false;
    }
    bool number(JValue& out, std::string& err) {
        size_t start = pos_;
        if (pos_ < n_ && s_[pos_] == '-') pos_++;
        while (pos_ < n_ && ((s_[pos_] >= '0' && s_[pos_] <= '9') || s_[pos_] == '.' || s_[pos_] == 'e' || s_[pos_] == 'E' || s_[pos_] == '+' || s_[pos_] == '-')) pos_++;
        if (pos_ == start) { err = "unexpected token"; return false; }
        std::string tok(s_ + start, pos_ - start);
        char* end = nullptr;
        double d = std::strtod(tok.c_str(), &end);
        if (!end || *end) { err = "bad number"; return false; }
        out = JValue::num(d);
        return true;
    }
    bool array(JValue& out, std::string& err, int depth) {
        pos_++; out = JValue::arr(); skip();
        if (pos_ < n_ && s_[pos_] == ']') { pos_++; return true; }
        while (true) {
            JValue v;
            if (!value(v, err, depth + 1)) return false;
            out.a.push_back(v); skip();
            if (pos_ >= n_) { err = "unterminated array"; return false; }
            if (s_[pos_] == ',') { pos_++; continue; }
            if (s_[pos_] == ']') { pos_++; return true; }
            err = "expected , or ]"; return false;
        }
    }
    bool object(JValue& out, std::string& err, int depth) {
        pos_++; out = JValue::obj(); skip();
        if (pos_ < n_ && s_[pos_] == '}') { pos_++; return true; }
        while (true) {
            skip();
            std::string k;
            if (!string(k, err)) return false;
            skip();
            if (pos_ >= n_ || s_[pos_] != ':') { err = "expected :"; return false; }
            pos_++;
            JValue v;
            if (!value(v, err, depth + 1)) return false;
            out.o[k] = std::move(v); skip();
            if (pos_ >= n_) { err = "unterminated object"; return false; }
            if (s_[pos_] == ',') { pos_++; continue; }
            if (s_[pos_] == '}') { pos_++; return true; }
            err = "expected , or }"; return false;
        }
    }
};

inline bool jsonParse(const char* p, size_t n, JValue& out, std::string& err) {
    JsonParser parser(p, n);
    return parser.parse(out, err);
}

} // namespace ccpack
