#pragma once
// Append-only persistent cache for runtime-rendered animation frames. Used by
// the low-CPU ("bake on demand") mode so the next run can reuse frames without
// touching the C++ vector rig again. Stored under %LOCALAPPDATA%, keyed by the
// executable's timestamp so rebuilding invalidates stale frames automatically.
#include <windows.h>
#include <algorithm>
#include <array>
#include <cstdint>
#include <cstdio>
#include <io.h>
#include <memory>
#include <string>
#include <unordered_map>
#include <vector>

class FrameDiskCache {
public:
    struct Frame {
        int x = 0, y = 0, w = 0, h = 0;
        std::vector<uint32_t> pixels;
    };

private:
    struct File {
        std::wstring path;
        FILE* fp = nullptr;
        bool valid = false;
        std::unordered_map<uint32_t, std::pair<int64_t, std::array<int, 4>>> index;
        ~File() { if (fp) std::fclose(fp); }
    };
#pragma pack(push, 1)
    struct Header { uint32_t magic; uint32_t version; };
    struct Rec { uint32_t id; int32_t x, y, w, h; uint32_t bytes; };
#pragma pack(pop)
    static constexpr uint32_t kMagic = 0x43464343; // 'CCFC'
    static constexpr uint32_t kVersion = 1;
    static constexpr size_t kMaxFiles = 8;
    static constexpr unsigned long long kMaxDirBytes = 160ull * 1024 * 1024;

    std::wstring dir_;
    bool ok_ = false;
    std::unordered_map<std::wstring, std::unique_ptr<File>> files_;

    static bool ensureDir(const std::wstring& path) {
        DWORD attr = GetFileAttributesW(path.c_str());
        if (attr != INVALID_FILE_ATTRIBUTES && (attr & FILE_ATTRIBUTE_DIRECTORY)) return true;
        size_t pos = 0;
        while ((pos = path.find_first_of(L"\\/", pos + 1)) != std::wstring::npos) {
            std::wstring part = path.substr(0, pos);
            if (part.size() == 2 && part[1] == L':') continue;
            if (!part.empty()) CreateDirectoryW(part.c_str(), nullptr);
        }
        return CreateDirectoryW(path.c_str(), nullptr) != FALSE ||
               GetLastError() == ERROR_ALREADY_EXISTS;
    }
    static void removeTree(const std::wstring& dir) {
        std::wstring pat = dir + L"\\*";
        WIN32_FIND_DATAW fd{};
        HANDLE h = FindFirstFileW(pat.c_str(), &fd);
        if (h == INVALID_HANDLE_VALUE) return;
        do {
            if (fd.cFileName[0] == L'.' && (!fd.cFileName[1] || (fd.cFileName[1] == L'.' && !fd.cFileName[2]))) continue;
            std::wstring p = dir + L"\\" + fd.cFileName;
            if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)
                removeTree(p);
            else {
                SetFileAttributesW(p.c_str(), FILE_ATTRIBUTE_NORMAL);
                DeleteFileW(p.c_str());
            }
        } while (FindNextFileW(h, &fd));
        FindClose(h);
        RemoveDirectoryW(dir.c_str());
    }
    void trimOldFiles(const std::wstring& keep) {
        struct Item { uint64_t time; unsigned long long size; std::wstring path; };
        std::vector<Item> items;
        unsigned long long total = 0;
        WIN32_FIND_DATAW fd{};
        HANDLE h = FindFirstFileW((dir_ + L"*.bin").c_str(), &fd);
        if (h == INVALID_HANDLE_VALUE) return;
        do {
            std::wstring p = dir_ + fd.cFileName;
            unsigned long long sz = (static_cast<unsigned long long>(fd.nFileSizeHigh) << 32) | fd.nFileSizeLow;
            uint64_t tm = (static_cast<uint64_t>(fd.ftLastWriteTime.dwHighDateTime) << 32) | fd.ftLastWriteTime.dwLowDateTime;
            items.push_back({tm, sz, p});
            total += sz;
        } while (FindNextFileW(h, &fd));
        FindClose(h);
        std::sort(items.begin(), items.end(), [](const Item& a, const Item& b) { return a.time < b.time; });
        size_t alive = items.size();
        for (const auto& it : items) {
            if (alive < kMaxFiles && total <= kMaxDirBytes) break;
            if (it.path.size() >= keep.size() &&
                _wcsicmp(it.path.c_str() + it.path.size() - keep.size(), keep.c_str()) == 0) continue;
            DeleteFileW(it.path.c_str());
            total = total > it.size ? total - it.size : 0;
            --alive;
        }
    }
    File* openFile(const std::wstring& name, bool allowCreate) {
        if (!ok_) return nullptr;
        auto it = files_.find(name);
        if (it != files_.end()) return it->second->valid ? it->second.get() : nullptr;
        std::wstring path = dir_ + name;
        FILE* fp = _wfopen(path.c_str(), L"r+b");
        bool created = false;
        if (!fp && allowCreate) {
            trimOldFiles(name);
            fp = _wfopen(path.c_str(), L"wb+");
            if (fp) {
                Header h{kMagic, kVersion};
                if (std::fwrite(&h, sizeof(h), 1, fp) != 1) { std::fclose(fp); fp = nullptr; }
                created = fp != nullptr;
            }
        }
        if (!fp) return nullptr;
        auto f = std::make_unique<File>();
        f->path = path; f->fp = fp;
        if (created) {
            f->valid = true;
        } else {
            _fseeki64(fp, 0, SEEK_END);
            int64_t size = _ftelli64(fp);
            _fseeki64(fp, 0, SEEK_SET);
            Header h{};
            if (size < (int64_t)sizeof(Header) || std::fread(&h, sizeof(h), 1, fp) != 1 ||
                h.magic != kMagic || h.version != kVersion) {
                std::fclose(fp); f->fp = nullptr; f->valid = false;
                files_[name] = std::move(f); // don't reopen the bad file repeatedly
                return nullptr;
            }
            int64_t pos = (int64_t)sizeof(Header);
            while (pos + (int64_t)sizeof(Rec) <= size) {
                Rec r{};
                _fseeki64(fp, pos, SEEK_SET);
                if (std::fread(&r, sizeof(r), 1, fp) != 1) break;
                if (r.w <= 0 || r.h <= 0 || r.w > 2048 || r.h > 2048 ||
                    r.bytes != uint32_t(r.w) * uint32_t(r.h) * 4 ||
                    pos + (int64_t)sizeof(Rec) + (int64_t)r.bytes > size) break;
                f->index[r.id] = {pos + (int64_t)sizeof(Rec), {r.x, r.y, r.w, r.h}};
                pos += (int64_t)sizeof(Rec) + r.bytes;
            }
            if (pos < size) _chsize_s(_fileno(fp), (long)pos);
            f->valid = true;
        }
        File* raw = f.get();
        files_[name] = std::move(f);
        return raw;
    }
public:
    bool ok() const { return ok_; }
    bool init() {
        wchar_t local[MAX_PATH]{}, exe[MAX_PATH]{};
        if (!GetEnvironmentVariableW(L"LOCALAPPDATA", local, MAX_PATH)) return false;
        if (!GetModuleFileNameW(nullptr, exe, MAX_PATH)) return false;
        WIN32_FILE_ATTRIBUTE_DATA fad{};
        if (!GetFileAttributesExW(exe, GetFileExInfoStandard, &fad)) return false;
        uint64_t tag = (static_cast<uint64_t>(fad.ftLastWriteTime.dwHighDateTime) << 32) |
                       fad.ftLastWriteTime.dwLowDateTime;
        wchar_t tagName[32]{};
        swprintf_s(tagName, L"%016llx", static_cast<unsigned long long>(tag));
        std::wstring parent = std::wstring(local) + L"\\CatCursor\\frame-cache";
        if (!ensureDir(parent)) return false;
        // Drop caches from older builds so they cannot grow without bound.
        WIN32_FIND_DATAW fd{};
        HANDLE h = FindFirstFileW((parent + L"\\*").c_str(), &fd);
        if (h != INVALID_HANDLE_VALUE) {
            do {
                if (!(fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)) continue;
                if (fd.cFileName[0] == L'.') continue;
                if (_wcsicmp(fd.cFileName, tagName) == 0) continue;
                removeTree(parent + L"\\" + fd.cFileName);
            } while (FindNextFileW(h, &fd));
            FindClose(h);
        }
        dir_ = parent + L"\\" + tagName + L"\\";
        ok_ = ensureDir(parent + L"\\" + tagName);
        return ok_;
    }
    bool read(const std::wstring& name, uint32_t id, Frame& out, bool allowCreate) {
        File* f = openFile(name, allowCreate);
        if (!f) return false;
        auto it = f->index.find(id);
        if (it == f->index.end()) return false;
        int64_t off = it->second.first;
        auto dim = it->second.second;
        const uint32_t bytes = uint32_t(dim[2]) * uint32_t(dim[3]) * 4;
        out.pixels.resize(size_t(dim[2]) * dim[3]);
        _fseeki64(f->fp, off, SEEK_SET);
        if (std::fread(out.pixels.data(), 1, bytes, f->fp) != bytes) return false;
        out.x = dim[0]; out.y = dim[1]; out.w = dim[2]; out.h = dim[3];
        return true;
    }
    bool write(const std::wstring& name, uint32_t id, int x, int y, int w, int h, const uint32_t* pixels) {
        if (w <= 0 || h <= 0 || w > 2048 || h > 2048) return false;
        File* f = openFile(name, true);
        if (!f) return false;
        if (f->index.find(id) != f->index.end()) return true;
        const uint32_t bytes = uint32_t(w) * uint32_t(h) * 4;
        Rec r{id, x, y, w, h, bytes};
        _fseeki64(f->fp, 0, SEEK_END);
        int64_t pos = _ftelli64(f->fp);
        if (std::fwrite(&r, sizeof(r), 1, f->fp) != 1 ||
            std::fwrite(pixels, 1, bytes, f->fp) != bytes) return false;
        std::fflush(f->fp);
        f->index[id] = {pos + (int64_t)sizeof(Rec), {x, y, w, h}};
        return true;
    }
};