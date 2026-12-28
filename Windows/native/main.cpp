#define NOMINMAX
#include <windows.h>
#include <shellapi.h>
#include <shellscalingapi.h>
#include <wtsapi32.h>
#include <chrono>
#include <string>
#include <vector>
#include <fstream>
extern "C"{
#include <hidsdi.h>
#include <hidpi.h>
}
#include "graphics.h"
#include "laser.h"
#include "startup.h"

constexpr double pi=3.141592653589793, tau=2*pi;
constexpr double sleepAfter=4.4, sleepCycle=3.6;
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
static bool isElevated(){
    HANDLE token=nullptr;
    if(!OpenProcessToken(GetCurrentProcess(),TOKEN_QUERY,&token))return false;
    TOKEN_ELEVATION e{};DWORD n=sizeof(e);
    bool on=GetTokenInformation(token,TokenElevation,&e,n,&n)&&e.TokenIsElevated;
    CloseHandle(token);return on;
}
static DWORD integrityLevel(HANDLE process){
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
struct Pet {
    SpriteSupply supply;
    Layer cat,yarn;
    HMONITOR screen=nullptr;
    RECT area{};
    double dpi=1,x=0,y=0,angle=-pi/4,phase=0,lastMove=0,actionTime=-10;
    double ballX=0,ballY=0,vx=0,vy=0,spin=0,released=-10,wake=-10;
    double lastTurn=-10;
    int direction=0,turns=0;
    int size=78;
int coat=0;
    bool drag=false,shapes=true,flipped=false;
    POINT last{};
    Clip action{};
    double duration=0;

    void play(Clip clip,double seconds,double t){
        action=clip;duration=seconds;actionTime=t;lastMove=t;wake=-10;
    }
    void drop(double t){
        if(!drag)return;
        drag=false; released=t; lastMove=t;
    }
    double render(POINT p,double t,double dt){
        auto monitor=MonitorFromPoint(p,MONITOR_DEFAULTTONEAREST);
        bool changed=monitor!=screen;
        if(changed){
            screen=monitor;
            MONITORINFO info{};info.cbSize=sizeof(info);
            GetMonitorInfo(screen,&info);area=info.rcMonitor;
            UINT a=96,b=96;GetDpiForMonitor(screen,MDT_EFFECTIVE_DPI,&a,&b);
            dpi=a/96.;
        }
        double s=dpi*size/100.;
        if(changed){
            x=p.x+36*s;y=p.y-10*s;last=p;lastMove=t;
            released=-10;vx=vy=0;
        }
        double dx=p.x-last.x,dy=p.y-last.y;
        if(dx||dy){
            if(t-lastMove>4.4)wake=t;
            lastMove=t;
            if(!drag && std::abs(dx)>6*dpi){
                int sign=dx>0?1:-1;
                if(sign!=direction){
                    turns=t-lastTurn<.19?turns+1:1;
                    direction=sign;lastTurn=t;
                    if(turns>=6 && t-actionTime>2){
                        play(black_spinFall,2.2,t);turns=0;
                    }
                }
            }
        }
        last=p;
        double quiet=t-lastMove;
        double ax=p.x-x,ay=p.y-y;
        double dist=std::hypot(ax,ay);
        double desired=angle;
        if(dist>6*s)desired=std::atan2(ax,ay/.55);
        if(quiet>.35&&!drag)desired=-pi/4;
        angle=std::remainder(angle+std::clamp(std::remainder(desired-angle,tau),-14*dt,14*dt),tau);
        // While dragging, the pointer keeps its real cursor shape (the I-beam
        // when selecting text), so the yarn ball no longer sits on the pointer.
        // The ball disc (radius 20.4 rig units, centre 15.75 units above the
        // sprite anchor) is pushed back along the pointer-to-cat axis until it
        // clears the same 12 logical px pointer circle that resting frames keep
        // clear, and the cat keeps its original 48-unit reach behind the ball.
        // The cat-to-ball spacing keeps the original elliptical (0.42) squash;
        // only the ball's offset from the pointer is measured as true distance.
        double ex=std::sin(angle),ey=.42*std::cos(angle),el=std::hypot(ex,ey);
        double nx=ex/el,ny=ey/el;
        double ballDist=drag?(20.4*s+12*dpi+1.5):0;
        double bcx=p.x-ballDist*nx,bcy=p.y-ballDist*ny;
        double gap=drag?0:36*s;
        double tx=drag?bcx-48*s*ex:p.x-gap*ex;
        double ty=drag?bcy-48*s*ey:p.y-gap*ey;
        tx=std::clamp(tx,area.left+32*s,area.right-32*s);
        // Paw swipes, rolling, spinning and dragging keep the original close
        // hover; resting/travelling frames keep the pointer circle (12 logical
        // px x DPI) and the top strip (44 logical px x DPI) clear of the sprite.
        bool interactive=drag || t-actionTime<duration;
        if(interactive) ty=std::clamp(ty,area.top+80*s,area.bottom-12*s);
        else ty=std::min(ty,area.bottom-12*s);
        double radius=12*dpi+0.5,minTop=area.top+44*dpi;
        double ntx=tx,nty=ty;
        Clip clip=black_idle;
double progress=std::fmod(t/4,1.),hz=60,speed=0;
        int id=-1;
        bool movingClip=false,anchored=false;
        double nextPhase=phase;
        for(int pass=0;pass<3;pass++){
            if(!interactive && id>=0){
                auto fb=supply.sprite(id,s/2);
                if(!fb->silhouette.empty()){
                    placement::place(p.x,p.y,ntx,nty,fb->silhouette,radius,minTop);
                    anchored=true;
                }
            }
            speed=std::hypot(ntx-x,nty-y)/s;
            clip=black_idle;progress=std::fmod(t/4,1.);hz=60;movingClip=false;
            if(drag){
                clip=black_stretch;progress=std::fmod(t/2.8,1.);
            }else if(t-actionTime<duration){
                clip=action;progress=(t-actionTime)/duration;
            }else if(t-wake<.32 && speed<45){
                clip=black_wake;progress=(t-wake)/.32;
            }else if(quiet>=sleepAfter){
                // Finish one breathing cycle, then hold the first sleeping pose.
                clip=black_sleep;
                bool settled=quiet>=sleepAfter+sleepCycle;
                progress=settled?0.:(quiet-sleepAfter)/sleepCycle;
                hz=settled?0:10;
            }else if(quiet>=2.3){
                clip=black_lieDown;progress=(quiet-2.3)/2.1;hz=20;
            }else if(quiet>=1.1){
                clip=black_sit;progress=(quiet-1.1)/4;hz=12;
            }else if(speed>2.5){
                clip=speed>20?black_run:black_walk;movingClip=true;
                nextPhase=std::fmod(phase+dt*(speed>20?2.27:1.39),1.);
                progress=nextPhase;
            }else if(quiet>.85)hz=15;
            int nid=clip.at(angle,progress)+coat*coatOffset;
            if(nid==id)break;
            id=nid;anchored=false;
        }
        if(movingClip)phase=nextPhase;
        auto fb=supply.sprite(id,s/2);
        if(!interactive && !anchored && !fb->silhouette.empty()){
            placement::place(p.x,p.y,ntx,nty,fb->silhouette,radius,minTop);
            speed=std::hypot(ntx-x,nty-y)/s;
        }
        double follow=1-std::exp(-dt*(drag?28:15));
        if(changed){x=ntx;y=nty;}
        else{
            x+=(ntx-x)*follow;y+=(nty-y)*follow;
            if(speed<.3){x=ntx;y=nty;}
        }
        if(!interactive && !fb->silhouette.empty())
            placement::place(p.x,p.y,x,y,fb->silhouette,radius,minTop);
        cat.show(*fb,x,y);
        if(drag || t-released<.9){
            if(drag){
                vx=std::clamp(.65*vx+.35*dx/dt,-1100*s,1100*s);
                vy=std::clamp(.65*vy+.35*dy/dt,-1100*s,1100*s);
                // Mirror the ball sprite when the ball sits to the pointer's
                // left so its loose tail trails away from the pointer instead
                // of curling into the clearance circle. The dead band is kept
                // to ~4.6 degrees: measured against the baked frames, the
                // wrong mirror still keeps >= 12 px at sin <= 0.1 but dips to
                // 11.1 px by sin 0.17.
                if(std::sin(angle)>.08)flipped=true;
                else if(std::sin(angle)<-.08)flipped=false;
                // Sprite anchor is the bottom-centre of the 20.4-unit disc;
                // its centre sits 15.75 units above the anchor.
                ballX=bcx;ballY=bcy+15.75*s;
            }else{
                vx*=std::exp(-5*dt);vy*=std::exp(-5*dt);
                ballX+=vx*dt;ballY+=vy*dt;
            }
            spin=std::fmod(spin+std::hypot(vx,vy)*dt/(tau*17*s),1.);
            int alpha=drag?255:int(255*std::min(1.,(.9-t+released)*2));
            const Clip& ballClip=flipped?ballFlip:ball;
            auto bs=supply.sprite(ballClip.at(0,spin),s/2);
            bool yarnWasHidden=yarn.last==-1;
            yarn.show(*bs,ballX,ballY,alpha);
            // Both layers are topmost; raise the cat above the yarn once when
            // the ball appears instead of reordering every frame.
            if(yarnWasHidden) SetWindowPos(cat.hwnd,HWND_TOPMOST,0,0,0,0,SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE|SWP_NOOWNERZORDER);
            hz=60;
        }else yarn.hide();
        return hz?1/hz:0;
    }
};

constexpr int numCoats=sizeof(coats)/sizeof(coats[0]);
static_assert(ball.first==numCoats*coatOffset);

struct App {
    Pet pet;
    Laser laser;
    NOTIFYICONDATA tray{};
    HWND control=nullptr;
    HANDLE timer=nullptr;
    HWINEVENTHOOK foregroundHook=nullptr;
    static constexpr UINT repairMessage=WM_APP+2;
    static inline App* activeInstance=nullptr;
    static void CALLBACK onForegroundChanged(HWINEVENTHOOK,DWORD,HWND,LONG,LONG,DWORD,DWORD){
        if(activeInstance && activeInstance->control) PostMessageW(activeInstance->control,repairMessage,0,0);
    }
    UINT taskbar=RegisterWindowMessage(L"TaskbarCreated");
    bool paused=false,held=false,dirty=true,quit=false,benchmark=false,failed=false;
    bool elevated=false,hinted=false;
    double hintTime=-10;
    DWORD selfIL=0;
    bool economy=false,idleTest=false,sleeping=false;
    POINT down{};
    double fps=0;
    std::wstring prefs;
    void settings(bool save){
        if(save){
            std::ofstream file(prefs.c_str());
            file<<coats[pet.coat].key<<"\n"<<pet.size<<"\n"<<(pet.shapes?1:0)<<"\n"
                <<(economy?"fps=30":"fps=60")<<"\n";
        }else{
            std::ifstream file(prefs.c_str());
            std::string coat;int s,sh=1;
            if(file>>coat>>s){
                for(int i=0;i<numCoats;++i)if(coat==coats[i].key)pet.coat=i;
                if(s==55||s==78||s==116)pet.size=s;
                if(file>>sh)pet.shapes=sh!=0;
                std::string option;
                if(file>>option)economy=option=="fps=30";
            }
        }
    }
    void listen(bool enabled){
        DWORD flags=enabled?RIDEV_INPUTSINK:RIDEV_REMOVE;
        RAWINPUTDEVICE mouse{1,2,flags,enabled?control:nullptr};
        check(RegisterRawInputDevices(&mouse,1,sizeof(mouse))!=FALSE);
        // Precision touchpad contacts (usage 0x0D/0x05), best effort: systems
        // without such a device simply never deliver these reports.
        RAWINPUTDEVICE touchpad{0x0D,0x05,flags,enabled?control:nullptr};
        RegisterRawInputDevices(&touchpad,1,sizeof(touchpad));
    }
    void pause(){
        paused=!paused;
        listen(!paused);
        held=pet.drag=false;
        if(paused){
            wcscpy_s(tray.szTip,L"猫猫光标 · 已暂停");
            Shell_NotifyIcon(NIM_MODIFY,&tray);
            laser.set(0);pet.cat.hide();pet.yarn.hide();
            CancelWaitableTimer(timer);
            pet.supply.clear();
        }else{
            pet.screen=nullptr;dirty=true;
        }
        ccLog(paused?L"paused":L"resumed");
    }
    void menu(){
        HMENU m=CreatePopupMenu();
        auto add=[&](UINT id,const wchar_t* name,bool on=false){
            AppendMenu(m,MF_STRING|(on?MF_CHECKED:0),id,name);
        };
        for(int i=0;i<numCoats;++i)add(10+i,coats[i].title,pet.coat==i);
        AppendMenu(m,MF_SEPARATOR,0,nullptr);
        add(55,L"小",pet.size==55);add(78,L"中",pet.size==78);add(116,L"大",pet.size==116);
        AppendMenu(m,MF_SEPARATOR,0,nullptr);
        add(5,L"指针形状随场景变化",pet.shapes);
        add(7,L"低占用模式（30 帧）",economy);
        add(8,L"开机静默自启",startup::state(startup::command())==startup::State::on);
        if(!elevated){
            AppendMenu(m,MF_SEPARATOR,0,nullptr);
            add(6,L"以管理员身份重启（可响应管理员窗口）");
        }
        AppendMenu(m,MF_SEPARATOR,0,nullptr);
        add(3,paused?L"恢复猫猫光标":L"暂停并恢复系统指针");add(4,L"退出");
        POINT p{};GetCursorPos(&p);SetForegroundWindow(control);
        int id=TrackPopupMenu(m,TPM_RETURNCMD|TPM_RIGHTBUTTON,p.x,p.y,0,control,nullptr);
        DestroyMenu(m);PostMessage(control,WM_NULL,0,0);
        if(id==8){startup::toggle(control,startup::command());return;}
        if(id==3)pause();
        if(id==4)quit=true;
        if(id>=10&&id<10+numCoats)pet.coat=id-10;
        if(id==55||id==78||id==116)pet.size=id;
        if(id==5){pet.shapes=!pet.shapes;laser.setAdaptive(pet.shapes);}
        if(id==7)economy=!economy;
        if(id==6)relaunchElevated();
        if(id)settings(true);
        dirty=true;
    }
    bool moved() const {
        POINT p{};
        return GetCursorPos(&p) && (p.x!=pet.last.x || p.y!=pet.last.y);
    }
    // Relaunch this exe elevated (UAC): only an administrator CatCursor can
    // read raw input while an elevated window is in the foreground. The new
    // instance starts with --elevated and waits for our single-instance mutex.
    void relaunchElevated(){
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
    // Once per run: if the foreground window belongs to a higher-integrity
    // process, explain why wheel/click animations stopped and offer the fix.
    void hintElevatedWindow(double t){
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
        wcscpy_s(n.szInfoTitle,L"猫猫光标");
        wcscpy_s(n.szInfo,L"当前窗口以管理员身份运行，猫猫收不到滚轮和点击。可右键托盘图标选择“以管理员身份重启”。");
        Shell_NotifyIcon(NIM_MODIFY,&n);
    }
    // Touchpad scrolling does not always reach us as mouse input: for some
    // apps (豆包) Windows turns a two-finger scroll into "high precision wheel"
    // raw input, but pointer-aware apps (Chrome, Firefox, WorkBuddy/Electron)
    // consume it as WM_POINTERWHEEL and emit no wheel raw event at all. The
    // Windows Precision Touchpad HID collection (usage 0x0D/0x05) reports the
    // raw finger contacts globally, so read those directly and turn
    // two-finger swipes into the same roll animation.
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
    PtpDev* ptpDevice(HANDLE h){
        for(auto& d:ptp)if(d.h==h)return d.pp?&d:nullptr;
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
    void touchInput(const RAWINPUT* ri){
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
                if(pet.action.first!=black_roll.first||t-pet.actionTime>=.64){
                    pet.play(black_roll,.64,t);dirty=true;
                }
            }
        }
    }
    std::vector<BYTE> rawbuf;
    void input(HRAWINPUT h){
        if(paused||benchmark)return;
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
            GetCursorPos(&down);held=true;pet.play(black_pawLeft,.42,t);
        }
        if(f&RI_MOUSE_LEFT_BUTTON_UP){held=false;pet.drop(t);laser.set(1);}
        if(f&RI_MOUSE_RIGHT_BUTTON_DOWN)pet.play(black_pawRight,.42,t);
        if(f&RI_MOUSE_MIDDLE_BUTTON_DOWN)pet.play(black_pawBoth,.52,t);
        if(f&(RI_MOUSE_WHEEL|RI_MOUSE_HWHEEL)){
            if(pet.action.first!=black_roll.first || t-pet.actionTime>=.64)
                pet.play(black_roll,.64,t);
        }
    }
    static LRESULT CALLBACK proc(HWND w,UINT msg,WPARAM wp,LPARAM lp){
        auto self=reinterpret_cast<App*>(GetWindowLongPtr(w,GWLP_USERDATA));
        if(self)try{
            if(msg==WM_INPUT)self->input(reinterpret_cast<HRAWINPUT>(lp));
            if(msg==WM_DISPLAYCHANGE || (msg==WM_DPICHANGED && w==self->control) ||
               (msg==WM_POWERBROADCAST && wp==PBT_APMRESUMEAUTOMATIC)){
                self->pet.screen=nullptr;
                self->dirty=true;
            }
            if(msg==WM_WTSSESSION_CHANGE){
                if(wp==WTS_SESSION_LOCK)ccLog(L"session locked");
                if(wp==WTS_SESSION_UNLOCK)self->wakeUp(L"session unlock");
            }
            if(msg==WM_POWERBROADCAST && (wp==PBT_APMRESUMEAUTOMATIC||wp==PBT_APMRESUMESUSPEND))
                self->wakeUp(L"power resume");
            if(msg==WM_APP+1 && !self->benchmark){
                if(lp==WM_RBUTTONUP)self->menu();
                if(lp==WM_LBUTTONDBLCLK)self->pause();
            }
            if(msg==self->taskbar&&!self->benchmark)Shell_NotifyIcon(NIM_ADD,&self->tray);
            if(msg==self->repairMessage && !self->benchmark)self->repairOverlay();
            if(msg==WM_CLOSE||msg==WM_ENDSESSION){
                ccLog(msg==WM_CLOSE?L"quit: WM_CLOSE":L"quit: WM_ENDSESSION");
                self->quit=true;return 0;
            }
        }catch(...){ccLog(L"exception in window proc msg=0x%04X",msg);self->failed=self->quit=true;}
        return DefWindowProc(w,msg,wp,lp);
    }
    void init(HINSTANCE instance){
        pet.supply.init();
        WNDCLASS cls{};
        cls.lpfnWndProc=proc;cls.hInstance=instance;cls.lpszClassName=L"CatCursor.Native";
        check(RegisterClass(&cls)!=0);
        auto window=[&](DWORD extra){
            HWND w=CreateWindowEx(WS_EX_TOOLWINDOW|extra,cls.lpszClassName,L"CatCursor",
                WS_POPUP,0,0,1,1,nullptr,nullptr,instance,nullptr);
            check(w!=nullptr);
            SetWindowLongPtr(w,GWLP_USERDATA,reinterpret_cast<LONG_PTR>(this));
            return w;
        };
        control=window(0);
        DWORD overlay=WS_EX_NOACTIVATE|WS_EX_TRANSPARENT|WS_EX_LAYERED|WS_EX_TOPMOST;
        pet.yarn.hwnd=window(overlay);pet.cat.hwnd=window(overlay);
        timer=CreateWaitableTimerEx(nullptr,nullptr,CREATE_WAITABLE_TIMER_HIGH_RESOLUTION,TIMER_ALL_ACCESS);
        if(!timer)timer=CreateWaitableTimer(nullptr,FALSE,nullptr);
        check(timer!=nullptr);
        // Include the real recovery process in measurements. Its event stays
        // unset for the whole benchmark, so neither process changes the cursor.
        laser.init();
        if(benchmark)return;
        activeInstance=this;
        foregroundHook=SetWinEventHook(EVENT_SYSTEM_FOREGROUND,EVENT_SYSTEM_FOREGROUND,nullptr,
            onForegroundChanged,0,0,WINEVENT_OUTOFCONTEXT|WINEVENT_SKIPOWNPROCESS);
        if(!foregroundHook)ccLog(L"SetWinEventHook failed err=%lu",GetLastError());
        wchar_t folder[MAX_PATH]{};
        GetEnvironmentVariable(L"LOCALAPPDATA",folder,MAX_PATH);
        prefs=std::wstring(folder)+L"\\CatCursor";
        CreateDirectory(prefs.c_str(),nullptr);prefs+=L"\\preferences.txt";
        settings(false);
        elevated=isElevated();
        selfIL=integrityLevel(GetCurrentProcess());
        ccLog(L"start: args=[%ls] elevated=%d",GetCommandLineW(),elevated?1:0);
        if(!WTSRegisterSessionNotification(control,NOTIFY_FOR_THIS_SESSION))
            ccLog(L"WTSRegisterSessionNotification failed err=%lu",GetLastError());
        laser.setAdaptive(pet.shapes);
        listen(true);
        tray.cbSize=sizeof(tray);tray.hWnd=control;tray.uID=1;
        tray.uFlags=NIF_MESSAGE|NIF_ICON|NIF_TIP;tray.uCallbackMessage=WM_APP+1;
        tray.hIcon=LoadIcon(instance,MAKEINTRESOURCE(101));
        wcscpy_s(tray.szTip,L"猫猫光标");
        check(Shell_NotifyIcon(NIM_ADD,&tray)!=FALSE);
    }
    ~App(){
        ccLog(L"exit: destructor, restoring cursor");
        if(foregroundHook){UnhookWinEvent(foregroundHook);foregroundHook=nullptr;}
        if(activeInstance==this)activeInstance=nullptr;
        laser.set(0);
        if(tray.hWnd)Shell_NotifyIcon(NIM_DELETE,&tray);
        if(timer)CloseHandle(timer);
        for(auto w:{pet.cat.hwnd,pet.yarn.hwnd,control})if(w)DestroyWindow(w);
    }
    // After a session unlock or a resume from sleep the desktop may have
    // reloaded the default cursor scheme and a layered window's content may
    // be gone, so reinstall the laser cursors and force both layers to be
    // pushed again (Layer::show does UpdateLayeredWindow + ShowWindow).
    void wakeUp(const wchar_t* why){
        pet.screen=nullptr;dirty=true;
        if(!paused){
            pet.cat.last=-1;pet.yarn.last=-1;
            laser.reapply();
            keepTopmost();
        }
        ccLog(L"wake (%ls)",why);
    }
    // Topmost is a one-shot style at creation: if Windows or another window
    // manager repositions the overlay after a non-topmost window (or rewrites
    // its extended style) the WS_EX_TOPMOST bit is silently cleared and the
    // cat sits behind every normal window for good. Re-assert it whenever it
    // goes missing, and re-show a layer that should still be visible.
    void keepTopmost(){
        if(paused)return;
        for(Layer* layer:{&pet.yarn,&pet.cat}){
            HWND w=layer->hwnd;
            if(!w)continue;
            if(!(GetWindowLongPtr(w,GWL_EXSTYLE)&WS_EX_TOPMOST))
                SetWindowPos(w,HWND_TOPMOST,0,0,0,0,SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE|SWP_NOOWNERZORDER|SWP_NOSENDCHANGING);
            if(layer->last!=-1 && !IsWindowVisible(w))
                ShowWindow(w,SW_SHOWNOACTIVATE);
        }
        // Keep the cat above the yarn when both layers are on screen.
        if(pet.yarn.last!=-1 && pet.cat.hwnd)
            SetWindowPos(pet.cat.hwnd,HWND_TOPMOST,0,0,0,0,SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE|SWP_NOOWNERZORDER|SWP_NOSENDCHANGING);
    }
    void repairOverlay(){ keepTopmost(); }
    void run(){
        double last=-1,deadline=0,armed=-1,report=0,shortest=1,lastHealth=-10;
        int frames=0,total=0;
        double nextProbe=0;
        int sleepFrames=0;
        HANDLE waits[]{timer,laser.guard};
        double start=now();
        while(!quit){
            MSG msg;
            for(int i=0;i<64 && PeekMessage(&msg,nullptr,0,0,PM_REMOVE);++i){
                TranslateMessage(&msg);DispatchMessage(&msg);
            }
            if(quit)break;
            double t=now();
            if(!paused){
                // Window-manager z-order/style can be changed without any
                // notification we subscribe to; a cheap 2 s fallback covers the
                // gaps while the foreground hook handles the common case.
                if(t-lastHealth>=2){ repairOverlay(); lastHealth=t; }
                const double interval=economy?1./30:1./60;
                // WM_INPUT normally wakes us immediately. Also detect remote
                // or programmatic cursor moves without scheduling new frames.
                if(sleeping && t>=nextProbe){
                    nextProbe=t+1;
                    bool changed=idleTest ? t-start>=18 : moved();
                    if(changed)dirty=true;
                }
                if(dirty){
                    if(sleeping){report=t;frames=0;}
                    sleeping=false;
                    deadline=last+interval;
                    dirty=false;
                }
                if(!sleeping && t>=deadline && t-last>=interval){
                    POINT p=pet.last;GetCursorPos(&p);
                    if(benchmark){
                        double u=t-start;
                        if(u>=(idleTest?20:10)){
                            std::ofstream out("benchmark.txt");
                            out<<"seconds "<<u<<" frames "<<total<<" fps "<<total/u<<" minimum_interval_ms "<<shortest*1000<<"\n";
                            if(idleTest){
                                out<<"sleep_frames "<<sleepFrames<<"\n";
                                check(sleepFrames==0 && pet.last.x==760);
                            }
                            check(shortest>=interval && total>0);break;
                        }
                        if(idleTest){
                            // Hold still until t=18 s, then check the wake path.
                            p={u>=18?760L:700L,600};
                            if(u>=9 && u<18)++sleepFrames;
                        }else{
                            p={LONG(700+350*sin(u*4)),LONG(600+210*sin(u*6))};
                            pet.drag=u>=3&&u<6;
                            if(u>=6&&pet.released<0)pet.released=t;
                            pet.coat=u>=8.5?2:u>=7?1:0;
                            if(u>=8&&pet.actionTime<0)pet.play(black_roll,.64,t);
                        }
                    }else{
                        if(held && !(GetAsyncKeyState(VK_LBUTTON)&0x8000)){
                            held=false;pet.drop(t);
                        }
                        if(held && std::hypot(p.x-down.x,p.y-down.y)>=3)pet.drag=true;
                    }
                    double dt=std::clamp(t-last,.001,.1);
                    double period=pet.render(p,t,dt);
                    if(!benchmark)laser.set(1);
                    if(!benchmark)hintElevatedWindow(t);
                    if(total)shortest=std::min(shortest,t-last);
                    ++total;++frames;last=t;deadline=t+std::max(interval,period);
                    if(period==0){
                        sleeping=true;
                        nextProbe=t+1;
                        pet.supply.clear();
                        if(armed>=0)CancelWaitableTimer(timer);
                        armed=-1;
                        if(!benchmark){
                            wcscpy_s(tray.szTip,elevated?L"猫猫光标（管理员） · 熟睡中":L"猫猫光标 · 熟睡中");
                            Shell_NotifyIcon(NIM_MODIFY,&tray);
                        }
                    }else if(!benchmark&&t-report>=2){
                        fps=frames/(t-report);frames=0;report=t;
                        swprintf_s(tray.szTip,elevated?L"猫猫光标（管理员） · %.1f FPS":L"猫猫光标 · %.1f FPS",fps);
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
            DWORD timeout=sleeping&&!paused?DWORD(std::max(1.,std::ceil((nextProbe-now())*1000))):INFINITE;
            DWORD result=MsgWaitForMultipleObjectsEx(2,waits,timeout,QS_ALLINPUT,MWMO_INPUTAVAILABLE);
            if(result==WAIT_OBJECT_0)armed=-1;
            check(result!=WAIT_FAILED && result!=WAIT_OBJECT_0+1);
        }
        ccLog(L"main loop finished: quit=%d failed=%d",quit?1:0,failed?1:0);
        check(!failed);
    }
};

int WINAPI wWinMain(HINSTANCE instance,HINSTANCE,LPWSTR args,int){
    if(!wcsncmp(args,L"--guard ",8))return guardMain(args);
    if(!wcscmp(args,L"--restore"))return restoreScheme()?0:1;
    // --elevated: started from the tray menu's "restart as administrator"; the
    // previous instance is still exiting, so give its mutex time to vanish.
    int tries=wcsstr(args,L"--elevated")?150:1;
    // Benchmarks never install cursors or listen to input, so they get their
    // own mutex and can run while a real CatCursor instance is in the tray.
    bool benchmark=!wcscmp(args,L"--benchmark")||!wcscmp(args,L"--benchmark-30")||!wcscmp(args,L"--benchmark-idle");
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
        app.economy=!wcscmp(args,L"--benchmark-30");
        app.benchmark=app.idleTest||app.economy||!wcscmp(args,L"--benchmark");
        app.init(instance);app.run();
    }catch(...){
        code=1;
        ccLog(L"fatal: exception escaped main loop");
        if(!*args)MessageBox(nullptr,L"猫猫光标运行失败，已尝试恢复系统指针。",L"猫猫光标",MB_ICONERROR);
    }
    ccLog(L"process exit code=%d",code);
    CoUninitialize();CloseHandle(single);return code;
}
