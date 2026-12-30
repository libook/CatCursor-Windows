#pragma once
#include "graphics.h"
#include "gesture.h"
#include "sounds.h"
#include "animation_contract.h"
#include "gait_envelope.h"
#include <random>

constexpr double pi=3.141592653589793, tau=2*pi;
constexpr double sleepAfter=4.4, sleepCycle=3.6;
// Matches the original JS controller's slow wake: a slight pointer move after
// sleep plays the full 2.8 s wake clip (which includes the stretch), while a
// large or fast move cuts straight to the 35% rise pose (fastWake).
constexpr double wakePx=5, runWakePx=26, runWakeSpeed=260;
constexpr double fastWake=.26, wakeRise=.35, wakeDuration=2.8;

// v1.8 rest-cycle state machine constants (ported from CatCursor4Win main.cpp).
constexpr double restDelaySeconds=5;
constexpr double stopSwaySeconds=2.4;
constexpr double sitDownSeconds=.45, sitSeconds=15, standUpSeconds=.4;
constexpr double firstSitSway=2.5, secondSitSway=9.1, sitSwaySeconds=3.4;
constexpr double earReactionSeconds=.6;
constexpr double circleSeconds=2.1, lieDownSeconds=1.45;
constexpr double wakeSeconds=1.5, slowWakeSeconds=3.4;
constexpr double stretchHoldSeconds=.6;
constexpr double frontStretchPeak=.64, frontStretchRelease=.80;
constexpr double rearStretchPeak=.42, rearStretchRelease=.62, rearStretchClipSeconds=2.7;
constexpr double rearStretchReachScale=1.5, rearStretchRecoveryScale=1.5;
constexpr double rearStretchHoldAt=rearStretchPeak*rearStretchClipSeconds*rearStretchReachScale;
constexpr double rearStretchRecoveryClipSeconds=rearStretchClipSeconds*rearStretchRecoveryScale;
constexpr double rearStretchSeconds=rearStretchHoldAt+stretchHoldSeconds+(1-rearStretchRelease)*rearStretchRecoveryClipSeconds;
constexpr double fastWakeLaunchSeconds=1.;
constexpr double followStepSeconds=.16;
constexpr double lyingSeconds=20, dozeSeconds=1.1, sleepLoopSeconds=1, sleepTurnSeconds=2.1;
constexpr double fastWakeCursorSpeed=200;
constexpr double fastWakeCursorDistance=360;
constexpr double slowWakeSpeed=150;
constexpr double stopSpeed=4, slowWalkSpeed=30, walkSpeed=90, runSpeed=265;

struct RestBreedSleep {
    Clip sleep, turn, wake, recover, rear, rearRecover;
    double turnSeconds=0, wakeSeconds=0, recoverSeconds=0, rearSeconds=0, rearRecoverSeconds=0;
};
struct RestBreed {
    Clip sitDown, sit, lieDown, prone, chinLower, chinDown, doze, lookLeft, lookRight;
    Clip followSit, followProne, followChin, jump;
    double sitDownSeconds=0, lieSeconds=0, dozeSeconds=0, lookSeconds=0;
    double followSitSeconds=0, followProneSeconds=0, followChinSeconds=0, jumpSeconds=0;
    double chinLowerSeconds=0;
    RestBreedSleep sleep[3];
    int sleepCount=0;
    double boardApproach=.25, boardExitX=0, boardExitY=0, boardTop=50, boardRight=60;
};

struct Pet {
    SpriteSupply supply;
    Layer cat,yarn;
    // Injectable display seam for headless placement tests; production leaves
    // this empty and shows through `cat`. Every animal render path must call
    // `presentCat()` so no skin can bypass pointer clearance/top-fence rules.
    std::function<void(const Sprite&,double,double,int,double)> presentCatLayer;
    // Diagnostics updated by presentCat (used by native contract tests).
    bool lastPresentBlended=false;
    double lastPresentBlend=0;
    int lastPresentKind=-1;
    double lastPresentX=0,lastPresentY=0;
    HMONITOR screen=nullptr;
    RECT area{};
    double dpi=1,x=0,y=0,angle=-pi/4,phase=0,lastMove=0,actionTime=-10;
    double ballX=0,ballY=0,vx=0,vy=0,spin=0,released=-10,wake=-10;
    bool wakeFull=false,restAnchored=false;
    double restX=0,restY=0;
    struct PointerSample{double x,y,t;};
    PointerSample pointerHistory[8]{};
    int pointerSamples=0;
    int size=78;
    int coat=0,opacity=100;
    bool drag=false,shapes=true,flipped=false;
    bool tightFollow=false,tightWake=true;
    bool tightRestPosition=false,tightSit=true,tightProne=true,tightDizzy=false,tightBoardExit=false;

    // v1.8 rest-cycle state (used only for skins with supportsRestCycle).
    int renderedCoat=-1;
        bool screenDirty=true;
    double nextDisplayCheck=0,cursorRadius=12*dpi;
    double travelSpeed=0,pushSpeed=0,pushPhase=0;
    double stoppedAt=-1;
    double followAfter=-10,wakeCursorSpeed=0,wakeSampleTime=-1,wakeProgress=0,wakeFrameTime=0;
    double wakeHoldUntil=0;
    bool rejoining=false,slowWakeFollow=false,fastWakeLaunch=false;
    double restStart=-1,restAngle=-pi/4,approachYaw=-pi/4,approachSeconds=0;
    bool walkHome=false,sleeping=false,seated=false,lyingDown=false;
    double restProgress=0,sleepRoll=0,sleepPoseStart=-1,restStillUntil=-1;
    Clip restClip{},riseLeadIn{};
    double riseProgress=0,riseLeadInSeconds=0,riseLeadInFrom=0,riseLeadInTo=0;
    int sleepLoopsBeforeTurn=0;
    bool sleepingOnBack=false;
    double firstEarFlick=0,earReactionPause=0;
    bool firstEarLeft=false;
    std::mt19937 random{std::random_device{}()};
    double lastTurn=-10;
    int direction=0,turns=0;
    enum class BreedAction { None, RestLeadIn, Follow, SleepTurn, FrontStretch, Recover, RearStretch, RearHold, RearRecover, Jump };
    BreedAction breedAction=BreedAction::None;
    int breedSleepIndex=0;
    double breedLeadFrom=0,breedLeadTo=0;
    Clip breedFollowClip{};
    double breedFollowSeconds=0;
    bool jumpToSlow=false,stepIntoFollow=false,immediateBoardFollow=false;
    POINT wakeCursor{};
    RestBreed breed;

    POINT last{};
    Clip action{};
    double duration=0;
    audio::Player sound;
    ShakeDetector shake;
    bool gestureSeen=false;
    bool voice=true;
    double gestureX=0,gestureY=0,gestureT=-10,gestureReady=-10;
    double capHz=60;
    bool turnSound=false;
    // Pose-level gait smoothing state. Transition frames are rendered from an
    // interpolated skeleton pose (crisp single image), never a pixel cross-fade
    // of two sprites: this removes double-limb ghosting and anchor trails.
    double gaitPoseSmooth[70]{};
    bool gaitMixing=false;
    double gaitMixUntil=-1;
    int lastPresentTargetId=-1;
    int lastGaitKind=-1;
    void resetGaitMix(){ gaitMixing=false; gaitMixUntil=-1; lastPresentTargetId=-1; lastGaitKind=-1; }
    placement::Silhouette gaitEnv;
    int gaitEnvCoat=-1;
    double gaitEnvScale=0;

    void stopSounds(){sound.stopAll();turnSound=false;}
    void silenceHappy(){sound.stopHappy();turnSound=false;}
    void resetGesture(){shake.reset();gestureSeen=false;gestureReady=-10;}
    void play(Clip clip,double seconds,double t){
        if(turnSound && clip.kind!=ClipPurr360){
            sound.stopHappy();turnSound=false;
        }
        if(supportsRestCycle(coat)) playRest(clip,seconds,t);
        else playLegacy(clip,seconds,t);
    }
    void playLegacy(Clip clip,double seconds,double t){
        action=clip;duration=seconds;actionTime=t;lastMove=t;wake=-10;wakeFull=false;restAnchored=false;
    }
    static bool gestureClip(const Clip& clip){
        return animation::isGesture(clip.kind);
    }
    // Gestures keep the original close-hover feel. Rest-cycle transitions and
    // wake/recovery clips live in `action` too, but stay under placement rules.
    bool gestureActive(double t)const{
        return duration>0 && t-actionTime<duration && gestureClip(action);
    }
    const placement::Silhouette& stableGaitEnvelope(double scale){
        if(gaitEnvCoat!=coat || std::fabs(gaitEnvScale-scale)>1e-9){
            gaitEnv=animation::gaitEnvelopeSilhouette(coat,scale);
            gaitEnvCoat=coat; gaitEnvScale=scale;
        }
        return gaitEnv;
    }
    // Smooth transitions inside the stable gait family at the pose level.
    // While a transition is active the returned sprite is a single vector
    // raster of the interpolated skeleton; the target frame id (kind/coat bits)
    // is preserved so placement contracts and diagnostics keep working.
    std::shared_ptr<const Sprite> presentableGaitSprite(const Clip& current,std::shared_ptr<const Sprite> target,bool interactive,double scale,double t,double dt,double& mixOut){
        mixOut=0;
        const auto& contract=animation::clipContract(current.kind);
        if(interactive || contract.family!=animation::GaitFamily::FollowGait){
            gaitMixing=false; gaitMixUntil=-1;
            lastGaitKind=interactive?-1:current.kind;
            lastPresentTargetId=target?target->id:-1;
            return target;
        }
        if(lastGaitKind!=current.kind){
            if(lastGaitKind>=0 && animation::isStableGait(lastGaitKind) && !gaitMixing && contract.blendTau>0){
                double prev[70];
                if(target && lastPresentTargetId>=0 && supply.gaitPose(lastPresentTargetId,prev)){
                    std::memcpy(gaitPoseSmooth,prev,sizeof(prev));
                    gaitMixing=true;
                }
            }
            lastGaitKind=current.kind;
            if(gaitMixing) gaitMixUntil=std::max(gaitMixUntil,t+std::max(0.12,5*contract.blendTau));
        }
        if(!gaitMixing || !target){
            lastPresentTargetId=target?target->id:-1;
            return target;
        }
        double targetPose[70];
        if(!supply.gaitPose(target->id,targetPose)){
            gaitMixing=false; gaitMixUntil=-1;
            lastPresentTargetId=target->id;
            return target;
        }
        const double tau=contract.blendTau>0?contract.blendTau:0.035;
        const double step=dt>0?dt:1.0/60.0;
        double alpha=1-std::exp(-step/tau);
        if(alpha<=0) alpha=0;
        animation::advanceGaitPose(gaitPoseSmooth,targetPose,alpha);
        lastPresentTargetId=target->id;
        if(t>=gaitMixUntil){
            gaitMixing=false; gaitMixUntil=-1;
            return target;
        }
        mixOut=alpha;
        auto smoothed=supply.smoothedGaitSprite(target->id,gaitPoseSmooth,scale);
        if(!smoothed){ gaitMixing=false; gaitMixUntil=-1; mixOut=0; return target; }
        return smoothed;
    }
    void presentCat(POINT pointer,const Sprite& fb,const Clip& current,bool interactive,int alpha,double mix){
        // Placement affects only the displayed anchor, never the logical
        // follow position directly. Stable gait clips use the coat's gait-family
        // hull (and the follow target is placed with the same hull), so every
        // frame in the family is legal and the display anchor never jumps with
        // per-frame silhouette changes. Non-gait clips keep exact silhouettes.
        const auto& contract=animation::clipContract(current.kind);
        double showX=x,showY=y;
        if(!interactive){
            const double radius=placement::kPointerClearanceLogicalPx*dpi+0.5;
            const double minTop=area.top+placement::kTopFenceLogicalPx*dpi;
            if(contract.placement==animation::PlacementClass::StableEnvelope){
                const auto& env=stableGaitEnvelope(fb.scale);
                if(!env.empty()) placement::place(pointer.x,pointer.y,showX,showY,env,radius,minTop);
                else if(!fb.silhouette.empty()) placement::place(pointer.x,pointer.y,showX,showY,fb.silhouette,radius,minTop);
            }else if(contract.placement==animation::PlacementClass::ExactSilhouette && !fb.silhouette.empty()){
                placement::place(pointer.x,pointer.y,showX,showY,fb.silhouette,radius,minTop);
            }
        }
        lastPresentBlended=mix>0;
        lastPresentBlend=mix;
        lastPresentKind=current.kind;
        lastPresentX=showX; lastPresentY=showY;
        if(presentCatLayer) presentCatLayer(fb,showX,showY,alpha,mix);
        else cat.show(fb,showX,showY,alpha);
    }
    void drop(double t){
        if(!drag)return;
        drag=false; released=t; lastMove=t; resetGesture();
        if(supportsRestCycle(coat)){ pushSpeed=pushPhase=0; }
    }
    void recordPointer(double x,double y,double t){
        if(pointerSamples==8){
            for(int i=1;i<8;i++)pointerHistory[i-1]=pointerHistory[i];
            --pointerSamples;
        }
        pointerHistory[pointerSamples++]={x,y,t};
    }
    double pointerSpeed(double x,double y,double t)const{
        if(pointerSamples<2)return 0;
        int newest=pointerSamples-2;
        int oldest=newest;
        while(oldest>0 && t-pointerHistory[oldest-1].t<=.15)--oldest;
        int idx=oldest;
        for(int i=newest;i>=oldest;--i){
            if(t-pointerHistory[i].t>=.05){idx=i;break;}
        }
        const PointerSample& ref=pointerHistory[idx];
        double elapsed=t-ref.t;
        if(elapsed<.005 || elapsed>.15)return 0;
        return std::hypot(x-ref.x,y-ref.y)/elapsed;
    }
    bool wakeActive(double t)const{
        if(wake<0)return false;
        double p=legacyWakeProgress(t);
        return wakeFull?p<1:p<wakeRise;
    }
    double legacyWakeProgress(double t)const{
        if(wake<0)return 0;
        return wakeFull?(t-wake)/wakeDuration:(t-wake)/fastWake*wakeRise;
    }
    void finishWake(double t,double lx,double ly){
        wake=-10;wakeFull=false;lastMove=t;
        restX=lx;restY=ly;restAnchored=true;
    }
    bool isBreedCoat()const{return coat==12||coat==13||coat==14;}
    Clip nk(int kind)const{
        const char* contract=catpack_host::restContract(kind);
        const int dirs=catpack_host::restDirs(kind);
        int count=0;
        if(!contract || !catpack_host::clipShape(coats[coat].key,contract,dirs,count)) return Clip{};
        return Clip{kind,dirs,count};
    }
    double nkDur(int kind)const{
        const char* contract=catpack_host::restContract(kind);
        if(!contract) return 0.0;
        return catpack_host::clipDuration(coats[coat].key,contract,0.0);
    }
    bool tfRest()const{return tightFollow&&tightRestPosition;}
    bool tfSit()const{return tightFollow&&tightSit;}
    bool tfProne()const{return tightFollow&&tightProne;}
    bool tfWake()const{return tightFollow&&tightWake;}
    bool tfDizzy()const{return tightFollow&&tightDizzy;}
    bool tfBoard()const{return tightFollow&&tightBoardExit;}
    const RestBreed* breedRest()const{return isBreedCoat()?&breed:nullptr;}
    RestBreed* breedRest(){return isBreedCoat()?&breed:nullptr;}
    void initBreed(){
        breed=RestBreed{};
        if(!isBreedCoat()) return;
        breed.sitDown=nk(NK_SitDown); breed.sit=nk(NK_Sit);
        breed.lieDown=nk(NK_LieDown); breed.prone=nk(NK_Prone);
        breed.chinLower=nk(NK_LowerChin); breed.chinDown=nk(NK_ChinDown);
        breed.doze=nk(NK_Doze); breed.lookLeft=nk(NK_LookLeft); breed.lookRight=nk(NK_LookRight);
        breed.followSit=nk(NK_FollowFromSit); breed.followProne=nk(NK_FollowFromProne);
        breed.followChin=nk(NK_FollowFromChinDown); breed.jump=nk(NK_JumpAfterWake);
        breed.sitDownSeconds=nkDur(NK_SitDown); breed.lieSeconds=nkDur(NK_LieDown);
        breed.dozeSeconds=nkDur(NK_Doze); breed.lookSeconds=nkDur(NK_LookLeft);
        breed.followSitSeconds=nkDur(NK_FollowFromSit);
        breed.followProneSeconds=nkDur(NK_FollowFromProne);
        breed.followChinSeconds=nkDur(NK_FollowFromChinDown);
        breed.jumpSeconds=nkDur(NK_JumpAfterWake);
        breed.chinLowerSeconds=nkDur(NK_LowerChin);
        const int count=coat==13?2:3;
        breed.sleepCount=count;
        for(int i=0;i<count;i++){
            auto& st=breed.sleep[i];
            st.sleep=nk(NK_Sleep0+i); st.turn=nk(NK_Turn0+i); st.wake=nk(NK_Wake0+i);
            st.recover=nk(NK_Recover0+i); st.rear=nk(NK_StretchRear0+i);
            st.rearRecover=nk(NK_RearRecover0+i);
            st.turnSeconds=nkDur(NK_Turn0+i); st.wakeSeconds=nkDur(NK_Wake0+i);
            st.recoverSeconds=nkDur(NK_Recover0+i); st.rearSeconds=nkDur(NK_StretchRear0+i);
            st.rearRecoverSeconds=nkDur(NK_RearRecover0+i);
        }
        if(coat==13){
            breed.boardApproach=ccgen::devonBoardApproach;
            breed.boardExitX=ccgen::devonBoardExitX;
            breed.boardExitY=ccgen::devonBoardExitY;
            breed.boardTop=204.5; breed.boardRight=130.0;
        }
    }
    void resetNewState(double t){
        action=restClip=riseLeadIn=breedFollowClip=Clip{};
        duration=0; actionTime=-10; sleeping=seated=lyingDown=false;
        rejoining=slowWakeFollow=fastWakeLaunch=stepIntoFollow=false;
        breedAction=BreedAction::None; breedSleepIndex=0; breedLeadFrom=breedLeadTo=0;
        restStart=stoppedAt=-1; restProgress=0; sleepRoll=0; sleepPoseStart=-1;
        travelSpeed=pushSpeed=pushPhase=0; wakeCursorSpeed=0; wakeSampleTime=-1;
        wakeProgress=0; wakeFrameTime=t; wakeHoldUntil=0; lastMove=t;
        vx=vy=0; released=-10; wake=-10; wakeFull=false; restAnchored=false; pointerSamples=0;
        screen=nullptr; screenDirty=true; nextDisplayCheck=0; initBreed();
        resetGaitMix();
    }
    bool holdsPosition(double t)const{return rejoining && t<followAfter;}
    bool tracksDuring(Clip clip)const{
        return clip.kind==NK_Roll || (clip.kind==NK_SpinFall && tfDizzy());
    }
    bool skipsRestRecovery()const{
        if(sleeping)return tfWake();
        if(seated)return tfSit();
        return lyingDown && tfProne();
    }
    void finishRecovery(){
        rejoining=slowWakeFollow=fastWakeLaunch=stepIntoFollow=false;
        breedAction=BreedAction::None;
    }
    void resumeTracking(double t){
        finishRecovery();
        sleeping=seated=lyingDown=false;
        action=restClip=Clip{}; duration=0; actionTime=-10;
        lastMove=t; restStart=stoppedAt=-1;
    }
    void startSleepPose(double t){
        sleepPoseStart=t;
        sleepLoopsBeforeTurn=std::uniform_int_distribution<int>(30,54)(random);
    }
    bool breedTurning(Clip clip)const{
        const auto* b=breedRest();
        return b && b->sleepCount>0 && clip.kind==b->sleep[breedSleepIndex].turn.kind;
    }
    void startBreedAction(BreedAction kind,Clip clip,double t,double seconds){
        breedAction=kind; action=clip; actionTime=t; duration=seconds;
        followAfter=t+seconds;
    }
    void startBreedWake(double t){
        wakeProgress=0; wakeFrameTime=t; wakeHoldUntil=0;
        const auto* b=breedRest();
        const double fastFront=nkDur(NK_Wake0)>0?nkDur(NK_Wake0):1.08;
        (void)fastFront;
        startBreedAction(BreedAction::FrontStretch,b->sleep[breedSleepIndex].wake,t,ccgen::silverSlowFrontSeconds);
    }
    void startBoardExit(double t,bool slow){
        const auto* b=breedRest();
        const bool quick=tfBoard();
        jumpToSlow=slow && !quick;
        immediateBoardFollow=immediateBoardFollow || quick;
        startBreedAction(BreedAction::Jump,b->jump,t,b->jumpSeconds*(quick?.5:1.));
    }
    void interruptBreedRest(double t){
        const auto* b=breedRest();
        const bool skipRecovery=skipsRestRecovery();
        const bool onBoard=b->jump.kind>=0 && !seated &&
            (restClip.kind!=b->lieDown.kind || restProgress>=b->boardApproach);
        if(skipRecovery && !onBoard){
            resumeTracking(t);
            return;
        }
        const bool quickBoard=onBoard && tfBoard();
        immediateBoardFollow=onBoard && (skipRecovery || quickBoard);
        rejoining=true; slowWakeFollow=fastWakeLaunch=false;
        lastMove=t; restStart=-1; stoppedAt=-1; travelSpeed=0;
        wakeCursorSpeed=0; wakeSampleTime=-1;
        if(sleeping){
            if(skipRecovery){
                startBoardExit(t,false);
            }else if(breedTurning(restClip)){
                breedLeadFrom=restProgress;
                startBreedAction(BreedAction::SleepTurn,restClip,t,
                    (1-restProgress)*breed.sleep[breedSleepIndex].turnSeconds);
            }else startBreedWake(t);
        }else{
            bool fromSit=seated;
            bool fromChin=b->chinDown.kind>=0 && restClip.kind==b->chinDown.kind;
            double lead=0;
            if(restClip.kind==b->sitDown.kind){
                breedLeadFrom=restProgress; breedLeadTo=1;
                lead=(1-restProgress)*b->sitDownSeconds;
            }else if(restClip.kind==b->sit.kind){
                breedLeadFrom=restProgress; breedLeadTo=std::round(restProgress);
                lead=.48*std::abs(breedLeadTo-restProgress);
            }else if(restClip.kind==b->lieDown.kind){
                breedLeadFrom=restProgress;
                fromSit=restProgress<b->boardApproach;
                breedLeadTo=fromSit?0:1;
                lead=std::abs(breedLeadTo-restProgress)*(b->jump.kind>=0?b->lieSeconds:.65);
            }else if(b->chinLower.kind>=0 && restClip.kind==b->chinLower.kind){
                breedLeadFrom=restProgress;
                fromChin=restProgress>=.5;
                breedLeadTo=fromChin?1:0;
                lead=std::abs(breedLeadTo-restProgress)*.55;
            }else if(restClip.kind==b->doze.kind){
                fromChin=b->chinDown.kind>=0;
                breedLeadFrom=restProgress; breedLeadTo=0;
                lead=restProgress*.3;
            }else if(b->lookLeft.kind>=0 &&
                (restClip.kind==b->lookLeft.kind || restClip.kind==b->lookRight.kind)){
                breedLeadFrom=restProgress; breedLeadTo=std::round(restProgress);
                lead=std::abs(breedLeadTo-restProgress)*.52;
            }
            breedFollowClip=fromSit?b->followSit:(fromChin?b->followChin:b->followProne);
            breedFollowSeconds=fromSit?b->followSitSeconds:
                (fromChin?b->followChinSeconds:b->followProneSeconds);
            if(quickBoard){
                lead*=.5;
                breedFollowSeconds*=.5;
            }
            if(lead>0) startBreedAction(BreedAction::RestLeadIn,restClip,t,lead);
            else startBreedAction(BreedAction::Follow,breedFollowClip,t,breedFollowSeconds);
        }
        sleeping=seated=lyingDown=false;
    }
    void measureWakeCursor(POINT p,double t){
        if(wakeSampleTime>=0 && t>wakeSampleTime){
            const double dt=t-wakeSampleTime;
            const double speed=std::hypot(double(p.x)-wakeCursor.x,double(p.y)-wakeCursor.y)/(dpi*dt);
            wakeCursorSpeed+=(speed-wakeCursorSpeed)*(1-std::exp(-dt/.12));
        }
        wakeSampleTime=t; wakeCursor=p;
    }
    void resumeBreedPursuit(double t,bool slow,bool connectStep){
        slowWakeFollow=slow;
        fastWakeLaunch=!slow;
        stepIntoFollow=connectStep;
        if(connectStep)phase=.25;
        breedAction=BreedAction::None;
        action=Clip{}; duration=0; followAfter=t;
    }
    void landOffBoard(){
        const double scale=dpi*size/100.;
        x+=breed.boardExitX*scale;
        y+=breed.boardExitY*scale;
    }
    void sampleBreedWake(POINT p,double t){
        if(!rejoining) return;
        measureWakeCursor(p,t);
        const bool fast=std::hypot(double(p.x)-x,double(p.y)-y)>=fastWakeCursorDistance*dpi ||
            wakeCursorSpeed>1.25*slowWakeSpeed;
        const auto* b=breedRest();
        if(!b) return;
        const auto& pose=b->sleep[breedSleepIndex];
        const double fastFront=nkDur(NK_Wake0)>0?nkDur(NK_Wake0):1.08;
        switch(breedAction){
        case BreedAction::RestLeadIn:
            if(t>=followAfter) startBreedAction(BreedAction::Follow,breedFollowClip,t,breedFollowSeconds);
            break;
        case BreedAction::SleepTurn:
            if(t>=followAfter){
                breedSleepIndex=(breedSleepIndex+1)%b->sleepCount;
                startBreedWake(t);
            }
            break;
        case BreedAction::FrontStretch: {
            const double seconds=fast?fastFront:ccgen::silverSlowFrontSeconds;
            if(wakeProgress<1){
                const double reachedAt=wakeFrameTime+(1-wakeProgress)*seconds;
                if(t<reachedAt){
                    wakeProgress+=(t-wakeFrameTime)/seconds;
                    followAfter=reachedAt+ccgen::silverHoldSeconds;
                }else{
                    wakeProgress=1;
                    wakeHoldUntil=reachedAt+ccgen::silverHoldSeconds;
                    followAfter=wakeHoldUntil;
                }
                wakeFrameTime=t;
            }
            if(wakeProgress>=1 && t>=wakeHoldUntil){
                if(fast) startBreedAction(BreedAction::Recover,pose.recover,t,pose.recoverSeconds);
                else startBreedAction(BreedAction::RearStretch,pose.rear,t,pose.rearSeconds);
            }
            break;
        }
        case BreedAction::Follow:
        case BreedAction::Recover:
        case BreedAction::RearRecover:
            if(t>=followAfter){
                const bool fromFollow=breedAction==BreedAction::Follow;
                const bool slow=breedAction==BreedAction::RearRecover && !fast;
                if(!fromFollow && b->jump.kind>=0){
                    startBoardExit(t,slow);
                    break;
                }
                if(fromFollow && b->jump.kind>=0 && action.kind==b->followProne.kind){
                    landOffBoard();
                    if(immediateBoardFollow){
                        resumeTracking(t);
                        break;
                    }
                }
                resumeBreedPursuit(t,slow,fromFollow && !fast);
            }
            break;
        case BreedAction::RearStretch:
            if(t>=followAfter) startBreedAction(BreedAction::RearHold,pose.rear,t,ccgen::silverHoldSeconds);
            break;
        case BreedAction::RearHold:
            if(t>=followAfter) startBreedAction(BreedAction::RearRecover,pose.rearRecover,t,pose.rearRecoverSeconds);
            break;
        case BreedAction::Jump:
            if(fast) jumpToSlow=false;
            if(t>=followAfter){
                landOffBoard();
                if(immediateBoardFollow) resumeTracking(t);
                else resumeBreedPursuit(t,jumpToSlow,jumpToSlow);
            }
            break;
        case BreedAction::None:
            if(slowWakeFollow && fast){
                slowWakeFollow=false; fastWakeLaunch=true;
                followAfter=t-fastWakeLaunchSeconds;
            }
            break;
        }
    }
    void playRest(Clip clip,double seconds,double t){
        if(clip.kind==ClipRoll) clip=nk(NK_Roll);
        else if(clip.kind==ClipSpinFall) clip=nk(NK_SpinFall);
        if(holdsPosition(t)) return;
        if(breedRest() && restClip.kind>=0 && (seated || lyingDown || sleeping)){
            interruptBreedRest(t);
            return;
        }
        if(skipsRestRecovery()){
            resumeTracking(t);
            return;
        }
        if(sleeping){
            if(sleepRoll>0 && sleepRoll<1){
                clip=nk(NK_SleepTurn);
                seconds=.9*std::min(sleepRoll,1-sleepRoll);
            }else{
                clip=sleepRoll==1?nk(NK_WakeFromBack):nk(NK_Wake);
                seconds=wakeSeconds;
            }
            sleeping=false;
            wakeCursorSpeed=0; wakeSampleTime=-1;
            wakeProgress=0; wakeFrameTime=t; wakeHoldUntil=0;
        }else if(seated || lyingDown){
            riseLeadIn=restClip;
            riseLeadInFrom=restProgress;
            riseLeadInTo=0;
            riseLeadInSeconds=0;
            riseProgress=1;
            if(seated){
                if(restClip.kind==NK_SitDown) riseProgress=restProgress;
                else{
                    riseLeadInTo=std::round(restProgress);
                    riseLeadInSeconds=.48*std::abs(riseLeadInTo-restProgress);
                }
                clip=nk(NK_SitDown);
            }else if(restClip.kind==NK_LieDown){
                riseProgress=restProgress;
            }else if(restClip.kind==NK_Doze){
                riseLeadInSeconds=.25*restProgress;
            }else{
                riseLeadInTo=std::round(restProgress*2)*.5;
                riseLeadInSeconds=earReactionSeconds*std::abs(riseLeadInTo-restProgress);
            }
            if(!seated) clip=nk(NK_LieDown);
            seconds=riseLeadInSeconds+(seated?standUpSeconds:.5)*std::max(riseProgress,.05);
            seated=lyingDown=false;
        }
        action=clip; duration=seconds; actionTime=t; lastMove=t; restStart=-1;
        breedAction=BreedAction::None;
        stoppedAt=-1;
        if(tracksDuring(clip)){
            finishRecovery();
            return;
        }
        const bool resumeAfterAction=clip.kind==NK_SpinFall || clip.kind==NK_LieDown || clip.kind==NK_SitDown;
        if(resumeAfterAction || clip.kind==NK_Wake || clip.kind==NK_WakeFromBack ||
           clip.kind==NK_SleepTurn){
            followAfter=t+seconds;
            rejoining=true;
            slowWakeFollow=false;
            fastWakeLaunch=resumeAfterAction;
            travelSpeed=0;
            if(clip.dirs>1){
                double directionStep=tau/clip.dirs;
                angle=std::round(angle/directionStep)*directionStep;
            }
        }
    }
    void riseFrame(double t,Clip& clip,double& progress)const{
        const double elapsed=t-actionTime;
        if(elapsed<riseLeadInSeconds){
            clip=riseLeadIn;
            progress=riseLeadInFrom+(riseLeadInTo-riseLeadInFrom)*elapsed/riseLeadInSeconds;
        }else{
            progress=riseProgress*(1-(elapsed-riseLeadInSeconds)/(duration-riseLeadInSeconds));
        }
    }
    void advanceFrontStretch(double t,double clipSeconds){
        if(wakeProgress<frontStretchPeak){
            const double reachAt=wakeFrameTime+(frontStretchPeak-wakeProgress)*clipSeconds;
            if(t<reachAt){
                wakeProgress+=std::max(0.,t-wakeFrameTime)/clipSeconds;
                followAfter=reachAt+stretchHoldSeconds+(1-frontStretchRelease)*clipSeconds;
                wakeFrameTime=t;
                return;
            }
            wakeProgress=frontStretchPeak;
            wakeHoldUntil=reachAt+stretchHoldSeconds;
        }
        if(t>=wakeHoldUntil){
            const double resumeAt=std::max(wakeFrameTime,wakeHoldUntil);
            wakeProgress=std::min(1.,std::max(wakeProgress,frontStretchRelease)+(t-resumeAt)/clipSeconds);
        }
        followAfter=std::max(t,wakeHoldUntil)+(1-std::max(wakeProgress,frontStretchRelease))*clipSeconds;
        wakeFrameTime=t;
    }
    static double rearStretchProgress(double elapsed){
        if(elapsed<rearStretchHoldAt) return rearStretchPeak*elapsed/rearStretchHoldAt;
        const double afterHold=elapsed-rearStretchHoldAt-stretchHoldSeconds;
        if(afterHold<0) return rearStretchPeak;
        return std::min(1.,rearStretchRelease+afterHold/rearStretchRecoveryClipSeconds);
    }
    void sampleWakeCursor(POINT p,double t){
        if(breedRest() && (breedAction!=BreedAction::None || slowWakeFollow)){
            sampleBreedWake(p,t);
            return;
        }
        const bool stretchingFront=action.kind==NK_Wake || action.kind==NK_WakeFromBack;
        const bool finishingRoll=action.kind==NK_SleepTurn;
        if(!rejoining || (!stretchingFront && !finishingRoll && !slowWakeFollow)) return;
        measureWakeCursor(p,t);
        const bool tooFar=std::hypot(double(p.x)-x,double(p.y)-y)>=fastWakeCursorDistance*dpi;
        if(finishingRoll){
            if(t>=followAfter){
                action=sleepRoll>.5?nk(NK_WakeFromBack):nk(NK_Wake);
                actionTime=wakeFrameTime=t;
                duration=tooFar || wakeCursorSpeed>=fastWakeCursorSpeed?wakeSeconds:slowWakeSeconds;
                advanceFrontStretch(t,duration);
            }
            return;
        }
        const bool fastChase=tooFar || (stretchingFront?wakeCursorSpeed>=fastWakeCursorSpeed:
                                      wakeCursorSpeed>1.25*slowWakeSpeed);
        if(stretchingFront){
            duration=fastChase?wakeSeconds:slowWakeSeconds;
            advanceFrontStretch(t,duration);
            if(wakeProgress<1) return;
            if(!fastChase){
                action=nk(NK_WakeRearStretch); actionTime=t; duration=rearStretchSeconds;
                followAfter=t+duration;
                slowWakeFollow=true;
            }else{
                action=Clip{}; duration=0;
                fastWakeLaunch=true;
            }
        }else if(t>=followAfter && fastChase){
            slowWakeFollow=false;
            fastWakeLaunch=true;
            followAfter=t-fastWakeLaunchSeconds;
        }
    }
    Clip gait(double speed,bool pushing)const{
        if(speed>runSpeed) return pushing?nk(NK_PushRun):black_run;
        if(speed>walkSpeed) return pushing?nk(NK_PushWalk):black_walk;
        if(speed>slowWalkSpeed) return pushing?nk(NK_PushSlowWalk):nk(NK_SlowWalk);
        if(speed>stopSpeed) return pushing?nk(NK_PushLastStep):nk(NK_LastStep);
        return pushing?nk(NK_PushIdle):nk(NK_Idle);
    }
    void bound(double& px,double& py,double s)const{
        px=std::clamp(px,area.left+std::min(32*s,(area.right-area.left)/2.),
                      area.right-std::min(32*s,(area.right-area.left)/2.));
        py=std::clamp(py,area.top+std::min(80*s,(area.bottom-area.top)/2.),
                      area.bottom-std::min(12*s,(area.bottom-area.top)/2.));
    }
    void restHome(POINT p,double s,double& homeX,double& homeY)const{
        const auto* b=breedRest();
        const bool onBoard=b && b->jump.kind>=0;
        const double clearance=cursorRadius+4;
        const double above=p.y-22*s-clearance;
        const double right=p.x+55*s+clearance;
        const double left=p.x-90*s-clearance;
        const double top=area.top+std::min(80*s,(area.bottom-area.top)/2.);
        const double minX=area.left+std::min(32*s,(area.right-area.left)/2.);
        const double maxX=area.right-std::min(32*s,(area.right-area.left)/2.);
        if(tfRest() && !onBoard){
            homeX=restStart>=0?restX:x; homeY=restStart>=0?restY:y;
            bound(homeX,homeY,s);
            if(homeY<=above || homeX>=right || homeX<=left) return;
            double bestDistance=HUGE_VAL;
            double clearX=homeX,clearY=homeY;
            auto consider=[&](double nextX,double nextY){
                const double distance=std::hypot(nextX-homeX,nextY-homeY);
                if(distance<bestDistance){bestDistance=distance;clearX=nextX;clearY=nextY;}
            };
            if(above>=top) consider(homeX,above);
            if(right<=maxX) consider(right,homeY);
            if(left>=minX) consider(left,homeY);
            if(std::isfinite(bestDistance)){homeX=clearX;homeY=clearY;return;}
        }
        homeX=p.x-36*s*std::sin(restYaw());
        homeY=p.y-36*s*.42*std::cos(restYaw());
        if(onBoard){
            bound(homeX,homeY,s);
            homeX=std::min(homeX,area.right-std::min(b->boardRight*s,(area.right-area.left)/2.));
            homeY=std::max(homeY,area.top+std::min(b->boardTop*s,(area.bottom-area.top)/2.));
            return;
        }
        homeX+=std::max(3.,4*s);
        homeY-=(coat==0?std::max(7.,10*s):std::max(15.,18*s));
        const double preferredX=homeX,preferredY=homeY;
        bound(homeX,homeY,s);
        if(homeX>=preferredX && homeY<=preferredY) return;
        if(above>=top){
            homeY=std::min(homeY,above);
        }else{
            homeX=right<=maxX?std::max(homeX,right):std::max(minX,left);
        }
    }
    static double restYaw(){return -cc::PI/4.0;}
    void updateScreenNew(POINT p,double t){
        if(screen && (sleeping||seated||lyingDown) && (p.x!=last.x || p.y!=last.y)){
            play(nk(NK_Wake),wakeSeconds,t);
        }
        if(rejoining && tracksDuring(action)) finishRecovery();
        sampleWakeCursor(p,t);
        POINT q=p;
        if(screen && holdsPosition(t)) q={LONG(std::round(x)),LONG(std::round(y))};
        auto monitor=MonitorFromPoint(q,MONITOR_DEFAULTTONEAREST);
        if(monitor==screen && !screenDirty && t<nextDisplayCheck) return;
        MONITORINFO info{}; info.cbSize=sizeof(info);
        if(!GetMonitorInfo(monitor,&info)) return;
        UINT a=96,b=96; GetDpiForMonitor(monitor,MDT_EFFECTIVE_DPI,&a,&b);
        const bool initial=screen==nullptr;
        const bool moved=monitor!=screen || !EqualRect(&area,&info.rcMonitor) || dpi!=a/96.;
        screen=monitor; area=info.rcMonitor; dpi=a/96.;
        cursorRadius=12*dpi;
        screenDirty=false; nextDisplayCheck=t+2;
        if(initial || (moved && !rejoining)){
            double s=dpi*size/100.;
            x=p.x+36*s; y=p.y-10*s; last=p; lastMove=t;
            bound(x,y,s);
            sleeping=seated=lyingDown=false; released=-10; stoppedAt=-1;
            vx=vy=travelSpeed=pushSpeed=0;
            if(rejoining){rejoining=slowWakeFollow=fastWakeLaunch=stepIntoFollow=false; duration=0;}
            breedAction=BreedAction::None; restClip=Clip{};
            if(initial || !tracksDuring(action) || t-actionTime>=duration){
                action=Clip{}; duration=0;
            }
        }
        if(moved) restStart=-1;
    }
    double lieDownEndTime()const{
        return approachSeconds+sitDownSeconds+sitSeconds+standUpSeconds+circleSeconds+lieDownSeconds;
    }
    static double seatedSwayProgress(double seatedTime){
        const double start=seatedTime<secondSitSway?firstSitSway:secondSitSway;
        return std::clamp((seatedTime-start)/sitSwaySeconds,0.,1.);
    }
    void waitUntilRestEvent(double elapsed){
        restStillUntil=restStart+elapsed;
    }
    void scheduleSeatedRest(double elapsed,double seatedAt){
        const double seatedTime=elapsed-seatedAt;
        if(seatedTime<firstSitSway) waitUntilRestEvent(seatedAt+firstSitSway);
        else if(seatedTime>=firstSitSway+sitSwaySeconds && seatedTime<secondSitSway)
            waitUntilRestEvent(seatedAt+secondSitSway);
        else if(seatedTime>=secondSitSway+sitSwaySeconds) waitUntilRestEvent(seatedAt+sitSeconds);
    }
    void restBreed(const RestBreed& b,double t,double elapsed,Clip& clip,double& progress,int& hz){
        const double seatedAt=approachSeconds+b.sitDownSeconds;
        const double lieAt=seatedAt+sitSeconds;
        const double proneAt=lieAt+b.lieSeconds;
        const double chinAt=proneAt+lyingSeconds/2;
        const double dozeAt=proneAt+lyingSeconds;
        if(elapsed<seatedAt){
            clip=b.sitDown; progress=(elapsed-approachSeconds)/b.sitDownSeconds;
        }else if(elapsed<lieAt){
            clip=b.sit; progress=seatedSwayProgress(elapsed-seatedAt);
            scheduleSeatedRest(elapsed,seatedAt);
            if(progress==0 || progress==1) hz=10;
        }else if(elapsed<proneAt){
            clip=b.lieDown; progress=(elapsed-lieAt)/b.lieSeconds;
        }else if(elapsed<dozeAt){
            clip=b.prone; progress=0; hz=10;
            waitUntilRestEvent(dozeAt);
            if(b.chinLower.kind>=0){
                if(elapsed<chinAt) waitUntilRestEvent(chinAt);
                else if(elapsed<chinAt+b.chinLowerSeconds){
                    clip=b.chinLower; progress=(elapsed-chinAt)/b.chinLowerSeconds; hz=30;
                    restStillUntil=-1;
                }else clip=b.chinDown;
            }else if(b.lookLeft.kind>=0){
                const double period=b.lookSeconds+earReactionPause;
                const double sinceFirst=elapsed-proneAt-firstEarFlick;
                const int index=sinceFirst<0?0:int(sinceFirst/period);
                const double start=proneAt+firstEarFlick+index*period;
                const double local=elapsed-start;
                if(local>=0 && local<b.lookSeconds && start+b.lookSeconds<=dozeAt){
                    clip=(firstEarLeft==(index%2==0))?b.lookLeft:b.lookRight;
                    progress=local/b.lookSeconds; hz=30;
                    restStillUntil=-1;
                }else{
                    const double next=local<0?start:start+period;
                    if(next+b.lookSeconds<=dozeAt) waitUntilRestEvent(next);
                }
            }
        }else if(elapsed<dozeAt+b.dozeSeconds){
            clip=b.doze; progress=(elapsed-dozeAt)/b.dozeSeconds;
        }else{
            if(sleepPoseStart<0) startSleepPose(t);
            double poseTime=t-sleepPoseStart;
            const double changeTime=sleepLoopsBeforeTurn*sleepLoopSeconds;
            if(poseTime>=changeTime+b.sleep[breedSleepIndex].turnSeconds){
                breedSleepIndex=(breedSleepIndex+1)%b.sleepCount;
                startSleepPose(t); poseTime=0;
            }
            const auto& pose=b.sleep[breedSleepIndex];
            if(poseTime>=changeTime){
                clip=pose.turn; progress=(poseTime-changeTime)/pose.turnSeconds;
            }else{
                clip=pose.sleep; progress=std::fmod(poseTime/sleepLoopSeconds,1.); hz=10;
            }
            sleeping=true;
        }
    }
    void rest(double t,double s,double homeX,double homeY,Clip& clip,double& progress,int& hz){
        hz=30;
        if(restStart<0){
            restStart=t; restX=x; restY=y; restAngle=angle;
            sleepPoseStart=-1; sleepRoll=0; sleepingOnBack=false; breedSleepIndex=0;
            firstEarFlick=std::uniform_real_distribution<double>(2.5,3.5)(random);
            earReactionPause=std::uniform_real_distribution<double>(2.6,3.3)(random);
            firstEarLeft=std::bernoulli_distribution(.5)(random);
            double distance=std::hypot(homeX-x,homeY-y);
            walkHome=distance>2*s;
            approachYaw=walkHome?std::atan2(homeX-x,(homeY-y)/.55):restYaw();
            approachSeconds=.4+std::min(.45,distance/(90*s));
        }
        double elapsed=t-restStart;
        if(elapsed<approachSeconds){
            double u=elapsed/approachSeconds;
            double walk=ease((u-.15)/.7);
            progress=.5;
            x=restX+(homeX-restX)*walk; y=restY+(homeY-restY)*walk;
            angle=turnAngle(restAngle,approachYaw,ease(u/.25));
            angle=turnAngle(angle,restYaw(),ease((u-.72)/.28));
            if(walkHome && walk>0 && walk<1){
                clip=(u<.28||u>.72)?nk(NK_LastStep):nk(NK_SlowWalk);
                progress=std::fmod(walk*1.5,1.);
            }
            return;
        }
        x=homeX; y=homeY; angle=restYaw();
        if(const auto* b=breedRest()){
            restBreed(*b,t,elapsed,clip,progress,hz);
            return;
        }
        const double sitDownEnd=approachSeconds+sitDownSeconds;
        const double sitEnd=sitDownEnd+sitSeconds;
        const double standUpEnd=sitEnd+standUpSeconds;
        const double circleEnd=standUpEnd+circleSeconds;
        const double lieDownEndV=lieDownEndTime();
        if(elapsed<sitDownEnd){
            clip=nk(NK_SitDown); progress=(elapsed-approachSeconds)/sitDownSeconds;
        }else if(elapsed<sitEnd){
            clip=nk(NK_Sit); progress=seatedSwayProgress(elapsed-sitDownEnd);
            scheduleSeatedRest(elapsed,sitDownEnd);
        }else if(elapsed<standUpEnd){
            clip=nk(NK_SitDown); progress=1-(elapsed-sitEnd)/standUpSeconds;
        }else if(elapsed<circleEnd){
            progress=(elapsed-standUpEnd)/circleSeconds;
            double yaw=restYaw()+tau*ease(progress);
            if(!tfRest()){
                x+=13*s*(std::cos(restYaw())-std::cos(yaw));
                y+=13*s*.55*(std::sin(yaw)-std::sin(restYaw()));
            }
            angle=std::remainder(yaw,tau);
            bound(x,y,s);
            clip=nk(NK_Circle);
        }else if(elapsed<lieDownEndV){
            clip=nk(NK_LieDown); progress=(elapsed-circleEnd)/lieDownSeconds; hz=24;
        }else if(elapsed<lieDownEndV+lyingSeconds){
            clip=nk(NK_LieDown); progress=1; hz=10;
            const double lyingTime=elapsed-lieDownEndV;
            const double sinceFirst=lyingTime-firstEarFlick;
            waitUntilRestEvent(lieDownEndV+lyingSeconds);
            if(sinceFirst>=0){
                const double period=earReactionSeconds+earReactionPause;
                const int flick=int(sinceFirst/period);
                const double start=firstEarFlick+flick*period;
                const double age=lyingTime-start;
                if(age<earReactionSeconds && start+earReactionSeconds<=lyingSeconds){
                    clip=(firstEarLeft==(flick%2==0))?nk(NK_EarFlickLeft):nk(NK_EarFlickRight);
                    progress=age/earReactionSeconds; hz=30;
                    restStillUntil=-1;
                }else if(start+period+earReactionSeconds<=lyingSeconds){
                    waitUntilRestEvent(lieDownEndV+start+period);
                }
            }else if(firstEarFlick+earReactionSeconds<=lyingSeconds){
                waitUntilRestEvent(lieDownEndV+firstEarFlick);
            }
        }else if(elapsed<lieDownEndV+lyingSeconds+dozeSeconds){
            clip=nk(NK_Doze); progress=(elapsed-lieDownEndV-lyingSeconds)/dozeSeconds; hz=24;
        }else{
            if(sleepPoseStart<0) startSleepPose(t);
            double poseTime=t-sleepPoseStart;
            const double changeTime=sleepLoopsBeforeTurn*sleepLoopSeconds;
            if(poseTime>=changeTime+sleepTurnSeconds){
                sleepingOnBack=!sleepingOnBack;
                startSleepPose(t); poseTime=0;
            }
            if(poseTime>=changeTime){
                double u=(poseTime-changeTime)/sleepTurnSeconds;
                progress=sleepRoll=sleepingOnBack?1-u:u;
                clip=nk(NK_SleepTurn); hz=24;
            }else{
                sleepRoll=sleepingOnBack?1:0;
                clip=sleepingOnBack?nk(NK_SleepOnBack):nk(NK_Sleep);
                progress=std::fmod(poseTime/sleepLoopSeconds,1.); hz=10;
            }
        }
    }
    static double ease(double t){t=std::clamp(t,0.,1.);return t*t*(3-2*t);}
    static double turnAngle(double from,double to,double progress){
        return std::remainder(from+std::remainder(to-from,tau)*progress,tau);
    }
    double renderRest(POINT p,double t,double dt){
        if(renderedCoat!=coat){
            renderedCoat=coat; resetNewState(t);
        }
        updateScreenNew(p,t);
        restStillUntil=-1;
        double s=dpi*size/100.;
        double dx=p.x-last.x,dy=p.y-last.y;
        if(dx||dy){
            lastMove=t;
            if(!drag && !holdsPosition(t) && std::abs(dx)>360*dpi*dt){
                int sign=dx>0?1:-1;
                if(sign!=direction){
                    turns=t-lastTurn<.19?turns+1:1;
                    direction=sign; lastTurn=t;
                    if(turns>=6 && t-actionTime>2){
                        play(nk(NK_SpinFall),2.2,t); turns=0;
                    }
                }
            }
            if(!drag){
                const double lx=p.x/dpi,ly=p.y/dpi,ms=t*1000;
                const double gap=gestureSeen?std::hypot(lx-gestureX,ly-gestureY):0;
                const double age=ms-gestureT;
                if(gestureSeen && gap>150 && age>70) shake.reset();
                gestureX=lx; gestureY=ly; gestureT=ms; gestureSeen=true;
                if(shake.add(lx,ly,ms)){
                    auto r=shake.read(ms);
                    if(r.kind!=ShakeDetector::Kind::None && t>=gestureReady &&
                       !(r.kind==ShakeDetector::Kind::Hard && action.kind==NK_SpinFall && t-actionTime<duration) &&
                       !(r.kind==ShakeDetector::Kind::Soft && action.kind==ClipPurr360 && t-actionTime<duration)){
                        gestureReady=t+1.2;
                        if(r.kind==ShakeDetector::Kind::Hard){
                            play(nk(NK_SpinFall),2.2,t);
                        }else{
                            play(black_purr360,2.6,t);
                            if(voice&&sound.turn(audio::packForCoat(coats[coat].key),2.6)){
                                turnSound=true;
                            }
                        }
                        shake.reset(); gestureSeen=false;
                    }
                }
            }else{
                shake.reset(); gestureSeen=false;
            }
        }
        if(turnSound && !(t-actionTime<duration && action.kind==ClipPurr360)) silenceHappy();
        last=p;
        double quiet=t-lastMove;
        Clip clip=nk(NK_Idle);
        double progress=.5;
        int hz=std::min(120,int(std::max(1.0,capHz)));
        const auto* breedPtr=breedRest();
        double preX=x,preY=y;
        double targetX=x,targetY=y;
        bool followBranch=false;
        const bool interactive=drag || gestureActive(t);
        if(breedPtr) sleeping=false;
        if(holdsPosition(t)){
            clip=action; progress=duration>0?(t-actionTime)/duration:0;
            if(breedAction==BreedAction::FrontStretch) progress=wakeProgress;
            if(breedAction==BreedAction::RearHold) progress=1;
            if(breedAction==BreedAction::RestLeadIn) progress=breedLeadFrom+(breedLeadTo-breedLeadFrom)*progress;
            if(breedAction==BreedAction::SleepTurn) progress=breedLeadFrom+(1-breedLeadFrom)*progress;
            if(!breedPtr && (clip.kind==NK_SitDown || clip.kind==NK_LieDown)) riseFrame(t,clip,progress);
            if(clip.kind==NK_Wake || clip.kind==NK_WakeFromBack) progress=wakeProgress;
            if(clip.kind==NK_WakeRearStretch) progress=rearStretchProgress(t-actionTime);
            if(clip.kind==NK_SleepTurn){
                progress=sleepRoll+((sleepRoll>.5?1.:0.)-sleepRoll)*progress;
                hz=24;
            }
        }else if(!drag && !rejoining && t-actionTime>=duration && quiet>=restDelaySeconds &&
                 (restStart>=0 || travelSpeed<stopSpeed)){
            double homeX=0,homeY=0;
            restHome(p,s,homeX,homeY);
            rest(t,s,homeX,homeY,clip,progress,hz);
        }else{
            restStart=-1;
            followBranch=true;
            double ax=p.x-x,ay=p.y-y;
            if((dx||dy||drag||rejoining) && std::hypot(ax,ay)>6*s &&
               (!stepIntoFollow || t-followAfter>=1./60)){
                double yaw=std::atan2(ax,ay/.55);
                angle+=std::clamp(std::remainder(yaw-angle,tau),-14*dt,14*dt);
                angle=std::remainder(angle,tau);
            }
            double gap=(drag?48:36)*s;
            double tx=p.x-gap*std::sin(angle), ty=p.y-gap*.42*std::cos(angle);
            double ex=std::sin(angle),ey=.42*std::cos(angle),el=std::hypot(ex,ey);
            double nx=ex/el,ny=ey/el;
            double ballDist=drag?(20.4*s+placement::kPointerClearanceLogicalPx*dpi+1.5):0;
            double bcx=p.x-ballDist*nx,bcy=p.y-ballDist*ny;
            if(drag){
                tx=bcx-48*s*ex; ty=bcy-48*s*ey;
            }
            bound(tx,ty,s);
            if(!interactive){
                const double radius=placement::kPointerClearanceLogicalPx*dpi+0.5;
                const double minTop=area.top+placement::kTopFenceLogicalPx*dpi;
                const auto& env=stableGaitEnvelope(s/2);
                if(!env.empty()) placement::place(p.x,p.y,tx,ty,env,radius,minTop);
            }
            targetX=tx; targetY=ty;
            const double response=drag?28:(tightFollow?32:15);
            double follow=1-std::exp(-dt*response);
            if(fastWakeLaunch){
                const double launch=ease((t-followAfter)/fastWakeLaunchSeconds);
                follow*=launch;
                if(launch>=1){
                    rejoining=fastWakeLaunch=false; lastMove=t;
                }
            }else if(rejoining){
                double distance=std::hypot(tx-x,ty-y);
                double ramp=ease((t-followAfter)/.22);
                double limit=slowWakeFollow?slowWakeSpeed*dpi:1100*s;
                if(distance>0) follow=std::min(follow,limit*dt/distance)*ramp;
                const bool caught=slowWakeFollow?distance<=6*s && wakeCursorSpeed<=stopSpeed:distance<=60*s;
                if(ramp>=1 && caught){
                    rejoining=slowWakeFollow=false; lastMove=t;
                }
            }
            double stepX=(tx-x)*follow,stepY=(ty-y)*follow;
            x+=stepX; y+=stepY;
            if(drag){
                if(dt>0) pushSpeed+=(std::hypot(dx,dy)/(s*dt)-pushSpeed)*(1-std::exp(-dt*23));
                clip=gait(pushSpeed,true);
                if(pushSpeed>stopSpeed){
                    pushPhase=std::fmod(pushPhase+dt*std::clamp(pushSpeed/95,.6,2.27),1.);
                    progress=pushPhase;
                }
            }else if(duration>0 && t-actionTime<duration){
                clip=action; progress=(t-actionTime)/duration;
            }else if(stepIntoFollow){
                clip=nk(NK_SlowWalk);
                progress=phase=std::fmod(.25+(t-followAfter),1.);
            }else if(travelSpeed>stopSpeed){
                double gaitSpeed=slowWakeFollow?std::min(travelSpeed,walkSpeed):travelSpeed;
                clip=gait(gaitSpeed,false);
                phase=std::fmod(phase+dt*std::clamp(gaitSpeed/95,.6,2.27),1.);
                progress=phase;
            }else if(!rejoining && !(dx||dy)){
                if(stoppedAt<0) stoppedAt=t;
                const double elapsed=t-stoppedAt;
                const double cycle=std::fmod(elapsed/stopSwaySeconds+.25,1.);
                const double sway=.5-std::abs(2*cycle-1);
                const double weight=ease(elapsed/.24)*ease((restDelaySeconds-quiet)/.55);
                progress=.5+sway*weight;
                hz=30;
            }
        }
        if(clip.kind!=NK_Idle || dx || dy) stoppedAt=-1;
        if(breedPtr){
            seated=restStart>=0 && (clip.kind==breedPtr->sit.kind || clip.kind==breedPtr->sitDown.kind);
            lyingDown=restStart>=0 && (clip.kind==breedPtr->lieDown.kind || clip.kind==breedPtr->prone.kind ||
                clip.kind==breedPtr->doze.kind ||
                (breedPtr->chinLower.kind>=0 && (clip.kind==breedPtr->chinLower.kind || clip.kind==breedPtr->chinDown.kind)) ||
                (breedPtr->lookLeft.kind>=0 && (clip.kind==breedPtr->lookLeft.kind || clip.kind==breedPtr->lookRight.kind)));
        }else{
            sleeping=!rejoining && (clip.kind==NK_Sleep || clip.kind==NK_SleepOnBack || clip.kind==NK_SleepTurn);
            seated=restStart>=0 && (clip.kind==NK_Sit || clip.kind==NK_SitDown);
            lyingDown=restStart>=0 && (clip.kind==NK_LieDown || clip.kind==NK_Doze ||
                clip.kind==NK_EarFlickLeft || clip.kind==NK_EarFlickRight);
        }
        if(seated || lyingDown || sleeping){restClip=clip; restProgress=progress;}
        int id=spriteId(coat,clip,clip.at(angle,progress));
        auto target=supply.sprite(id,s/2);
        double mix=0;
        auto fb=presentableGaitSprite(clip,target,interactive,s/2,t,dt,mix);
        int catAlpha=(std::clamp(opacity,10,100)*255+50)/100;
        presentCat(p,*fb,clip,interactive,catAlpha,mix);
        if(followBranch && dt>0){
            // Measure logical locomotion, not the silhouette-dependent display
            // anchor from presentCat(); placement corrections are not travel.
            const double raw=std::hypot(x-preX,y-preY)/(s*dt);
            if(!drag && !rejoining && !stepIntoFollow && !(duration>0 && t-actionTime<duration) &&
               raw<stopSpeed){
                // Small residual motion below the gait threshold is visual stop:
                // snap to the already envelope-placed target and drain the speed
                // filter quickly so the body does not keep stepping in place.
                x=targetX; y=targetY;
                travelSpeed*=std::exp(-dt/0.02);
                if(travelSpeed<stopSpeed) travelSpeed=0;
            }else{
                travelSpeed+=(raw-travelSpeed)*(1-std::exp(-dt*18));
            }
            if(stepIntoFollow && (t-followAfter>=followStepSeconds || travelSpeed>walkSpeed)) stepIntoFollow=false;
        }
        if(drag || t-released<.9){
            if(drag){
                vx=std::clamp(.65*vx+.35*dx/dt,-1100*s,1100*s);
                vy=std::clamp(.65*vy+.35*dy/dt,-1100*s,1100*s);
                double ex=std::sin(angle),ey=.42*std::cos(angle),el=std::hypot(ex,ey);
                double nx=ex/el,ny=ey/el;
                double ballDist=20.4*s+placement::kPointerClearanceLogicalPx*dpi+1.5;
                ballX=p.x-ballDist*nx; ballY=p.y-ballDist*ny+15.75*s;
                if(std::sin(angle)>.08) flipped=true;
                else if(std::sin(angle)<-.08) flipped=false;
            }else{
                vx*=std::exp(-5*dt); vy*=std::exp(-5*dt);
                ballX+=vx*dt; ballY+=vy*dt;
            }
            spin=std::fmod(spin+std::hypot(vx,vy)*dt/(tau*17*s),1.);
            int alpha=drag?255:int(255*std::min(1.,(.9-t+released)*2));
            alpha=(alpha*catAlpha+127)/255;
            const Clip& ballClip=flipped?ballFlip:ball;
            auto bs=supply.sprite(spriteId(0,ballClip,ballClip.at(0,spin)),s/2);
            bool yarnWasHidden=yarn.last==-1;
            yarn.show(*bs,ballX,ballY,alpha);
            if(yarnWasHidden) SetWindowPos(cat.hwnd,HWND_TOPMOST,0,0,0,0,SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE|SWP_NOOWNERZORDER);
            hz=std::max(hz,std::min(120,int(std::max(1.0,capHz))));
        }else yarn.hide();
        double targetHz=std::min(double(hz),std::max(1.0,capHz));
        if(restStillUntil>t) return restStillUntil-t;
        return 1.0/std::max(1.0,targetHz);
    }
    double render(POINT p,double t,double dt){
        if(supportsRestCycle(coat)) return renderRest(p,t,dt);
        if(renderedCoat!=coat){
            renderedCoat=coat; action=Clip{}; duration=0; actionTime=-10;
            wake=-10; wakeFull=false; restAnchored=false; pointerSamples=0;
            vx=vy=0; released=-10; resetGaitMix();
        }
        return renderLegacy(p,t,dt);
    }
    double renderLegacy(POINT p,double t,double dt){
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
            wake=-10;wakeFull=false;restAnchored=false;pointerSamples=0;
        }
        double lx=p.x/dpi,ly=p.y/dpi;
        if(wake>=0 && !wakeActive(t))finishWake(t,lx,ly);
        if(!restAnchored){restX=lx;restY=ly;restAnchored=true;}
        bool ignoredAsleepMove=false;
        double dx=p.x-last.x,dy=p.y-last.y;
        if(dx||dy){
            recordPointer(lx,ly,t);
            double quietBefore=t-lastMove;
            double disp=std::hypot(lx-restX,ly-restY);
            double pointerVelocity=pointerSpeed(lx,ly,t);
            bool gestures=false;
            if(wakeActive(t)){
                lastMove=t;
                if(wakeFull){
                    double p=legacyWakeProgress(t);
                    if(disp>runWakePx || (pointerVelocity>runWakeSpeed && disp>wakePx+8)){
                        wake=t-(p/wakeRise)*fastWake;
                        wakeFull=false;
                    }
                }
                gestures=true;
            }else if(!drag && quietBefore>=sleepAfter && disp<=wakePx){
                // Ignore tiny jitter while asleep (original JS wakePx = 5).
                ignoredAsleepMove=true;
            }else{
                if(!drag && quietBefore>=sleepAfter){
                    bool fast=disp>runWakePx || pointerVelocity>runWakeSpeed;
                    wake=t;wakeFull=!fast && !(tightFollow && tightWake);
                    lastMove=t;
                }else{
                    lastMove=t;
                    restX=lx;restY=ly;restAnchored=true;
                }
                gestures=true;
            }
            if(gestures){
                if(drag){
                    shake.reset();gestureSeen=false;
                }else{
                    double ms=t*1000;
                    double gap=gestureSeen?std::hypot(lx-gestureX,ly-gestureY):0;
                    double age=ms-gestureT;
                    if(gestureSeen && gap>150 && age>70)shake.reset();
                    gestureX=lx;gestureY=ly;gestureT=ms;gestureSeen=true;
                    if(shake.add(lx,ly,ms)){
                        auto r=shake.read(ms);
                        if(r.kind!=ShakeDetector::Kind::None && t>=gestureReady &&
                           !(action.kind==black_spinFall.kind && t-actionTime<duration) &&
                           !(r.kind==ShakeDetector::Kind::Soft &&
                             action.kind==black_purr360.kind && t-actionTime<duration)){
                            gestureReady=t+1.2;
                            if(r.kind==ShakeDetector::Kind::Hard){
                                play(black_spinFall,2.2,t);
                            }else{
                                play(black_purr360,2.6,t);
                                if(voice&&sound.turn(audio::packForCoat(coats[coat].key),2.6)){
                                    turnSound=true;
                                }
                            }
                            shake.reset();gestureSeen=false;
                        }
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
        double ballDist=drag?(20.4*s+placement::kPointerClearanceLogicalPx*dpi+1.5):0;
        double bcx=p.x-ballDist*nx,bcy=p.y-ballDist*ny;
        double gap=drag?0:36*s;
        double tx=drag?bcx-48*s*ex:p.x-gap*ex;
        double ty=drag?bcy-48*s*ey:p.y-gap*ey;
        tx=std::clamp(tx,area.left+32*s,area.right-32*s);
        // Paw swipes, rolling, spinning and dragging keep the original close
        // hover; resting/travelling frames keep the pointer circle (12 logical
        // px x DPI) and the top strip (44 logical px x DPI) clear of the sprite.
        bool interactive=drag || t-actionTime<duration;
        if(turnSound && !(t-actionTime<duration && action.kind==black_purr360.kind))silenceHappy();
        if(interactive) ty=std::clamp(ty,area.top+80*s,area.bottom-12*s);
        else ty=std::min(ty,area.bottom-12*s);
        double radius=placement::kPointerClearanceLogicalPx*dpi+0.5;
        double minTop=area.top+placement::kTopFenceLogicalPx*dpi;
        double ntx=tx,nty=ty;
        if(!interactive){
            const auto& env=stableGaitEnvelope(s/2);
            if(!env.empty()) placement::place(p.x,p.y,ntx,nty,env,radius,minTop);
        }
        double speed=std::hypot(ntx-x,nty-y)/s;
        Clip clip=black_idle;
        double progress=std::fmod(t/4,1.),hz=capHz;
        if(drag){
            clip=black_stretch;progress=std::fmod(t/2.8,1.);
        }else if(t-actionTime<duration){
            clip=action;progress=(t-actionTime)/duration;
        }else if(wakeActive(t)){
            clip=black_wake;progress=legacyWakeProgress(t);hz=capHz;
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
            clip=speed>20?black_run:black_walk;
            phase=std::fmod(phase+dt*(speed>20?2.27:1.39),1.);
            progress=phase;
        }else if(quiet>.85)hz=15;
        auto target=supply.sprite(spriteId(coat,clip,clip.at(angle,progress)),s/2);
        double follow=1-std::exp(-dt*(drag?28:(tightFollow?32:15)));
        if(changed){x=ntx;y=nty;}
        else if(!ignoredAsleepMove){
            x+=(ntx-x)*follow;y+=(nty-y)*follow;
            // Below the idle distance threshold the remaining offset is sub-2px:
            // snap exactly onto the envelope-placed target so the idle pose does
            // not keep creeping or leave a hidden display displacement.
            if(speed<2.5){x=ntx;y=nty;}
        }
        double mix=0;
        auto fb=presentableGaitSprite(clip,target,interactive,s/2,t,dt,mix);
        int catAlpha=(std::clamp(opacity,10,100)*255+50)/100;
        presentCat(p,*fb,clip,interactive,catAlpha,mix);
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
            alpha=(alpha*catAlpha+127)/255;
            const Clip& ballClip=flipped?ballFlip:ball;
            auto bs=supply.sprite(spriteId(0,ballClip,ballClip.at(0,spin)),s/2);
            bool yarnWasHidden=yarn.last==-1;
            yarn.show(*bs,ballX,ballY,alpha);
            // Both layers are topmost; raise the cat above the yarn once when
            // the ball appears instead of reordering every frame.
            if(yarnWasHidden) SetWindowPos(cat.hwnd,HWND_TOPMOST,0,0,0,0,SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE|SWP_NOOWNERZORDER);
            hz=capHz;
        }else yarn.hide();
        return hz?1/hz:0;
    }
};
