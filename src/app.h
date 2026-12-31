#pragma once
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <shellapi.h>
#include <shellscalingapi.h>
#include <wtsapi32.h>
#include <commctrl.h>
#include <dwmapi.h>
#include <chrono>
#include <cstdlib>
#include <cstring>
#include <atomic>
#include <mutex>
#include <string>
#include <thread>
#include <vector>
#include <fstream>
#include <memory>
extern "C" {
#include <hidsdi.h>
#include <hidpi.h>
}
#include "graphics.h"
#include "laser.h"
#include "startup.h"
#include "sounds.h"
#include "updates.h"
#include "installation.h"
#include "updater.h"
#include "volume.h"
#include "messages.h"
#include "gesture.h"
#include "pet.h"

constexpr int kSettingsDialog=300;
enum SettingsControl {
    CtlCoat=1001, CtlSize, CtlOpacity, CtlOpacityLabel, CtlPointer,
    CtlShapes, CtlSounds, CtlEconomy, CtlStartup, CtlPause, CtlClose, CtlHint,
    CtlLanguage, CtlLblLanguage, CtlLblCoat, CtlLblSize, CtlLblOpacity, CtlLblPointer,
    CtlUpdates, CtlRate, CtlLblRate, CtlAutoQuiet,
    CtlTightFollow=1030, CtlTightSit, CtlTightProne, CtlTightWake,
    CtlTightRest, CtlTightDizzy, CtlTightBoard, CtlCheckUpdates, CtlVersion
};
enum FpsMode { FpsAuto=0, Fps60=1, Fps30=2 };
constexpr UINT kRateAuto=140,kRate60=141,kRate30=142;
constexpr UINT kAutoQuietMenu=9;
extern bool gEnglish;
inline const wchar_t* tr(const wchar_t* chinese,const wchar_t* english){
    return gEnglish?english:chinese;
}
inline const wchar_t* coatTitle(int i){
    return gEnglish?coats[i].titleEn:coats[i].title;
}
constexpr int numCoats=int(sizeof(coats)/sizeof(coats[0]));
static_assert(numCoats==kNumCoats);
constexpr UINT_PTR kUpdateTimerId=2;
constexpr UINT kUpdateCheckIntervalMs=24u*60u*60u*1000u;
constexpr double kQuietPoll=.3;

double now();
// UIPI: raw input (even RIDEV_INPUTSINK) only reaches a process whose
// integrity level is at least the foreground window's. A medium-integrity
// CatCursor therefore receives nothing while an elevated window is in front,
// so wheel rolls, paw clicks and dragging silently stop working there.
// See App::hintElevatedWindow and App::relaunchElevated.
bool isElevated();
DWORD integrityLevel(HANDLE process);

struct App {
    Pet pet;
    Laser laser;
    Layer dot;
    Sprite dotSprite;
    VolumeMonitor volume;
    NOTIFYICONDATA tray{};
    HWND control=nullptr,dialog=nullptr;
    HINSTANCE instance=nullptr;
    HANDLE timer=nullptr;
    HWINEVENTHOOK foregroundHook=nullptr;
    struct BakeJob {
        std::vector<std::thread> threads;
        std::once_flag stagingOnce;
        std::atomic<bool> cancel{false};
        std::atomic<int> done{0};
        std::atomic<int> next{0};
        std::atomic<int> alive{0};
        std::atomic<int> failures{0};
        std::shared_ptr<FrameDiskCache> staging;
        std::vector<int> ids;
        int total=0,coat=0,workers=0;
        double scale=0;
        uint64_t generation=0,key=0,startTick=0;
    };
    std::shared_ptr<BakeJob> bake;
    uint64_t bakeGeneration=0,bakeReadyKey=0,bakeFailedKey=0;
    static inline App* activeInstance=nullptr;
    UINT taskbar=RegisterWindowMessageW(L"TaskbarCreated");
    bool paused=false,held=false,dirty=true,quit=false,benchmark=false,failed=false;
    bool elevated=false,hinted=false;
    double hintTime=-10;
    DWORD selfIL=0;
    bool baked=false,sounds=true,idleTest=false,sleepTest=false,sleeping=false,petDeepSleep=false,english=false,updatesEnabled=true;
    bool autoQuiet=true,quiet=false,resetLoopStats=false;
    bool tightFollow=false,tightSit=true,tightProne=true,tightWake=true,
         tightRest=false,tightDizzy=false,tightBoard=false;
    std::unique_ptr<updater::Dialog> updateWin;
    double lastQuietCheck=-10;
    bool updateDialogOpen=false;
    std::atomic<bool> updateChecking{false};
    int opacity=100,pointer=0; // pointer: 0 laser cursor, 1 system pointer, 2 system pointer + red dot
    bool suppress=false;
    POINT down{};
    double fps=0;
    int rateMode=FpsAuto;
    int displayHz=60;
    bool timerHighRes=false;
    bool reschedule=false;
    HMONITOR rateMonitor=nullptr;
    std::wstring prefs;
    // Precision touchpad HID tracking (usage 0x0D/0x05).
    struct PtpDev {
        HANDLE h=nullptr;
        std::vector<BYTE> raw;
        PHIDP_PREPARSED_DATA pp=nullptr;
        USHORT links=0;
        double rangeX=0,rangeY=0;
    };
    std::vector<PtpDev> ptp;
    bool ptpTrack=false;
    double ptpPrevX=0,ptpPrevY=0,ptpAccX=0,ptpAccY=0,ptpAccT=-1,ptpLast=-10;
    std::vector<BYTE> rawbuf;

    static void CALLBACK onForegroundChanged(HWINEVENTHOOK,DWORD,HWND,LONG,LONG,DWORD,DWORD);
    static int queryMonitorHz(HMONITOR monitor);
    int effectiveHz() const;
    double frameInterval() const;
    bool refreshDisplayRate(bool force=false);
    void settings(bool save);
    double spriteScale() const;
    static uint64_t targetKey(int coat,double scale);
    static void bakeWorkerProc(HWND control,BakeJob* job);
    std::wstring bakeHint() const;
    void removeStaging();
    void cancelBake();
    void startBake(int coat,double scale,uint64_t key);
    bool finalizeBake();
    void finishBake(uint64_t generation);
    void ensureBake();
    void onBakeTargetChanged();
    void setBaked(bool on);
    void initDotSprite();
    void applyPointer();
    void updateDot(POINT p,bool visible);
    void listen(bool enabled);
    static bool coversFullMonitor(HWND h);
    static bool isFullscreenWindow(HWND h);
    static bool isFullscreenForeground(HWND fg);
    void updateAutoQuiet(double t,bool force=false);
    void enterQuiet(const wchar_t* why);
    void leaveQuiet(const wchar_t* why);
    void pause();
    void menu();
    std::wstring trayName() const;
    void refreshTrayText();
    void refreshSettings();
    void onOpacityScroll(HWND bar);
    void onSettingsCommand(WPARAM wp);
    static INT_PTR CALLBACK settingsProc(HWND w,UINT msg,WPARAM wp,LPARAM lp);
    void openSettings();
    bool moved() const;
    void relaunchElevated();
    void checkForUpdates();
    void openUpdateWindow(const updates::CheckResult* prefetched=nullptr);
    bool startupOn() const;
    void toggleStartup(HWND owner);
    void scheduleUpdates();
    void showUpdateDialog(const updates::CheckResult& result);
    void onUpdateResult(updates::CheckResult* raw);
    void hintElevatedWindow(double t);
    void prunePtpDevices();
    PtpDev* ptpDevice(HANDLE h);
    void touchInput(const RAWINPUT* ri);
    void onVolume(bool up);
    void input(HRAWINPUT h);
    static LRESULT CALLBACK proc(HWND w,UINT msg,WPARAM wp,LPARAM lp);
    void init(HINSTANCE hinst);
    ~App();
    void wakeUp(const wchar_t* why);
    void keepTopmost();
    void repairOverlay();
    void run();
};