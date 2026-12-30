#include "app.h"

bool App::moved() const {
        POINT p{};
        return GetCursorPos(&p) && (p.x!=pet.last.x || p.y!=pet.last.y);
    }
    // Relaunch this exe elevated (UAC): only an administrator CatCursor can
    // read raw input while an elevated window is in the foreground. The new
    // instance starts with --elevated and waits for our single-instance mutex.

void App::relaunchElevated(){
        wchar_t exe[MAX_PATH]{};
        GetModuleFileNameW(nullptr,exe,MAX_PATH);
        SHELLEXECUTEINFOW si{};
        si.cbSize=sizeof(si);
        si.fMask=SEE_MASK_NOCLOSEPROCESS|SEE_MASK_FLAG_NO_UI;
        si.lpVerb=L"runas";
        si.lpFile=exe;
        si.lpParameters=L"--elevated";
        si.nShow=SW_SHOWNORMAL;
        if(ShellExecuteExW(&si)){
            if(si.hProcess)CloseHandle(si.hProcess);
            quit=true;
        }
    }

void App::hintElevatedWindow(double t){
        if(elevated||hinted||t-hintTime<.6)return;
        hintTime=t;
        HWND fg=GetForegroundWindow();
        DWORD pid=0;
        if(fg)GetWindowThreadProcessId(fg,&pid);
        HANDLE p=pid?OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION,FALSE,pid):nullptr;
        if(!p)return;
        DWORD level=integrityLevel(p);
        CloseHandle(p);
        if(level<=selfIL)return;
        hinted=true;
        NOTIFYICONDATA n{};
        n.cbSize=sizeof(n);n.hWnd=control;n.uID=1;n.uFlags=NIF_INFO;n.dwInfoFlags=NIIF_INFO;
        wcscpy_s(n.szInfoTitle,tr(L"猫猫光标",L"CatCursor"));
        wcscpy_s(n.szInfo,tr(
            L"当前窗口以管理员身份运行，猫猫收不到滚轮和点击。可右键托盘图标选择“以管理员身份重启”。",
            L"The foreground window is running as administrator, so CatCursor cannot receive wheel or click input. Right-click the tray icon and choose “Restart as Administrator”."));
        Shell_NotifyIcon(NIM_MODIFY,&n);
    }

void App::prunePtpDevices(){
        UINT n=0;
        GetRawInputDeviceList(nullptr,&n,sizeof(RAWINPUTDEVICELIST));
        if(!n)return;
        std::vector<RAWINPUTDEVICELIST> list(n);
        UINT got=GetRawInputDeviceList(list.data(),&n,sizeof(RAWINPUTDEVICELIST));
        if(got==UINT(-1))return;
        ptp.erase(std::remove_if(ptp.begin(),ptp.end(),[&](const PtpDev& d){
            for(UINT i=0;i<got;i++)if(list[i].hDevice==d.h)return false;
            return true;
        }),ptp.end());
    }

    App::PtpDev* App::ptpDevice(HANDLE h){
        for(auto& d:ptp)if(d.h==h)return d.pp?&d:nullptr;
        // Drop touchpads that were unplugged so old preparsed data does not
        // stay in memory across device reconnects.
        prunePtpDevices();
        PtpDev d;d.h=h;
        UINT sz=0;
        if(GetRawInputDeviceInfoW(h,RIDI_PREPARSEDDATA,nullptr,&sz)!=UINT(-1)&&sz){
            d.raw.resize(sz);
            if(GetRawInputDeviceInfoW(h,RIDI_PREPARSEDDATA,d.raw.data(),&sz)!=UINT(-1)){
                d.pp=reinterpret_cast<PHIDP_PREPARSED_DATA>(d.raw.data());
                HIDP_CAPS caps{};
                if(HidP_GetCaps(d.pp,&caps)!=HIDP_STATUS_SUCCESS||caps.UsagePage!=0x0D||caps.Usage!=0x05){
                    d.pp=nullptr;
                }else{
                    d.links=caps.NumberLinkCollectionNodes;
                    USHORT n=caps.NumberInputValueCaps;
                    std::vector<HIDP_VALUE_CAPS> vc(n?n:1);
                    if(n&&HidP_GetValueCaps(HidP_Input,vc.data(),&n,d.pp)==HIDP_STATUS_SUCCESS)
                        for(USHORT i=0;i<n;i++){
                            if(vc[i].IsRange||vc[i].UsagePage!=0x01)continue;
                            if(vc[i].NotRange.Usage==0x30&&!d.rangeX)d.rangeX=vc[i].LogicalMax;
                            if(vc[i].NotRange.Usage==0x31&&!d.rangeY)d.rangeY=vc[i].LogicalMax;
                        }
                    if(d.rangeX<=0)d.rangeX=4096;
                    if(d.rangeY<=0)d.rangeY=4096;
                }
            }
        }
        ptp.push_back(std::move(d));
        return ptp.back().pp?&ptp.back():nullptr;
    }

void App::touchInput(const RAWINPUT* ri){
        const auto& hd=ri->data.hid;
        if(!hd.dwSizeHid||!hd.dwCount)return;
        PtpDev* d=ptpDevice(ri->header.hDevice);
        if(!d)return;
        double t=now();
        for(DWORD c=0;c<hd.dwCount;c++){
            const BYTE* report=hd.bRawData+c*hd.dwSizeHid;
            double sx=0,sy=0;int n=0;
            for(USHORT link=1;link<d->links&&n<16;link++){
                USHORT us[16];ULONG un=16;
                if(HidP_GetUsages(HidP_Input,0x0D,link,us,&un,d->pp,(PCHAR)report,hd.dwSizeHid)!=HIDP_STATUS_SUCCESS)continue;
                bool tip=false;
                for(ULONG k=0;k<un;k++)if(us[k]==0x42)tip=true;
                if(!tip)continue;
                ULONG x=0,y=0;
                if(HidP_GetUsageValue(HidP_Input,0x01,link,0x30,&x,d->pp,(PCHAR)report,hd.dwSizeHid)!=HIDP_STATUS_SUCCESS)continue;
                if(HidP_GetUsageValue(HidP_Input,0x01,link,0x31,&y,d->pp,(PCHAR)report,hd.dwSizeHid)!=HIDP_STATUS_SUCCESS)continue;
                sx+=x;sy+=y;n++;
            }
            if(n!=2){ptpTrack=false;ptpAccX=ptpAccY=0;continue;}
            double cx=sx/2,cy=sy/2;
            if(ptpTrack&&t-ptpLast<.12){
                double dx=(cx-ptpPrevX)/d->rangeX,dy=(cy-ptpPrevY)/d->rangeY;
                // Ignore implausible single-frame jumps (contact re-ordering).
                if(std::fabs(dx)<.25&&std::fabs(dy)<.25){ptpAccX+=dx;ptpAccY+=dy;}
            }else{
                ptpAccX=ptpAccY=0;ptpAccT=t;
            }
            ptpTrack=true;ptpPrevX=cx;ptpPrevY=cy;ptpLast=t;
            // Only count motion within a half-second window so slow drift of
            // resting fingers cannot accumulate into a scroll.
            if(t-ptpAccT>.5){ptpAccX=ptpAccY=0;ptpAccT=t;}
            // ~4% of the touchpad span: a real swipe reaches it within a few
            // frames while ghost edge contacts stay below 2%.
            constexpr double threshold=.04;
            if(std::fabs(ptpAccY)>=threshold||std::fabs(ptpAccX)>=threshold){
                ptpAccX=ptpAccY=0;ptpAccT=t;
                if((pet.action.kind!=black_roll.kind && pet.action.kind!=NK_Roll)||t-pet.actionTime>=.64){
                    pet.play(black_roll,.64,t);dirty=true;
                }
            }
        }
    }

void App::onVolume(bool up){
        if(paused||quiet||benchmark)return;
        double t=now();
        if(pet.drag)return;
        pet.play(black_meow,1.1,t);
        if(sounds)pet.sound.call(audio::packForCoat(coats[pet.coat].key),up,t,volume.audibleNow());
        dirty=true;
    }

void App::input(HRAWINPUT h){
        if(paused||quiet||benchmark)return;
        UINT len=0;
        GetRawInputData(h,RID_INPUT,nullptr,&len,sizeof(RAWINPUTHEADER));
        if(len<sizeof(RAWINPUT))len=sizeof(RAWINPUT);
        if(rawbuf.size()<len)rawbuf.resize(len);
        if(GetRawInputData(h,RID_INPUT,rawbuf.data(),&len,sizeof(RAWINPUTHEADER))==UINT(-1))return;
        auto* ri=reinterpret_cast<RAWINPUT*>(rawbuf.data());
        if(ri->header.dwType==RIM_TYPEHID){touchInput(ri);return;}
        auto& m=ri->data.mouse;
        auto f=m.usButtonFlags;
        if(!f&&!m.lLastX&&!m.lLastY&&!(m.usFlags&MOUSE_MOVE_ABSOLUTE))return;
        // Raw motion can continue with a clipped pointer, e.g. in a game.
        if(!f && sleeping && !moved())return;
        dirty=true;
        if(!f)return;
        double t=now();
        if(f&RI_MOUSE_LEFT_BUTTON_DOWN){
            GetCursorPos(&down);held=true;pet.resetGesture();pet.play(black_pawLeft,.42,t);
        }
        if(f&RI_MOUSE_LEFT_BUTTON_UP){
            held=false;pet.drop(t);
            if(pointer==0)laser.set(1);
        }
        if(f&RI_MOUSE_RIGHT_BUTTON_DOWN)pet.play(black_pawRight,.42,t);
        if(f&RI_MOUSE_MIDDLE_BUTTON_DOWN)pet.play(black_pawBoth,.52,t);
        if(f&(RI_MOUSE_WHEEL|RI_MOUSE_HWHEEL)){
            if((pet.action.kind!=black_roll.kind && pet.action.kind!=NK_Roll) || t-pet.actionTime>=.64)
                pet.play(black_roll,.64,t);
        }
    }
