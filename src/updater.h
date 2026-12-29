#pragma once
// In-app updater: check dialog, download/verify zip, staged in-place replace
// with .bak rollback, and startup handling for a manually opened newer copy.
#include <windows.h>
#include <string>
#include <memory>
#include "updates.h"

namespace updater {
inline constexpr UINT kDialogReadyMessage=WM_APP+30;

// Best-effort removal of leftover temporary helper copies.
void cleanupTemp();
// Entry point for `--apply-update <target> <stage> <waitPid>`.
bool applyUpdateMain(const std::wstring& args,int& exitCode);
// Copies the current executable to %TEMP% and starts it in apply-update mode.
bool launchApplyUpdate(const std::wstring& target,const std::wstring& stage,DWORD waitPid);
// Prompts when a manually opened newer copy finds a remembered older install.
// Returns true when the app should quit (it handed over to the updater).
bool promptOpenedNewer(HWND owner);

class Dialog {
public:
    Dialog();
    ~Dialog();
    Dialog(const Dialog&)=delete;
    Dialog& operator=(const Dialog&)=delete;
    void show(HWND parent,const updates::CheckResult* prefetched=nullptr,HWND quitTarget=nullptr);
    bool isOpen() const;
    HWND hwnd() const;
    void close();
private:
    struct Impl;
    std::unique_ptr<Impl> impl;
};
} // namespace updater
