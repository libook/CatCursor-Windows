#include "app.h"

void App::pause(){
        paused=!paused;
        if(quiet){
            // Stay hidden while a fullscreen app is in the foreground; manual
            // pause/resume only affects what happens after leaving quiet.
            held=pet.drag=false;
            if(paused){
                pet.stopSounds();pet.resetGesture();
                CancelWaitableTimer(timer);
                pet.supply.clear();
            }
            refreshTrayText();
            refreshSettings();
            ccLog(paused?L"paused":L"resumed");
            return;
        }
        listen(!paused);
        held=pet.drag=false;
        if(paused){
            laser.set(0);pet.cat.hide();pet.yarn.hide();dot.hide();
            pet.stopSounds();pet.resetGesture();
            CancelWaitableTimer(timer);
            pet.supply.clear();
        }else{
            pet.screen=nullptr;dirty=true;
            resetLoopStats=true;
            applyPointer();
        }
        refreshTrayText();
        refreshSettings();
        ccLog(paused?L"paused":L"resumed");
    }

void App::menu(){
        HMENU m=CreatePopupMenu();
        auto add=[&](UINT id,const wchar_t* name,bool on=false){
            AppendMenu(m,MF_STRING|(on?MF_CHECKED:0),id,name);
        };
        add(1,tr(L"设置…",L"Settings…"));
        AppendMenu(m,MF_SEPARATOR,0,nullptr);
        HMENU animals=CreatePopupMenu();
        for(int i=0;i<numCoats;++i)
            AppendMenuW(animals,MF_STRING|(pet.coat==i?MF_CHECKED:0),10+i,coatTitle(i));
        AppendMenuW(m,MF_POPUP,reinterpret_cast<UINT_PTR>(animals),tr(L"动物",L"Animal"));
        AppendMenu(m,MF_SEPARATOR,0,nullptr);
        add(55,tr(L"小",L"Small"),pet.size==55);
        add(78,tr(L"中",L"Medium"),pet.size==78);
        add(116,tr(L"大",L"Large"),pet.size==116);
        AppendMenu(m,MF_SEPARATOR,0,nullptr);
        add(5,tr(L"指针形状随场景变化",L"Adaptive Pointer Shapes"),pet.shapes);
        HMENU rates=CreatePopupMenu();
        AppendMenuW(rates,MF_STRING|(rateMode==FpsAuto?MF_CHECKED:0),kRateAuto,
            tr(L"自动高刷（推荐）",L"Auto High Refresh (Recommended)"));
        AppendMenuW(rates,MF_STRING|(rateMode==Fps60?MF_CHECKED:0),kRate60,
            tr(L"60 FPS（低占用）",L"60 FPS (Low CPU)"));
        AppendMenuW(rates,MF_STRING|(rateMode==Fps30?MF_CHECKED:0),kRate30,
            tr(L"30 FPS（极省电）",L"30 FPS (Battery Saver)"));
        AppendMenuW(m,MF_POPUP,reinterpret_cast<UINT_PTR>(rates),
            tr(L"帧率上限",L"Frame Rate Limit"));
        add(2,tr(L"动物音效",L"Animal Sounds"),sounds);
        add(7,tr(L"使用本地烘焙数据（低 CPU）",L"Use Local Baked Frames (Low CPU)"),baked);
        add(kAutoQuietMenu,tr(L"全屏/游戏自动静默",L"Auto-Quiet in Fullscreen/Games"),autoQuiet);
        add(8,tr(L"开机静默自启",L"Launch Silently at Login"),startupOn());
        add(30,tr(L"检查更新…",L"Check for Updates…"));
        const std::wstring version=updates::executableVersion();
        if(!version.empty()){
            const std::wstring label=tr(L"当前版本 ",L"Current version ")+updates::versionLabel(version);
            AppendMenuW(m,MF_STRING|MF_GRAYED,0,label.c_str());
        }
        if(!elevated){
            AppendMenu(m,MF_SEPARATOR,0,nullptr);
            add(6,tr(L"以管理员身份重启（可响应管理员窗口）",
                     L"Restart as Administrator (works in elevated windows)"));
        }
        AppendMenu(m,MF_SEPARATOR,0,nullptr);
        add(3,paused?tr(L"恢复猫猫光标",L"Resume CatCursor")
                  :tr(L"暂停并恢复系统指针",L"Pause and Restore System Pointer"));
        add(4,tr(L"退出",L"Exit"));
        POINT p{};GetCursorPos(&p);
        HWND previous=GetForegroundWindow();
        SetForegroundWindow(control);
        int id=TrackPopupMenu(m,TPM_RETURNCMD|TPM_RIGHTBUTTON,p.x,p.y,0,control,nullptr);
        DestroyMenu(m);PostMessage(control,WM_NULL,0,0);
        if(id&&previous&&previous!=control&&IsWindow(previous))
            SetForegroundWindow(previous);
        if(id==1){openSettings();return;}
        if(id==8){toggleStartup(control);return;}
        if(id==30){openUpdateWindow(nullptr);return;}
        if(id==6){relaunchElevated();return;}
        if(id==2){sounds=!sounds;pet.voice=sounds;if(!sounds){pet.stopSounds();pet.sound.release();}}
        if(id==3)pause();
        if(id==4)quit=true;
        if(id>=10&&id<10+numCoats){pet.coat=id-10;pet.stopSounds();pet.resetGesture();onBakeTargetChanged();}
        if(id==55||id==78||id==116){pet.size=id;onBakeTargetChanged();}
        if(id==5){pet.shapes=!pet.shapes;if(pointer==0)applyPointer();}
        if(id==7)setBaked(!baked);
        if(id==kAutoQuietMenu){
            autoQuiet=!autoQuiet;
            if(!autoQuiet&&quiet)leaveQuiet(L"auto-quiet disabled");
            else if(autoQuiet)updateAutoQuiet(now(),true);
        }
        if(id>=kRateAuto&&id<=kRate30){
            int mode=id==kRate30?Fps30:id==kRate60?Fps60:FpsAuto;
            if(mode!=rateMode){
                rateMode=mode;reschedule=true;pet.capHz=effectiveHz();
                ccLog(L"fps: mode=%ls cap=%dHz",rateMode==Fps30?L"30":rateMode==Fps60?L"60":L"auto",
                    effectiveHz());
            }
        }
        if(id){
            settings(true);
            dirty=true;
            refreshSettings();
        }
    }

std::wstring App::trayName() const {
        return elevated?tr(L"猫猫光标（管理员）",L"CatCursor (Administrator)")
                       :tr(L"猫猫光标",L"CatCursor");
    }

void App::refreshTrayText(){
        if(paused){
            swprintf_s(tray.szTip,L"%s · %s",trayName().c_str(),tr(L"已暂停",L"Paused"));
        }else if(quiet){
            swprintf_s(tray.szTip,L"%s · %s",trayName().c_str(),tr(L"全屏静默中",L"Full-screen Quiet"));
        }else if(sleeping){
            swprintf_s(tray.szTip,L"%s · %s",trayName().c_str(),tr(L"熟睡中",L"Sleeping"));
        }else{
            swprintf_s(tray.szTip,L"%s",trayName().c_str());
        }
        if(tray.hWnd)Shell_NotifyIcon(NIM_MODIFY,&tray);
    }
