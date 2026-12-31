#include "app.h"

void App::settings(bool save){
        if(save){
            std::ofstream file(prefs.c_str());
            file<<coats[pet.coat].key<<"\n"<<pet.size<<"\n"<<(pet.shapes?1:0)<<"\n"
                <<"fps=60\n"
                <<"sounds="<<(sounds?1:0)<<"\n"
                <<"opacity="<<opacity<<"\n"
                <<"pointer="<<pointer<<"\n"
                <<"baked="<<(baked?1:0)<<"\n"
                <<"updates="<<(updatesEnabled?1:0)<<"\n"
                <<"language="<<(english?"en":"zh-Hans")<<"\n"
                <<"rate="<<(rateMode==Fps30?"30":rateMode==Fps60?"60":"auto")<<"\n"
                <<"autoquiet="<<(autoQuiet?1:0)<<"\n"
                <<"tightfollow="<<(tightFollow?1:0)<<"\n"
                <<"tightsit="<<(tightSit?1:0)<<"\n"
                <<"tightprone="<<(tightProne?1:0)<<"\n"
                <<"tightwake="<<(tightWake?1:0)<<"\n"
                <<"tightrest="<<(tightRest?1:0)<<"\n"
                <<"tightdizzy="<<(tightDizzy?1:0)<<"\n"
                <<"tightboard="<<(tightBoard?1:0)<<"\n";
        }else{
            std::ifstream file(prefs.c_str());
            std::string coat;int s,sh=1;
            if(file>>coat>>s){
                for(int i=0;i<numCoats;++i)if(coat==coats[i].key)pet.coat=i;
                if(s==55||s==78||s==116)pet.size=s;
                if(file>>sh)pet.shapes=sh!=0;
                std::string option;
                bool legacyLowPower=false,rateSet=false;
                if(file>>option){legacyLowPower=option=="fps=30";baked=legacyLowPower;} // legacy 30-frame low-CPU setting
                while(file>>option){
                    if(option.rfind("baked=",0)==0)baked=std::atoi(option.c_str()+6)!=0;
                    else if(option.rfind("sounds=",0)==0)sounds=std::atoi(option.c_str()+7)!=0;
                    else if(option.rfind("opacity=",0)==0)opacity=std::clamp(std::atoi(option.c_str()+8),10,100);
                    else if(option.rfind("pointer=",0)==0)pointer=std::clamp(std::atoi(option.c_str()+8),0,2);
                    else if(option.rfind("updates=",0)==0)updatesEnabled=std::atoi(option.c_str()+8)!=0;
                    else if(option.rfind("language=",0)==0)english=option.substr(9)=="en";
                    else if(option.rfind("rate=",0)==0){
                        std::string v=option.substr(5);
                        rateMode=v=="30"?Fps30:v=="60"?Fps60:FpsAuto;
                        rateSet=true;
                    }
                    else if(option.rfind("autoquiet=",0)==0)autoQuiet=std::atoi(option.c_str()+10)!=0;
                    else if(option.rfind("tightfollow=",0)==0)tightFollow=std::atoi(option.c_str()+12)!=0;
                    else if(option.rfind("tightsit=",0)==0)tightSit=std::atoi(option.c_str()+9)!=0;
                    else if(option.rfind("tightprone=",0)==0)tightProne=std::atoi(option.c_str()+11)!=0;
                    else if(option.rfind("tightwake=",0)==0)tightWake=std::atoi(option.c_str()+10)!=0;
                    else if(option.rfind("tightrest=",0)==0)tightRest=std::atoi(option.c_str()+10)!=0;
                    else if(option.rfind("tightdizzy=",0)==0)tightDizzy=std::atoi(option.c_str()+11)!=0;
                    else if(option.rfind("tightboard=",0)==0)tightBoard=std::atoi(option.c_str()+11)!=0;
                }
                if(legacyLowPower&&!rateSet)rateMode=Fps60;
            }
        }
        pet.opacity=opacity;
        pet.voice=sounds;
        gEnglish=english;
        pet.tightFollow=tightFollow&&supportsRestCycle(pet.coat);
        pet.tightWake=tightWake;
        pet.tightSit=tightSit;
        pet.tightProne=tightProne;
        pet.tightRestPosition=tightRest;
        pet.tightDizzy=tightDizzy;
        pet.tightBoardExit=tightBoard;
        pet.capHz=effectiveHz();
    }

void App::refreshSettings(){
        if(!dialog)return;
        suppress=true;
        SetWindowTextW(dialog,tr(L"猫猫光标设置",L"CatCursor Settings"));
        SetDlgItemTextW(dialog,CtlLblLanguage,tr(L"语言",L"Language"));
        SetDlgItemTextW(dialog,CtlLblCoat,tr(L"动物",L"Animal"));
        SetDlgItemTextW(dialog,CtlLblSize,tr(L"大小",L"Size"));
        SetDlgItemTextW(dialog,CtlLblOpacity,tr(L"动物和毛线球不透明度",L"Pet and Yarn Opacity"));
        SetDlgItemTextW(dialog,CtlLblPointer,tr(L"指针模式",L"Pointer"));
        SetDlgItemTextW(dialog,CtlLblRate,tr(L"帧率上限",L"Frame Rate Limit"));
        SetDlgItemTextW(dialog,CtlShapes,tr(L"指针形状随场景变化",L"Adaptive Pointer Shapes"));
        SetDlgItemTextW(dialog,CtlSounds,tr(L"动物音效",L"Animal Sounds"));
        SetDlgItemTextW(dialog,CtlEconomy,tr(L"使用本地烘焙数据（低 CPU）",L"Use Local Baked Frames (Low CPU)"));
        SetDlgItemTextW(dialog,CtlStartup,tr(L"开机静默自启",L"Launch Silently at Login"));
        SetDlgItemTextW(dialog,CtlUpdates,tr(L"更新提醒",L"Update Notifications"));
        SetDlgItemTextW(dialog,CtlAutoQuiet,tr(L"全屏/游戏自动静默",L"Auto-Quiet in Fullscreen/Games"));
        SetDlgItemTextW(dialog,CtlTightFollow,tr(L"紧密跟随",L"Tight Follow"));
        SetDlgItemTextW(dialog,CtlTightSit,tr(L"  坐姿后直接跟随",L"  Follow Directly After Sitting"));
        SetDlgItemTextW(dialog,CtlTightProne,tr(L"  趴姿后直接跟随",L"  Follow Directly After Lying"));
        SetDlgItemTextW(dialog,CtlTightWake,tr(L"  睡醒后跳过伸展和慢追",L"  Skip Stretch and Slow Follow on Wake"));
        SetDlgItemTextW(dialog,CtlTightRest,tr(L"  停步后就近休息",L"  Rest Nearby After Stopping"));
        SetDlgItemTextW(dialog,CtlTightDizzy,tr(L"  眩晕转圈时继续跟随",L"  Keep Following While Dizzy"));
        SetDlgItemTextW(dialog,CtlTightBoard,tr(L"  三花德文加快下板",L"  Devon Leaves the Board Faster"));
        SetDlgItemTextW(dialog,CtlCheckUpdates,tr(L"检查更新…",L"Check for Updates…"));
        SetDlgItemTextW(dialog,CtlClose,tr(L"关闭",L"Close"));
        SendDlgItemMessageW(dialog,CtlLanguage,CB_RESETCONTENT,0,0);
        for(const wchar_t* item:{L"简体中文",L"English"})
            SendDlgItemMessageW(dialog,CtlLanguage,CB_ADDSTRING,0,reinterpret_cast<LPARAM>(item));
        SendDlgItemMessageW(dialog,CtlLanguage,CB_SETCURSEL,english?1:0,0);
        SendDlgItemMessageW(dialog,CtlCoat,CB_RESETCONTENT,0,0);
        for(int i=0;i<numCoats;++i)
            SendDlgItemMessageW(dialog,CtlCoat,CB_ADDSTRING,0,reinterpret_cast<LPARAM>(coatTitle(i)));
        SendDlgItemMessageW(dialog,CtlCoat,CB_SETCURSEL,pet.coat,0);
        SendDlgItemMessageW(dialog,CtlSize,CB_RESETCONTENT,0,0);
        for(const wchar_t* item:{tr(L"小",L"Small"),tr(L"中",L"Medium"),tr(L"大",L"Large")})
            SendDlgItemMessageW(dialog,CtlSize,CB_ADDSTRING,0,reinterpret_cast<LPARAM>(item));
        SendDlgItemMessageW(dialog,CtlSize,CB_SETCURSEL,pet.size==55?0:pet.size==116?2:1,0);
        SendDlgItemMessageW(dialog,CtlOpacity,TBM_SETPOS,TRUE,opacity);
        wchar_t label[16];swprintf_s(label,L"%d%%",opacity);
        SetDlgItemTextW(dialog,CtlOpacityLabel,label);
        SendDlgItemMessageW(dialog,CtlPointer,CB_RESETCONTENT,0,0);
        for(const wchar_t* item:{tr(L"激光光标",L"Laser Cursor"),
                                 tr(L"系统指针",L"System Pointer"),
                                 tr(L"系统指针和红点",L"System Pointer and Laser Dot")})
            SendDlgItemMessageW(dialog,CtlPointer,CB_ADDSTRING,0,reinterpret_cast<LPARAM>(item));
        SendDlgItemMessageW(dialog,CtlPointer,CB_SETCURSEL,pointer,0);
        SendDlgItemMessageW(dialog,CtlRate,CB_RESETCONTENT,0,0);
        for(const wchar_t* item:{tr(L"自动高刷（推荐）",L"Auto High Refresh (Recommended)"),
                                 tr(L"60 FPS（低占用）",L"60 FPS (Low CPU)"),
                                 tr(L"30 FPS（极省电）",L"30 FPS (Battery Saver)")})
            SendDlgItemMessageW(dialog,CtlRate,CB_ADDSTRING,0,reinterpret_cast<LPARAM>(item));
        SendDlgItemMessageW(dialog,CtlRate,CB_SETCURSEL,rateMode,0);
        CheckDlgButton(dialog,CtlShapes,pet.shapes?BST_CHECKED:BST_UNCHECKED);
        EnableWindow(GetDlgItem(dialog,CtlShapes),pointer==0);
        CheckDlgButton(dialog,CtlSounds,sounds?BST_CHECKED:BST_UNCHECKED);
        CheckDlgButton(dialog,CtlEconomy,baked?BST_CHECKED:BST_UNCHECKED);
        CheckDlgButton(dialog,CtlStartup,startupOn()?BST_CHECKED:BST_UNCHECKED);
        CheckDlgButton(dialog,CtlUpdates,updatesEnabled?BST_CHECKED:BST_UNCHECKED);
        CheckDlgButton(dialog,CtlAutoQuiet,autoQuiet?BST_CHECKED:BST_UNCHECKED);
        CheckDlgButton(dialog,CtlTightFollow,tightFollow?BST_CHECKED:BST_UNCHECKED);
        CheckDlgButton(dialog,CtlTightSit,tightSit?BST_CHECKED:BST_UNCHECKED);
        CheckDlgButton(dialog,CtlTightProne,tightProne?BST_CHECKED:BST_UNCHECKED);
        CheckDlgButton(dialog,CtlTightWake,tightWake?BST_CHECKED:BST_UNCHECKED);
        CheckDlgButton(dialog,CtlTightRest,tightRest?BST_CHECKED:BST_UNCHECKED);
        CheckDlgButton(dialog,CtlTightDizzy,tightDizzy?BST_CHECKED:BST_UNCHECKED);
        CheckDlgButton(dialog,CtlTightBoard,tightBoard?BST_CHECKED:BST_UNCHECKED);
        const bool tightAvailable=supportsRestCycle(pet.coat);
        EnableWindow(GetDlgItem(dialog,CtlTightFollow),tightAvailable);
        for(int id:{int(CtlTightSit),int(CtlTightProne),int(CtlTightWake),
                    int(CtlTightRest),int(CtlTightDizzy),int(CtlTightBoard)})
            EnableWindow(GetDlgItem(dialog,id),tightAvailable&&tightFollow);
        SetDlgItemTextW(dialog,CtlPause,paused?tr(L"恢复",L"Resume"):tr(L"暂停",L"Pause"));
        SetDlgItemTextW(dialog,CtlHint,bakeHint().c_str());
        const std::wstring rawVersion=updates::executableVersion();
        const std::wstring version=rawVersion.empty()?std::wstring():updates::versionLabel(rawVersion);
        SetDlgItemTextW(dialog,CtlVersion,version.c_str());
        suppress=false;
    }

void App::onOpacityScroll(HWND bar){
        if(!dialog||suppress||bar!=GetDlgItem(dialog,CtlOpacity))return;
        int v=std::clamp(int(SendDlgItemMessageW(dialog,CtlOpacity,TBM_GETPOS,0,0)),10,100);
        if(v==opacity)return;
        opacity=v;pet.opacity=v;
        wchar_t label[16];swprintf_s(label,L"%d%%",v);
        SetDlgItemTextW(dialog,CtlOpacityLabel,label);
        dirty=true;
        settings(true);
    }

void App::onSettingsCommand(WPARAM wp){
        int id=LOWORD(wp),code=HIWORD(wp);
        if(suppress||!dialog)return;
        if(code==CBN_SELCHANGE&&id==CtlLanguage){
            int i=int(SendDlgItemMessageW(dialog,CtlLanguage,CB_GETCURSEL,0,0));
            bool en=i==1;
            if(en!=english){
                english=en;gEnglish=en;
                settings(true);
                refreshSettings();
                refreshTrayText();
            }
        }else if(code==CBN_SELCHANGE&&id==CtlCoat){
            int i=int(SendDlgItemMessageW(dialog,CtlCoat,CB_GETCURSEL,0,0));
            if(i>=0&&i<numCoats&&i!=pet.coat){
                pet.coat=i;pet.stopSounds();pet.resetGesture();
                dirty=true;settings(true);onBakeTargetChanged();refreshSettings();
            }
        }else if(code==CBN_SELCHANGE&&id==CtlSize){
            static constexpr int sizes[3]={55,78,116};
            int i=int(SendDlgItemMessageW(dialog,CtlSize,CB_GETCURSEL,0,0));
            if(i>=0&&i<3&&pet.size!=sizes[i]){pet.size=sizes[i];dirty=true;settings(true);onBakeTargetChanged();}
        }else if(code==CBN_SELCHANGE&&id==CtlPointer){
            int i=int(SendDlgItemMessageW(dialog,CtlPointer,CB_GETCURSEL,0,0));
            if(i>=0&&i<3&&i!=pointer){
                pointer=i;applyPointer();
                EnableWindow(GetDlgItem(dialog,CtlShapes),pointer==0);
                dirty=true;settings(true);
            }
        }else if(code==CBN_SELCHANGE&&id==CtlRate){
            int i=int(SendDlgItemMessageW(dialog,CtlRate,CB_GETCURSEL,0,0));
            if(i>=0&&i<3&&i!=rateMode){
                rateMode=i;pet.capHz=effectiveHz();reschedule=true;dirty=true;settings(true);
                ccLog(L"fps: mode=%ls cap=%dHz",rateMode==Fps30?L"30":rateMode==Fps60?L"60":L"auto",
                    effectiveHz());
            }
        }else if(code==BN_CLICKED){
            if(id==CtlShapes){
                pet.shapes=IsDlgButtonChecked(dialog,CtlShapes)==BST_CHECKED;
                if(pointer==0)applyPointer();
                settings(true);
            }else if(id==CtlSounds){
                sounds=IsDlgButtonChecked(dialog,CtlSounds)==BST_CHECKED;
                pet.voice=sounds;
                if(!sounds){pet.stopSounds();pet.sound.release();}
                settings(true);
            }else if(id==CtlEconomy){
                setBaked(IsDlgButtonChecked(dialog,CtlEconomy)==BST_CHECKED);
                settings(true);
            }else if(id==CtlStartup){
                toggleStartup(dialog);
                refreshSettings();
            }else if(id>=CtlTightFollow&&id<=CtlTightBoard){
                const bool on=IsDlgButtonChecked(dialog,id)==BST_CHECKED;
                if(id==CtlTightFollow)tightFollow=on;
                else if(id==CtlTightSit)tightSit=on;
                else if(id==CtlTightProne)tightProne=on;
                else if(id==CtlTightWake)tightWake=on;
                else if(id==CtlTightRest)tightRest=on;
                else if(id==CtlTightDizzy)tightDizzy=on;
                else if(id==CtlTightBoard)tightBoard=on;
                settings(true);
                refreshSettings();
            }else if(id==CtlCheckUpdates){
                openUpdateWindow(nullptr);
            }else if(id==CtlUpdates){
                updatesEnabled=IsDlgButtonChecked(dialog,CtlUpdates)==BST_CHECKED;
                settings(true);
                if(updatesEnabled){
                    scheduleUpdates();
                }else if(control){
                    KillTimer(control,kUpdateTimerId);
                }
            }else if(id==CtlAutoQuiet){
                autoQuiet=IsDlgButtonChecked(dialog,CtlAutoQuiet)==BST_CHECKED;
                settings(true);
                if(!autoQuiet&&quiet)leaveQuiet(L"auto-quiet disabled");
                else if(autoQuiet)updateAutoQuiet(now(),true);
            }else if(id==CtlPause){
                pause();
            }else if(id==CtlClose){
                DestroyWindow(dialog);
            }
        }
    }

INT_PTR CALLBACK App::settingsProc(HWND w,UINT msg,WPARAM wp,LPARAM lp){
        App* self=reinterpret_cast<App*>(GetWindowLongPtrW(w,GWLP_USERDATA));
        if(msg==WM_INITDIALOG){
            self=reinterpret_cast<App*>(lp);
            SetWindowLongPtrW(w,GWLP_USERDATA,reinterpret_cast<LONG_PTR>(self));
            self->dialog=w;
            self->refreshSettings();
            SetTimer(w,1,300,nullptr);
            return TRUE;
        }
        if(!self)return FALSE;
        try{
            if(msg==WM_COMMAND){self->onSettingsCommand(wp);return TRUE;}
            if(msg==WM_HSCROLL){self->onOpacityScroll(reinterpret_cast<HWND>(lp));return TRUE;}
            if(msg==WM_TIMER&&wp==1){
                SetDlgItemTextW(w,CtlHint,self->bakeHint().c_str());
                return TRUE;
            }
            if(msg==WM_CLOSE){DestroyWindow(w);return TRUE;}
            if(msg==WM_DESTROY){KillTimer(w,1);if(self->dialog==w)self->dialog=nullptr;return TRUE;}
        }catch(...){ccLog(L"exception in settings dialog msg=0x%04X",msg);}
        return FALSE;
    }

void App::openSettings(){
        if(dialog){
            ShowWindow(dialog,SW_SHOWNORMAL);SetForegroundWindow(dialog);refreshSettings();
            return;
        }
        dialog=CreateDialogParamW(instance,MAKEINTRESOURCEW(kSettingsDialog),nullptr,settingsProc,reinterpret_cast<LPARAM>(this));
        if(!dialog){ccLog(L"settings: CreateDialogParam failed err=%lu",GetLastError());return;}
        ShowWindow(dialog,SW_SHOWNORMAL);
        SetForegroundWindow(dialog);
    }
