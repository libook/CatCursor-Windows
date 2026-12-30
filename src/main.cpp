#include "app.h"
#include <iomanip>

bool gEnglish=false;
double now(){
    using namespace std::chrono;
    static auto start=steady_clock::now();
    return duration<double>(steady_clock::now()-start).count();
}
// UIPI: raw input (even RIDEV_INPUTSINK) only reaches a process whose
// integrity level is at least the foreground window's. A medium-integrity
// CatCursor therefore receives nothing while an elevated window is in front,
// so wheel rolls, paw clicks and dragging silently stop working there.
// See App::hintElevatedWindow and App::relaunchElevated.
bool isElevated(){
    HANDLE token=nullptr;
    if(!OpenProcessToken(GetCurrentProcess(),TOKEN_QUERY,&token))return false;
    TOKEN_ELEVATION e{};DWORD n=sizeof(e);
    bool on=GetTokenInformation(token,TokenElevation,&e,n,&n)&&e.TokenIsElevated;
    CloseHandle(token);return on;
}

DWORD integrityLevel(HANDLE process){
    HANDLE token=nullptr;
    if(!OpenProcessToken(process,TOKEN_QUERY,&token))return 0;
    alignas(TOKEN_MANDATORY_LABEL) BYTE buf[sizeof(TOKEN_MANDATORY_LABEL)+SECURITY_MAX_SID_SIZE]{};
    DWORD n=sizeof(buf),level=0;
    if(GetTokenInformation(token,TokenIntegrityLevel,buf,n,&n)){
        auto label=reinterpret_cast<TOKEN_MANDATORY_LABEL*>(buf);
        level=*GetSidSubAuthority(label->Label.Sid,*GetSidSubAuthorityCount(label->Label.Sid)-1);
    }
    CloseHandle(token);return level;
}

void CALLBACK App::onForegroundChanged(HWINEVENTHOOK,DWORD,HWND,LONG,LONG,DWORD,DWORD){
        if(activeInstance && activeInstance->control) PostMessageW(activeInstance->control,kRepairMessage,0,0);
    }

int App::queryMonitorHz(HMONITOR monitor){
        HMONITOR h=monitor;
        if(!h){
            POINT p{};GetCursorPos(&p);
            h=MonitorFromPoint(p,MONITOR_DEFAULTTONEAREST);
        }
        if(!h)return 60;
        MONITORINFOEXW info{};info.cbSize=sizeof(info);
        DEVMODEW dm{};dm.dmSize=sizeof(dm);
        if(!GetMonitorInfoW(h,&info)||
           !EnumDisplaySettingsExW(info.szDevice,ENUM_CURRENT_SETTINGS,&dm,0))
            return 60;
        int hz=(dm.dmFields&DM_DISPLAYFREQUENCY)?int(dm.dmDisplayFrequency):0;
        if(hz<24||hz>500)return 60;
        if(hz>=55&&hz<=65)hz=60;
        return std::clamp(hz,30,120);
    }

int App::effectiveHz() const {
        if(rateMode==Fps30)return 30;
        if(rateMode==Fps60)return 60;
        return timerHighRes?std::clamp(displayHz,30,120):60;
    }

double App::frameInterval() const { return 1.0/effectiveHz(); }

bool App::refreshDisplayRate(bool force){
        HMONITOR monitor=pet.screen;
        if(!monitor){
            POINT p{};GetCursorPos(&p);
            monitor=MonitorFromPoint(p,MONITOR_DEFAULTTONEAREST);
        }
        if(!force&&monitor==rateMonitor)return false;
        rateMonitor=monitor;
        int oldEffective=effectiveHz();
        displayHz=queryMonitorHz(monitor);
        int cap=effectiveHz();
        pet.capHz=cap;
        if(cap!=oldEffective){
            ccLog(L"fps: display=%dHz mode=%ls cap=%dHz",displayHz,
                rateMode==Fps30?L"30":rateMode==Fps60?L"60":L"auto",cap);
            return true;
        }
        return false;
    }

void App::initDotSprite(){
        int n=GetSystemMetrics(SM_CXCURSOR);
        std::vector<uint32_t> pixels(size_t(n)*n,0);
        cursors::rasterize(cursors::DOT,n,pixels.data());
        BITMAPINFO info{};
        info.bmiHeader={sizeof(BITMAPINFOHEADER),n,-n,1,32,BI_RGB};
        void* data=nullptr;
        dotSprite.image=CreateDIBSection(nullptr,&info,DIB_RGB_COLORS,&data,nullptr,0);
        check(dotSprite.image!=nullptr&&data!=nullptr);
        std::memcpy(data,pixels.data(),pixels.size()*sizeof(uint32_t));
        dotSprite.width=dotSprite.height=n;
        dotSprite.id=0;dotSprite.scale=0;dotSprite.x=dotSprite.y=0;
    }

void App::applyPointer(){
        if(paused||quiet||benchmark){laser.set(0);dot.hide();return;}
        if(pointer==0){
            laser.setAdaptive(pet.shapes);
            laser.set(1);
            dot.hide();
        }else{
            laser.set(0);
            if(pointer!=2)dot.hide();
        }
    }

void App::updateDot(POINT p,bool visible){
        if(benchmark)return;
        if(pointer==2&&!paused&&!quiet&&visible&&dotSprite.image){
            int n=dotSprite.width;
            dot.show(dotSprite,double(p.x)-n/2.0,double(p.y)-n/2.0,255);
        }else dot.hide();
    }

void App::listen(bool enabled){
        DWORD flags=enabled?RIDEV_INPUTSINK:RIDEV_REMOVE;
        RAWINPUTDEVICE mouse{1,2,flags,enabled?control:nullptr};
        check(RegisterRawInputDevices(&mouse,1,sizeof(mouse))!=FALSE);
        // Precision touchpad contacts (usage 0x0D/0x05), best effort: systems
        // without such a device simply never deliver these reports.
        RAWINPUTDEVICE touchpad{0x0D,0x05,flags,enabled?control:nullptr};
        RegisterRawInputDevices(&touchpad,1,sizeof(touchpad));
    }

LRESULT CALLBACK App::proc(HWND w,UINT msg,WPARAM wp,LPARAM lp){
        auto self=reinterpret_cast<App*>(GetWindowLongPtr(w,GWLP_USERDATA));
        if(self)try{
            if(msg==WM_INPUT)self->input(reinterpret_cast<HRAWINPUT>(lp));
            if(msg==WM_DISPLAYCHANGE || (msg==WM_DPICHANGED && w==self->control) ||
               (msg==WM_POWERBROADCAST && wp==PBT_APMRESUMEAUTOMATIC)){
                self->pet.screen=nullptr;
                if(msg==WM_DISPLAYCHANGE && self->refreshDisplayRate(true))self->reschedule=true;
                self->dirty=true;
            }
            if(msg==WM_WTSSESSION_CHANGE){
                if(wp==WTS_SESSION_LOCK)ccLog(L"session locked");
                if(wp==WTS_SESSION_UNLOCK)self->wakeUp(L"session unlock");
            }
            if(msg==WM_POWERBROADCAST && (wp==PBT_APMRESUMEAUTOMATIC||wp==PBT_APMRESUMESUSPEND))
                self->wakeUp(L"power resume");
            if(msg==kTrayMessage && !self->benchmark){
                if(lp==WM_RBUTTONUP)self->menu();
                if(lp==WM_LBUTTONDBLCLK)self->pause();
            }
            if(msg==self->taskbar&&!self->benchmark)Shell_NotifyIcon(NIM_ADD,&self->tray);
            if(msg==kRepairMessage && !self->benchmark){
                self->updateAutoQuiet(now(),true);
                self->repairOverlay();
            }
            if(msg==kBakeDoneMessage && !self->benchmark)self->finishBake(uint64_t(wp));
            if(msg==kUpdateDoneMessage && !self->benchmark)
                self->onUpdateResult(reinterpret_cast<updates::CheckResult*>(lp));
            if(msg==kUpdateClosedMessage && !self->benchmark)
                self->updateWin.reset();
            if(msg==kUpdateQuitMessage && !self->benchmark){
                self->quit=true;
                return 0;
            }
            if(msg==WM_TIMER && wp==kUpdateTimerId && !self->benchmark)
                self->checkForUpdates();
            if(msg==kVolumeMessage&&!self->benchmark)self->onVolume(wp!=0);
            if(msg==kDeviceMessage&&!self->benchmark)self->volume.reattach();
            if(msg==kMuteMessage&&!self->benchmark)self->pet.stopSounds();
            if(msg==WM_CLOSE||msg==WM_ENDSESSION){
                ccLog(msg==WM_CLOSE?L"quit: WM_CLOSE":L"quit: WM_ENDSESSION");
                self->quit=true;return 0;
            }
        }catch(...){ccLog(L"exception in window proc msg=0x%04X",msg);self->failed=self->quit=true;}
        return DefWindowProc(w,msg,wp,lp);
    }

void App::init(HINSTANCE hinst){
        instance=hinst;
        pet.supply.init();
        pet.supply.setBakedMode(baked);
        WNDCLASS cls{};
        cls.lpfnWndProc=proc;cls.hInstance=hinst;cls.lpszClassName=L"CatCursor.Native";
        check(RegisterClass(&cls)!=0);
        auto window=[&](DWORD extra){
            HWND w=CreateWindowEx(WS_EX_TOOLWINDOW|extra,cls.lpszClassName,L"CatCursor",
                WS_POPUP,0,0,1,1,nullptr,nullptr,hinst,nullptr);
            check(w!=nullptr);
            SetWindowLongPtr(w,GWLP_USERDATA,reinterpret_cast<LONG_PTR>(this));
            return w;
        };
        control=window(0);
        DWORD overlay=WS_EX_NOACTIVATE|WS_EX_TRANSPARENT|WS_EX_LAYERED|WS_EX_TOPMOST;
        pet.yarn.hwnd=window(overlay);pet.cat.hwnd=window(overlay);dot.hwnd=window(overlay);
        initDotSprite();
        INITCOMMONCONTROLSEX icc{sizeof(icc),ICC_BAR_CLASSES|ICC_STANDARD_CLASSES};
        InitCommonControlsEx(&icc);
        timer=CreateWaitableTimerEx(nullptr,nullptr,CREATE_WAITABLE_TIMER_HIGH_RESOLUTION,TIMER_ALL_ACCESS);
        timerHighRes=timer!=nullptr;
        if(!timer)timer=CreateWaitableTimer(nullptr,FALSE,nullptr);
        check(timer!=nullptr);
        if(benchmark){
            // Include the real recovery process in measurements. Its event
            // stays unset for the whole benchmark, so neither process changes
            // the cursor.
            laser.init();
            refreshDisplayRate(true);
            return;
        }
        activeInstance=this;
        foregroundHook=SetWinEventHook(EVENT_SYSTEM_FOREGROUND,EVENT_SYSTEM_FOREGROUND,nullptr,
            onForegroundChanged,0,0,WINEVENT_OUTOFCONTEXT|WINEVENT_SKIPOWNPROCESS);
        if(!foregroundHook)ccLog(L"SetWinEventHook failed err=%lu",GetLastError());
        wchar_t folder[MAX_PATH]{};
        GetEnvironmentVariable(L"LOCALAPPDATA",folder,MAX_PATH);
        prefs=std::wstring(folder)+L"\\CatCursor";
        CreateDirectory(prefs.c_str(),nullptr);prefs+=L"\\preferences.txt";
        updater::cleanupTemp();
        settings(false);
        refreshDisplayRate(true);
        pet.supply.setBakedMode(baked);
        elevated=isElevated();
        selfIL=integrityLevel(GetCurrentProcess());
        ccLog(L"start: args=[%ls] elevated=%d",GetCommandLineW(),elevated?1:0);
        if(!WTSRegisterSessionNotification(control,NOTIFY_FOR_THIS_SESSION))
            ccLog(L"WTSRegisterSessionNotification failed err=%lu",GetLastError());
        volume.start(control);
        listen(true);
        tray.cbSize=sizeof(tray);tray.hWnd=control;tray.uID=1;
        tray.uFlags=NIF_MESSAGE|NIF_ICON|NIF_TIP;tray.uCallbackMessage=kTrayMessage;
        tray.hIcon=LoadIcon(hinst,MAKEINTRESOURCE(101));
        wcscpy_s(tray.szTip,trayName().c_str());
        check(Shell_NotifyIcon(NIM_ADD,&tray)!=FALSE);
        updateAutoQuiet(now(),true);
        if(!quiet)applyPointer();
        const bool silentStart=wcsstr(GetCommandLineW(),L"--startup")!=nullptr;
        if(!silentStart&&updater::promptOpenedNewer(control)){ quit=true; return; }
        scheduleUpdates();
    }

App::~App(){
        ccLog(L"exit: destructor, restoring cursor");
        updateWin.reset();
        cancelBake();
        pet.stopSounds();
        if(control)KillTimer(control,kUpdateTimerId);
        if(foregroundHook){UnhookWinEvent(foregroundHook);foregroundHook=nullptr;}
        if(activeInstance==this)activeInstance=nullptr;
        if(dialog){DestroyWindow(dialog);dialog=nullptr;}
        laser.set(0);
        if(tray.hWnd)Shell_NotifyIcon(NIM_DELETE,&tray);
        if(timer)CloseHandle(timer);
        for(auto w:{dot.hwnd,pet.cat.hwnd,pet.yarn.hwnd,control})if(w)DestroyWindow(w);
    }

void App::wakeUp(const wchar_t* why){
        pet.screen=nullptr;dirty=true;
        if(refreshDisplayRate(true))reschedule=true;
        if(!paused&&!quiet){
            pet.cat.last=-1;pet.yarn.last=-1;dot.last=-1;
            if(pointer==0){
                laser.setAdaptive(pet.shapes);
                laser.reapply();
            }else{
                laser.set(0);
                if(pointer!=2)dot.hide();
            }
            keepTopmost();
        }
        ccLog(L"wake (%ls)",why);
        updateAutoQuiet(now(),true);
    }

void App::keepTopmost(){
        if(paused||quiet)return;
        for(Layer* layer:{&pet.yarn,&pet.cat,&dot}){
            HWND w=layer->hwnd;
            if(!w)continue;
            if(!(GetWindowLongPtr(w,GWL_EXSTYLE)&WS_EX_TOPMOST))
                SetWindowPos(w,HWND_TOPMOST,0,0,0,0,SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE|SWP_NOOWNERZORDER|SWP_NOSENDCHANGING);
            if(layer->last!=-1 && !IsWindowVisible(w))
                ShowWindow(w,SW_SHOWNOACTIVATE);
        }
        // Keep the cat above the yarn and the red pointer dot above both.
        if(pet.yarn.last!=-1 && pet.cat.hwnd)
            SetWindowPos(pet.cat.hwnd,HWND_TOPMOST,0,0,0,0,SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE|SWP_NOOWNERZORDER|SWP_NOSENDCHANGING);
        if(dot.last!=-1 && dot.hwnd)
            SetWindowPos(dot.hwnd,HWND_TOPMOST,0,0,0,0,SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE|SWP_NOOWNERZORDER|SWP_NOSENDCHANGING);
    }

void App::repairOverlay(){ keepTopmost(); }

void App::run(){
        double last=-1,deadline=0,armed=-1,report=0,shortest=1,worst=0,lastHealth=-10;
        int frames=0,total=0;
        double nextProbe=0;
        int sleepFrames=0;
        bool sawRest=false;
        double sleepFirstAt=-1,wakeTrigger=-1,wakeFirst=-1,wakeMaxGap=0,prevWakeFrameDone=-1;
        double start=now();
        while(!quit){
            MSG msg;
            for(int i=0;i<64 && PeekMessage(&msg,nullptr,0,0,PM_REMOVE);++i){
                if(dialog && IsDialogMessageW(dialog,&msg))continue;
                TranslateMessage(&msg);DispatchMessage(&msg);
            }
            if(quit)break;
            double t=now();
            updateAutoQuiet(t);
            if(!paused&&!quiet){
                if(resetLoopStats){
                    resetLoopStats=false;
                    double interval=frameInterval();
                    last=t-std::max(interval,.001);
                    deadline=t;
                    armed=-1;
                    CancelWaitableTimer(timer);
                    report=t;frames=0;total=0;shortest=1;worst=0;lastHealth=-10;
                    sleeping=false;nextProbe=0;
                }
                // Window-manager z-order/style can be changed without any
                // notification we subscribe to; a cheap 2 s fallback covers the
                // gaps while the foreground hook handles the common case.
                if(t-lastHealth>=2){
                    repairOverlay();lastHealth=t;
                    if(refreshDisplayRate(true))reschedule=true;
                }
                double interval=frameInterval();
                pet.capHz=1.0/interval;
                if(reschedule){
                    if(!sleeping)deadline=last+interval;
                    reschedule=false;
                }
                // WM_INPUT normally wakes us immediately. Also detect remote
                // or programmatic cursor moves without scheduling new frames.
                if(sleeping && t>=nextProbe){
                    nextProbe=t+1;
                    bool changed=idleTest ? t-start>=18 : moved();
                    if(changed)dirty=true;
                }
                // Simulate the raw-input wake at 60 s: mark the loop dirty so
                // the next frame runs at the active frame interval instead of
                // waiting for the slow sleeping tick.
                if(benchmark&&sleepTest&&wakeTrigger<0&&t-start>=60.0){
                    wakeTrigger=now();
                    dirty=true;
                }
                if(dirty){
                    if(sleeping){report=t;frames=0;worst=0;}
                    sleeping=false;
                    double earliest=last+interval;
                    if(deadline>earliest)deadline=earliest;
                    dirty=false;
                }
                if(!sleeping && t>=deadline){
                    POINT p=pet.last;GetCursorPos(&p);
                    if(benchmark){
                        double u=t-start;
                        if(sleepTest){
                            if(u>=65.0){
                                std::ofstream out("benchmark.txt");
                                out<<std::fixed<<std::setprecision(3);
                                out<<"seconds "<<u<<" frames "<<total<<" fps "<<total/u
                                   <<" minimum_interval_ms "<<shortest*1000<<"\n";
                                out<<"sleep_observed "<<(sleepFirstAt>=0?1:0)
                                   <<" sleep_first_s "<<sleepFirstAt
                                   <<" wake_first_frame_ms "<<wakeFirst
                                   <<" wake_max_gap_ms "<<wakeMaxGap<<"\n";
                                check(sleepFirstAt>=0 && wakeTrigger>=0 && wakeFirst>=0 &&
                                      total>0 && double(total)/u<=double(effectiveHz())+1.0);
                                break;
                            }
                            p=wakeTrigger>=0?POINT{760,600}:POINT{700,600};
                        }else if(u>=(idleTest?20:10)){
                            std::ofstream out("benchmark.txt");
                            out<<"seconds "<<u<<" frames "<<total<<" fps "<<total/u<<" minimum_interval_ms "<<shortest*1000<<"\n";
                            if(idleTest){
                                out<<"sleep_frames "<<sleepFrames<<" rest_observed "<<sawRest<<"\n";
                                check(sawRest && pet.last.x==760);
                            }
                            check(total>0 && double(total)/u <= double(effectiveHz())+1.0);break;
                        }else if(idleTest){
                            // Hold still until t=18 s, then check the wake path.
                            p={u>=18?760L:700L,600};
                            if(u>=9 && u<18){
                                ++sleepFrames;
                                if(pet.seated||pet.lyingDown||pet.restStart>=0||pet.sleeping)sawRest=true;
                            }
                        }else{
                            p={LONG(700+350*sin(u*4)),LONG(600+210*sin(u*6))};
                            pet.drag=u>=3&&u<6;
                            if(u>=6&&pet.released<0)pet.released=t;
                            if(u>=8&&pet.actionTime<0)pet.play(black_roll,.64,t);
                        }
                    }else{
                        if(held && !(GetAsyncKeyState(VK_LBUTTON)&0x8000)){
                            held=false;pet.drop(t);
                        }
                        if(held && std::hypot(p.x-down.x,p.y-down.y)>=3)pet.drag=true;
                    }
                    double dt=std::clamp(t-last,.001,.1);
                    double slot=deadline;
                    double period=pet.render(p,t,dt);
                    if(benchmark&&sleepTest){
                        const double doneAt=now();
                        if(pet.sleeping&&sleepFirstAt<0)sleepFirstAt=t-start;
                        if(wakeTrigger>=0){
                            if(wakeFirst<0)wakeFirst=(doneAt-wakeTrigger)*1000.0;
                            if(prevWakeFrameDone>=0)
                                wakeMaxGap=std::max(wakeMaxGap,(doneAt-prevWakeFrameDone)*1000.0);
                            prevWakeFrameDone=doneAt;
                        }
                    }
                    if(pet.sleeping!=petDeepSleep){
                        petDeepSleep=pet.sleeping;
                        pet.supply.setSleepCache(petDeepSleep);
                    }
                    if(pet.screen!=rateMonitor)refreshDisplayRate();
                    interval=frameInterval();
                    pet.capHz=1.0/interval;
                    reschedule=false;
                    if(!benchmark)ensureBake();
                    if(!benchmark){
                        if(pointer==0)laser.set(1);
                        updateDot(p,!pet.drag);
                        hintElevatedWindow(t);
                    }
                    if(total){
                        double gap=t-last;
                        shortest=std::min(shortest,gap);
                        worst=std::max(worst,gap);
                    }
                    ++total;++frames;last=t;
                    double step=std::max(interval,period);
                    double next=slot+step;
                    double nowAfter=now();
                    if(next<=nowAfter+0.0005){
                        // A slow vector frame or wake jitter missed one or more
                        // slots: advance to the next slot instead of bursting.
                        double missed=std::floor((nowAfter-next)/step)+1.0;
                        next+=missed*step;
                    }
                    deadline=next;
                    if(period==0){
                        sleeping=true;
                        nextProbe=t+1;
                        pet.supply.clear();
                        if(armed>=0)CancelWaitableTimer(timer);
                        armed=-1;
                        if(!benchmark){
                            swprintf_s(tray.szTip,L"%s · %s",trayName().c_str(),
                                tr(L"熟睡中",L"Sleeping"));
                            Shell_NotifyIcon(NIM_MODIFY,&tray);
                        }
                    }else if(!benchmark&&t-report>=2){
                        fps=frames/(t-report);frames=0;report=t;
                        if(bake){
                            int bt=bake->total,bd=bake->done.load();
                            swprintf_s(tray.szTip,L"%s · %s %d%% (%d/%d)",trayName().c_str(),
                                tr(L"本地烘焙",L"Baking"),
                                bt>0?bd*100/bt:0,bd,bt);
                        }else{
                            swprintf_s(tray.szTip,L"%s · %.1f FPS · %s %.0f ms",
                                trayName().c_str(),fps,
                                tr(L"最长帧间隔",L"Longest frame"),worst*1000);
                        }
                        worst=0;
                        Shell_NotifyIcon(NIM_MODIFY,&tray);
                    }
                }
                // Never catch up with a burst after a missed deadline.
                if(!sleeping && armed!=deadline){
                    LARGE_INTEGER due;
                    due.QuadPart=-std::max(1LL,(long long)std::ceil((deadline-now())*1e7));
                    check(SetWaitableTimer(timer,&due,0,nullptr,nullptr,FALSE)!=FALSE);
                    armed=deadline;
                }
            }else armed=-1;
            DWORD timeout=INFINITE;
            if(quiet){
                double wait=lastQuietCheck+kQuietPoll-now();
                timeout=DWORD(std::max(1.,std::ceil(wait*1000)));
            }else if(sleeping&&!paused){
                timeout=DWORD(std::max(1.,std::ceil((nextProbe-now())*1000)));
            }
            if(benchmark&&sleepTest&&wakeTrigger<0){
                double remaining=start+60.0-now();
                DWORD wakeWait=DWORD(std::max(1.,std::ceil(remaining*1000)));
                if(timeout==INFINITE||wakeWait<timeout)timeout=wakeWait;
            }
            HANDLE waitHandles[2]{timer,nullptr};
            DWORD waitCount=1;
            if(laser.guard)waitHandles[waitCount++]=laser.guard;
            DWORD result=MsgWaitForMultipleObjectsEx(waitCount,waitHandles,timeout,QS_ALLINPUT,MWMO_INPUTAVAILABLE);
            if(result==WAIT_OBJECT_0)armed=-1;
            check(result!=WAIT_FAILED);
            if(waitCount>1)check(result!=WAIT_OBJECT_0+1);
        }
        ccLog(L"main loop finished: quit=%d failed=%d",quit?1:0,failed?1:0);
        check(!failed);
    }

int WINAPI wWinMain(HINSTANCE instance,HINSTANCE,LPWSTR args,int){
    if(!wcsncmp(args,L"--apply-update ",15)){
        int code=0;
        updater::applyUpdateMain(args,code);
        return code;
    }
    if(!wcsncmp(args,L"--guard ",8))return guardMain(args);
    if(!wcscmp(args,L"--restore"))return restoreScheme()?0:1;
    // --elevated: started from the tray menu's "restart as administrator"; the
    // previous instance is still exiting, so give its mutex time to vanish.
    int tries=wcsstr(args,L"--elevated")?150:1;
    // Benchmarks never install cursors or listen to input, so they get their
    // own mutex and can run while a real CatCursor instance is in the tray.
    bool fps30Bench=!wcscmp(args,L"--benchmark-fps30");
    bool autoBench=!wcscmp(args,L"--benchmark-auto");
    bool sleepBench=!wcscmp(args,L"--benchmark-sleep");
    bool benchmark=!wcscmp(args,L"--benchmark")||!wcscmp(args,L"--benchmark-30")||
                   !wcscmp(args,L"--benchmark-baked")||!wcscmp(args,L"--benchmark-idle")||
                   fps30Bench||autoBench||sleepBench;
    HANDLE single=nullptr;
    bool taken=false;
    for(int i=0;i<tries;i++){
        single=CreateMutex(nullptr,FALSE,benchmark?L"Local\\CatCursor.Windows.Bench":L"Local\\CatCursor.Windows");
        if(!single)return 2;
        taken=GetLastError()==ERROR_ALREADY_EXISTS;
        if(!taken)break;
        CloseHandle(single);single=nullptr;
        Sleep(40);
    }
    if(taken||!single)return 2;
    if(FAILED(CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED)))return 1;
    int code=0;
    try{
        App app;
        app.idleTest=!wcscmp(args,L"--benchmark-idle");
        app.sleepTest=sleepBench;
        app.baked=!wcscmp(args,L"--benchmark-30")||!wcscmp(args,L"--benchmark-baked");
        app.benchmark=app.idleTest||app.baked||!wcscmp(args,L"--benchmark")||fps30Bench||autoBench||sleepBench;
        if(app.benchmark)app.rateMode=fps30Bench?Fps30:autoBench?FpsAuto:Fps60;
        app.init(instance);app.run();
    }catch(...){
        code=1;
        ccLog(L"fatal: exception escaped main loop");
        if(!*args)MessageBox(nullptr,L"猫猫光标运行失败，已尝试恢复系统指针。",L"猫猫光标",MB_ICONERROR);
    }
    ccLog(L"process exit code=%d",code);
    CoUninitialize();CloseHandle(single);return code;
}
