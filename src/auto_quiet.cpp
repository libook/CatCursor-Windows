#include "app.h"

bool App::coversFullMonitor(HWND h){
        RECT r{};
        if(FAILED(DwmGetWindowAttribute(h,DWMWA_EXTENDED_FRAME_BOUNDS,&r,sizeof(r))) &&
           !GetWindowRect(h,&r))return false;
        if(r.right<=r.left||r.bottom<=r.top)return false;
        HMONITOR mon=MonitorFromWindow(h,MONITOR_DEFAULTTONEAREST);
        MONITORINFO mi{};mi.cbSize=sizeof(mi);
        if(!mon||!GetMonitorInfoW(mon,&mi))return false;
        constexpr LONG tol=2;
        return r.left<=mi.rcMonitor.left+tol && r.top<=mi.rcMonitor.top+tol &&
               r.right>=mi.rcMonitor.right-tol && r.bottom>=mi.rcMonitor.bottom-tol;
    }

bool App::isFullscreenWindow(HWND h){
        if(!h||!IsWindow(h)||IsIconic(h)||!IsWindowVisible(h))return false;
        HWND root=GetAncestor(h,GA_ROOT);
        if(root)h=root;
        if(h==GetShellWindow()||h==GetDesktopWindow())return false;
        DWORD pid=0;GetWindowThreadProcessId(h,&pid);
        if(!pid||pid==GetCurrentProcessId())return false;
        wchar_t cls[64]{};
        if(GetClassNameW(h,cls,64)){
            if(!wcscmp(cls,L"Progman")||!wcscmp(cls,L"WorkerW")||
               !wcscmp(cls,L"Shell_TrayWnd")||!wcscmp(cls,L"Shell_SecondaryTrayWnd"))
                return false;
        }
        int cloaked=0;
        if(SUCCEEDED(DwmGetWindowAttribute(h,DWMWA_CLOAKED,&cloaked,sizeof(cloaked)))&&cloaked)
            return false;
        // A normal maximized window has WS_CAPTION and can reach the monitor
        // edges (especially with an auto-hidden taskbar); that is not a
        // fullscreen app.
        LONG_PTR style=GetWindowLongPtrW(h,GWL_STYLE);
        if((style&WS_CAPTION)==WS_CAPTION && IsZoomed(h))return false;
        return coversFullMonitor(h);
    }

bool App::isFullscreenForeground(HWND fg){
        QUERY_USER_NOTIFICATION_STATE qns=QUNS_ACCEPTS_NOTIFICATIONS;
        if(SUCCEEDED(SHQueryUserNotificationState(&qns)) &&
           qns==QUNS_RUNNING_D3D_FULL_SCREEN)return true;
        return isFullscreenWindow(fg);
    }

void App::updateAutoQuiet(double t,bool force){
        if(benchmark)return;
        if(!quiet&&(paused||!autoQuiet))return;
        if(!force&&t-lastQuietCheck<kQuietPoll)return;
        lastQuietCheck=t;
        HWND fg=GetForegroundWindow();
        if(fg){
            DWORD pid=0;GetWindowThreadProcessId(fg,&pid);
            // Our tray menu, hidden control or settings dialog: keep the
            // current state; the underlying app has not changed.
            if(pid==GetCurrentProcessId())return;
        }
        bool fullscreen=isFullscreenForeground(fg);
        if(quiet){
            if(!autoQuiet)leaveQuiet(L"auto-quiet disabled");
            else if(!fullscreen)leaveQuiet(L"no fullscreen foreground");
        }else if(autoQuiet&&!paused&&fullscreen){
            enterQuiet(L"fullscreen foreground");
        }
    }

void App::enterQuiet(const wchar_t* why){
        if(quiet)return;
        quiet=true;
        listen(false);
        held=pet.drag=false;
        laser.set(0);
        pet.cat.hide();pet.yarn.hide();dot.hide();
        pet.stopSounds();pet.resetGesture();
        CancelWaitableTimer(timer);
        pet.supply.clear();
        cancelBake();
        removeStaging();
        pet.screen=nullptr;
        refreshTrayText();
        refreshSettings();
        ccLog(L"auto-quiet enter (%ls)",why);
    }

void App::leaveQuiet(const wchar_t* why){
        if(!quiet)return;
        quiet=false;
        if(!paused){
            listen(true);
            pet.screen=nullptr;
            sleeping=false;
            dirty=true;
            resetLoopStats=true;
            applyPointer();
        }
        refreshTrayText();
        refreshSettings();
        ccLog(L"auto-quiet leave (%ls)",why);
    }
