#pragma once
#include <windows.h>
#include <objbase.h>
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <functional>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>
#include "placement.h"
#include "clips.h"
#include "frame_cache.h"
#include "frame_png.h"
#include "rig/pose_clips.h"
#include "rig/rig_engine.h"
#include "rig/rig_draw.h"
#include "rig/rig_animals.h"
#include "rig/rig_renderer.h"
#include "rig/rest_clips_gen.h"
#include "catpack_host.h"
#include "rig/yarn_draw.h"

inline void check(bool ok) { if(!ok) throw std::runtime_error("Windows operation failed"); }
inline void hr(HRESULT result) { check(SUCCEEDED(result)); }

// One rasterized animation frame plus its precomputed placement silhouette.
struct Sprite {
    int id=-1, width=0, height=0, x=0, y=0;
    double scale=0;
    HBITMAP image=nullptr;
    placement::Silhouette silhouette;
    size_t bytes() const {return size_t(width)*height*4;}
    Sprite()=default;
    Sprite(const Sprite&)=delete;
    Sprite& operator=(const Sprite&)=delete;
    ~Sprite(){ if(image) DeleteObject(image); }
};

// Realtime vector frame generator plus optional local-bake playback. Callers
// ask for `sprite(id, scale)`:
//  - default: evaluate the C++ rig pose, emit Direct2D commands and rasterize
//    straight at the target display size; rendered frames live in an LRU cache.
//  - local bake mode (readDisk): frames pre-baked on this machine are decoded
//    from the PNG cache instead (much cheaper than vector rasterization), with
//    realtime rendering as a fallback for frames that have not been baked yet.
// The executable embeds no animation frames. A background baker uses a
// separate SpriteSupply configured with writeDisk=true and retain=false to
// render every frame of the selected coat/scale into a staging cache.
class SpriteSupply {
    cc::RigEngine engine;
    RigRenderer renderer;
    cc::DrawSink sink;
    std::shared_ptr<FrameDiskCache> disk;
    Microsoft::WRL::ComPtr<IWICImagingFactory> wic;
    int currentCoat=-1;
    bool readDisk=false;
    bool writeDisk=false;
    bool retain=true;
    int writeFailures=0;
    int transitionSerial=0;
    // Bound both GDI handles and decoded pixels on high-DPI displays. The cache
    // is dropped when the pet sleeps or is paused. Baked mode keeps a smaller
    // window because WIC PNG decoding is cheap; realtime keeps more frames so
    // vector rasterization is not repeated during motion. Settled sleep uses a
    // tight budget so breathing/turn frames cannot refill the full cache.
    static constexpr size_t kRealtimeCacheBudget=32*1024*1024;
    static constexpr size_t kBakedCacheBudget=16*1024*1024;
    static constexpr size_t kSleepCacheBudget=8*1024*1024;
    static constexpr size_t kRealtimeCacheEntries=4096;
    static constexpr size_t kBakedCacheEntries=512;
    static constexpr size_t kSleepCacheEntries=128;
    size_t cacheBudget=kRealtimeCacheBudget;
    size_t cacheMaxEntries=kRealtimeCacheEntries;
    bool sleepCache=false;
    struct Entry { std::shared_ptr<Sprite> sprite; uint64_t lastUse=0; };
    std::vector<Entry> cache;
    uint64_t tick=0;
    size_t used=0;

    void applyCacheLimits(){
        cacheBudget=sleepCache?kSleepCacheBudget:(readDisk?kBakedCacheBudget:kRealtimeCacheBudget);
        cacheMaxEntries=sleepCache?kSleepCacheEntries:(readDisk?kBakedCacheEntries:kRealtimeCacheEntries);
    }
    void trimCache(){
        while(!cache.empty() && (cache.size()>=cacheMaxEntries || used>cacheBudget)){
            auto victim=std::min_element(cache.begin(),cache.end(),
                [](const Entry& a,const Entry& b){return a.lastUse<b.lastUse;});
            used-=victim->sprite->bytes();
            cache.erase(victim);
        }
    }
    static std::wstring cacheFileName(const char* key,double scale){
        long long v=std::llround(scale*10000.0);
        std::wstring name;
        for(const char* p=key;*p;p++) name.push_back(wchar_t(*p));
        wchar_t tail[32]{};
        swprintf_s(tail,L"_%lld.bin",v);
        return name+tail;
    }
    bool ensureWic(){
        return frame_png::createFactory(wic);
    }
    std::shared_ptr<Sprite> loadFromDisk(const std::wstring& name,int id,double scale){
        if(!disk||!disk->ok()) return nullptr;
        FrameDiskCache::Frame f;
        if(!disk->read(name,uint32_t(id),f)) return nullptr;
        if(f.w<=0||f.h<=0||f.w>2048||f.h>2048) return nullptr;
        if(!ensureWic()) return nullptr;
        std::vector<uint8_t> pixels;
        if(!frame_png::decode(wic.Get(),f.blob.data(),f.blob.size(),f.w,f.h,pixels)) return nullptr;
        if(pixels.size()!=size_t(f.w)*size_t(f.h)*4) return nullptr;
        auto s=std::make_shared<Sprite>();
        s->width=f.w; s->height=f.h; s->x=f.x; s->y=f.y;
        BITMAPINFO info{};
        info.bmiHeader={sizeof(BITMAPINFOHEADER),f.w,-f.h,1,32,BI_RGB};
        void* bits=nullptr;
        s->image=CreateDIBSection(nullptr,&info,DIB_RGB_COLORS,&bits,nullptr,0);
        if(!s->image||!bits) return nullptr;
        std::memcpy(bits,pixels.data(),pixels.size());
        s->silhouette.scan(static_cast<const uint8_t*>(bits),f.w,f.h,f.x,f.y);
        s->id=id; s->scale=scale;
        return s;
    }
    void writeBaked(const std::wstring& name,int id,int x,int y,int w,int h,const uint32_t* pixels){
        if(!writeDisk||!disk) return;
        if(!ensureWic()){ ++writeFailures; return; }
        std::vector<uint8_t> blob;
        if(!frame_png::encode(wic.Get(),pixels,w,h,blob) ||
           !disk->write(name,uint32_t(id),x,y,w,h,blob.data(),blob.size()))
            ++writeFailures;
    }

    std::shared_ptr<const Sprite> find(int id,double scale){
        for(auto& e:cache) if(e.sprite->id==id && std::fabs(e.sprite->scale-scale)<1e-9){
            e.lastUse=++tick;
            return e.sprite;
        }
        return nullptr;
    }
    std::shared_ptr<const Sprite> insert(std::shared_ptr<Sprite> s){
        if(!retain) return s;
        const size_t size=s->bytes();
        if(size>cacheBudget) return s;
        used+=size;
        trimCache();
        Entry e; e.sprite=s; e.lastUse=++tick;
        cache.push_back(std::move(e));
        return s;
    }
    static int initialCanvas(double scale){
        // Starting canvas for one frame. Each frame computes its canvas from
        // scratch instead of inheriting the previous frame's grown canvas:
        // otherwise the raster origin depends on render order/worker and a
        // few edges can shift by float rounding (see ADR 0007).
        int need=int(std::ceil(220.0*2.0*1.05*scale));
        int bucket=((need+63)/64)*64;
        return std::clamp(bucket,192,1024);
    }
    template<class Draw>
    std::shared_ptr<Sprite> rasterize(int id,double scale,double k,const std::wstring& cacheName,Draw draw,bool baked=true){
        auto s=std::make_shared<Sprite>();
        int canvasSize=initialCanvas(scale);
        for(;;){
            check(renderer.init(canvasSize,canvasSize));
            const int w=canvasSize,h=canvasSize;
            const int origin=w/2;
            sink.reset(origin,origin,k);
            draw(sink);
            renderer.render(sink);
            const uint8_t* px=static_cast<const uint8_t*>(renderer.bits);
            int x0=w,y0=h,x1=-1,y1=-1;
            for(int y=0;y<h;y++){
                const uint8_t* row=px+size_t(y)*w*4;
                for(int x=0;x<w;x++) if(row[size_t(x)*4+3]){
                    if(x<x0)x0=x; if(x>x1)x1=x;
                    if(y<y0)y0=y; if(y>y1)y1=y;
                }
            }
            if(x0>x1){ // Transparent frame (should not happen for real clips).
                s->width=s->height=1; s->x=s->y=0;
                BITMAPINFO info{};
                info.bmiHeader={sizeof(BITMAPINFOHEADER),1,-1,1,32,BI_RGB};
                void* bits=nullptr;
                s->image=CreateDIBSection(nullptr,&info,DIB_RGB_COLORS,&bits,nullptr,0);
                check(s->image!=nullptr&&bits!=nullptr);
                std::memset(bits,0,4);
                s->id=id; s->scale=scale;
                uint32_t zero=0;
                if(baked) writeBaked(cacheName,id,0,0,1,1,&zero);
                return s;
            }
            bool clipped=x0<=0||y0<=0||x1>=w-1||y1>=h-1;
            if(clipped && canvasSize<1280){ canvasSize+=64; continue; }
            const int cw=x1-x0+1,ch=y1-y0+1;
            BITMAPINFO info{};
            info.bmiHeader={sizeof(BITMAPINFOHEADER),cw,-ch,1,32,BI_RGB};
            void* bits=nullptr;
            s->image=CreateDIBSection(nullptr,&info,DIB_RGB_COLORS,&bits,nullptr,0);
            check(s->image!=nullptr&&bits!=nullptr);
            const uint8_t* src=px+(size_t(y0)*w+x0)*4;
            uint8_t* dst=static_cast<uint8_t*>(bits);
            for(int y=0;y<ch;y++)
                std::memcpy(dst+size_t(y)*cw*4,src+size_t(y)*w*4,size_t(cw)*4);
            s->width=cw; s->height=ch;
            s->x=x0-origin; s->y=y0-origin;
            if(!writeDisk) s->silhouette.scan(dst,cw,ch,s->x,s->y); // bake workers discard the sprite
            s->id=id; s->scale=scale;
            if(baked) writeBaked(cacheName,id,s->x,s->y,cw,ch,reinterpret_cast<const uint32_t*>(dst));
            return s;
        }
    }
    std::shared_ptr<Sprite> decodeBall(bool flipped,int frame,double scale){
        int f=((frame%32)+32)%32;
        double k=2.0*scale;
        int id=(int(flipped?ClipBallFlip:ClipBall)<<16)|(f&0xFFF);
        return rasterize(id,scale,k,cacheFileName("ball",scale),
            [&](cc::DrawSink& ctx){ cc::drawYarn(ctx,f,32,flipped); });
    }
    std::shared_ptr<Sprite> decode(int id,double scale){
        int kind=id>>16;
        int coat=(id>>12)&0xF;
        int local=id&0xFFF;
        if(kind==ClipBall||kind==ClipBallFlip) return decodeBall(kind==ClipBallFlip,local,scale);
        check(coat>=0 && coat<ccgen::kSkinCount && coat<kNumCoats);
        const auto& skins=ccgen::allSkins();
        const auto& skin=skins[coat];
        check(cc::skinRenderable(skin));
        if(currentCoat!=coat){
            engine.setSpec(skin.spec, cc::hooksForSkin(skin));
            currentCoat=coat;
        }
        double skinScale=skin.animalScale>0 ? skin.animalScale : (skin.spec.scale>0 ? skin.spec.scale : 1.0);
        double k=2.0*skinScale*scale;
        if(kind>=NK_PushIdle){
            check(supportsRestCycle(coat));
            const auto* rc=ccgen::findRestClip(coat,kind);
            check(rc!=nullptr);
            int dir=rc->count>0?local/rc->count:0;
            int frame=rc->count>0?local%rc->count:0;
            check(dir>=0 && dir<rc->dirs && frame>=0 && frame<rc->count);
            const auto& rf=ccgen::restFrame(*rc,local);
            double vals[70];
            for(int i=0;i<70;i++) vals[i]=rf.pose[i];
            cc::Pose pose;
            cc::arrayToPose(vals,pose);
            double board=rf.board, liftHeight=rf.height, fold=rf.fold;
            const float* tail=ccgen::restTail(rf.tail);
            if(catpack_host::enabledForSkin(skin.key)){
                const char* contract=catpack_host::restContract(kind);
                catpack_host::FrameData fd;
                if(contract && catpack_host::evaluateFrame(skin.key, contract, dir, rc->dirs, frame, fd)){
                    cc::arrayToPose(fd.pose, pose);
                    board=fd.board; liftHeight=fd.height; fold=fd.fold;
                    tail=nullptr; // solved from the asset pose, not legacy tables
                }
            }
            const bool orange=std::strcmp(coats[coat].key,"orange")==0;
            const double sitT=rc->count>1?double(frame)/double(rc->count-1):0.0;
            return rasterize((kind<<16)|((coat&15)<<12)|(local&0xFFF),scale,k,
                cacheFileName(coats[coat].key,scale),
                [&](cc::DrawSink& ctx){
                    if(board>0) drawRestBoard(ctx,board);
                    ctx.save();
                    if(liftHeight!=0) ctx.translate(0,-cc::CE*liftHeight);
                    engine.frontSeparation=orange?0.72*fold:0.0;
                    if(tail){
                        engine.adjustTail=[tail](cc::RigEngine& E,const cc::Pose&){
                            for(int i=0;i<13;i++) E.sk.tail[i]=cc::Vec3{tail[i*3],tail[i*3+1],tail[i*3+2]};
                        };
                    }else engine.adjustTail=nullptr;
                    engine.draw(ctx,pose,k);
                    engine.adjustTail=nullptr;
                    engine.frontSeparation=0;
                    ctx.restore();
                    if(fold>0) drawRestFoldedLeg(ctx,engine.sk,fold,orange);
                    if(kind==NK_Sit) drawRestQuestion(ctx,engine.sk,sitT);
                });
        }
        check(kind>=0 && kind<ClipBall);
        const auto& ci=cc::clipTable()[kind];
        int dir=ci.count>0?local/ci.count:0;
        int frame=ci.count>0?local%ci.count:0;
        if(dir<0||dir>=ci.dirs) dir=0;
        if(frame<0||frame>=ci.count) frame=0;
        double yaw=ci.dirs==1 ? -cc::PI/4.0 : cc::TAU*dir/ci.dirs;
        const char* styleName=std::strcmp(skin.family,"canine_upstream")==0 ? "retriever" : skin.coat;
        cc::Pose pose=cc::makeFramePose(ci.key,frame,ci.count,yaw,styleName);
        if(catpack_host::enabledForSkin(skin.key)){
            catpack_host::FrameData fd;
            if(catpack_host::evaluateFrame(skin.key, std::string("clip.")+ci.key, dir, ci.dirs, frame, fd))
                cc::arrayToPose(fd.pose, pose);
        }
        engine.adjustTail=nullptr;
        engine.frontSeparation=0;
        int ballOrCat=kind;
        return rasterize((ballOrCat<<16)|((coat&15)<<12)|(local&0xFFF),scale,k,
            cacheFileName(coats[coat].key,scale),
            [&](cc::DrawSink& ctx){ engine.draw(ctx,pose,k); });
    }
    static void drawRestBoard(cc::DrawSink& ctx,double amount){
        if(amount<=0) return;
        cc::Proj c=cc::project(cc::Vec3{51.0,113.0,9.0});
        ctx.save();
        ctx.translate(c.x,c.y);
        ctx.st.alpha*=amount;
        ctx.st.join=1;
        ctx.beginPath();
        ctx.moveTo(-44,-11); ctx.lineTo(-21,9); ctx.lineTo(37,0); ctx.lineTo(21,-17); ctx.closePath();
        ctx.setStroke(0xFFF6F6F3u); ctx.st.lw=2; ctx.stroke();
        ctx.setFill(0xFFA68A76u); ctx.fill();
        ctx.beginPath();
        ctx.moveTo(-44,-11); ctx.lineTo(-21,9); ctx.lineTo(37,0);
        ctx.lineTo(37,5); ctx.lineTo(-21,14); ctx.lineTo(-44,-6); ctx.closePath();
        ctx.setFill(0xFF776052u); ctx.fill();
        ctx.setStroke(0xFFE5DED5u); ctx.st.lw=1.2; ctx.stroke();
        ctx.restore();
    }
    static void drawRestFoldedLeg(cc::DrawSink& ctx,const cc::Skeleton& sk,double opacity,bool orange){
        if(opacity<=0) return;
        cc::Proj knee=cc::project(sk.legBL.knee), toe=cc::project(sk.legBL.toe);
        const double startX=knee.x+1, startY=knee.y-4;
        const double endX=toe.x-2, endY=toe.y-4.5;
        ctx.save();
        ctx.st.alpha*=opacity*0.86;
        ctx.st.cap=1; ctx.st.join=1; ctx.st.lw=1.25;
        ctx.setStroke(orange?0xFF994A18u:0xFF404040u);
        ctx.beginPath();
        ctx.moveTo(startX,startY);
        ctx.bezierCurveTo(knee.x-6,knee.y-3,knee.x-7,toe.y-3.5,endX,endY);
        ctx.stroke();
        ctx.restore();
    }
    static void drawRestQuestion(cc::DrawSink& ctx,const cc::Skeleton& sk,double t){
        auto ease=[](double x){x=std::clamp(x,0.0,1.0);return x*x*(3-2*x);};
        const double appear=ease(std::min(1.0,std::max(0.0,(t-0.07)/0.13)));
        const double fade=ease(std::min(1.0,std::max(0.0,(0.91-t)/0.18)));
        if(appear<=0||fade<=0) return;
        cc::Proj left=cc::project(sk.earL.tip), right=cc::project(sk.earR.tip);
        const double x=(left.x+right.x)/2+6;
        const double y=std::min(left.y,right.y)-7-4*appear;
        const double pop=0.68+0.32*appear+0.13*std::sin(cc::PI*appear);
        ctx.save();
        ctx.translate(x,y); ctx.scale(pop,pop);
        ctx.st.alpha*=appear*fade;
        ctx.st.cap=1; ctx.st.join=1;
        ctx.beginPath();
        ctx.moveTo(-3.8,-8);
        ctx.bezierCurveTo(-3.8,-13,4.8,-13,4.8,-8.5);
        ctx.bezierCurveTo(4.8,-5.4,0.3,-5.6,0.3,-2.9);
        ctx.setStroke(0xFFF6F3E8u); ctx.st.lw=4.4; ctx.stroke();
        ctx.setStroke(0xFF6E5137u); ctx.st.lw=2.25; ctx.stroke();
        ctx.beginPath(); ctx.arc(0.3,1.4,2.05,0,cc::TAU); ctx.setFill(0xFFF6F3E8u); ctx.fill();
        ctx.beginPath(); ctx.arc(0.3,1.4,1.12,0,cc::TAU); ctx.setFill(0xFF6E5137u); ctx.fill();
        ctx.restore();
    }
public:
    static std::vector<int> frameIds(int coat){
        std::vector<int> ids;
        const auto& table=cc::clipTable();
        for(int kind=0;kind<ClipBall;++kind){
            const auto& ci=table[kind];
            Clip c{kind,ci.dirs,ci.count};
            const int n=ci.dirs*ci.count;
            for(int local=0;local<n;++local) ids.push_back(spriteId(coat,c,local));
        }
        if(supportsRestCycle(coat)){
            auto add=[&](const ccgen::RestClip* list,int count){
                for(int i=0;i<count;i++){
                    Clip c{list[i].kind,list[i].dirs,list[i].count};
                    const int n=c.dirs*c.count;
                    for(int local=0;local<n;++local) ids.push_back(spriteId(coat,c,local));
                }
            };
            int n=0;
            const ccgen::RestClip* own=ccgen::restClipsFor(coat,n);
            add(own,n);
            add(ccgen::kRestClips_shared,ccgen::kRestClipCount_shared);
        }
        const Clip ballC{ClipBall,1,32}, flipC{ClipBallFlip,1,32};
        for(int f=0;f<32;++f){
            ids.push_back(spriteId(0,ballC,f));
            ids.push_back(spriteId(0,flipC,f));
        }
        return ids;
    }
    static void checkRenderable(){
        check(ccgen::kSkinCount==kNumCoats);
        const auto& skins=ccgen::allSkins();
        for(int i=0;i<kNumCoats;i++){
            check(std::strcmp(skins[i].key,coats[i].key)==0);
            check(cc::skinRenderable(skins[i]));
        }
    }
    void init(bool staging=false){
        checkRenderable();
        disk=std::make_shared<FrameDiskCache>();
        disk->init(staging?L"staging":nullptr); // optional; falls back to memory-only if unavailable
    }
    // Bake worker: attach the staging cache shared by every worker. The cache
    // is initialized once per job (call_once), so workers must not wipe or
    // recreate it here.
    void initWorker(std::shared_ptr<FrameDiskCache> sharedDisk){
        checkRenderable();
        disk=std::move(sharedDisk);
    }
    // Playback mode: decode locally baked PNG frames instead of rasterizing.
    void setBakedMode(bool on){
        if(readDisk==on) return;
        readDisk=on;
        cache.clear(); used=0;
        applyCacheLimits();
        if(on){
            if(disk) disk->closeFiles();
            renderer.shutdown();
        }else{
            // Leaving baked mode: unmap cache files and drop the WIC factory.
            if(disk) disk->closeFiles();
            wic.Reset();
        }
    }
    // Worker configuration (separate SpriteSupply on the bake thread).
    void setWriteDisk(bool on){ writeDisk=on; }
    void setRetain(bool on){ retain=on; if(!on){ cache.clear(); used=0; } }
    int writeFailureCount() const { return writeFailures; }
    bool hasBakedSet(int coat,double scale){
        if(!disk||!disk->ok()||coat<0||coat>=kNumCoats) return false;
        const std::wstring catName=cacheFileName(coats[coat].key,scale);
        const std::wstring ballName=cacheFileName("ball",scale);
        for(int id:frameIds(coat)){
            const int kind=id>>16;
            if(!disk->has(kind==ClipBall||kind==ClipBallFlip?ballName:catName,uint32_t(id))) return false;
        }
        return true;
    }
    std::wstring diskDirectory() const { return disk?disk->directory():L""; }
    void closeDiskFiles(){ if(disk) disk->closeFiles(); }
    void pruneDisk(const std::vector<std::wstring>& keep){ if(disk) disk->prune(keep); }
    // Drop memory cache and reopen cache files after a completed bake was
    // moved into place; releases Direct2D surfaces until a fallback renders.
    void reloadBaked(){
        if(disk) disk->closeFiles();
        cache.clear(); used=0;
        renderer.shutdown();
    }
    void clearMemory(){ cache.clear(); used=0; }
    // Entering settled sleep drops rendered frames once and tightens the LRU
    // budget; waking restores the mode's defaults without discarding frames.
    void setSleepCache(bool on){
        if(sleepCache==on) return;
        sleepCache=on;
        applyCacheLimits();
        if(on){ cache.clear(); used=0; }
    }
    // Free all rendered frames and release Direct2D surfaces (sleep, pause).
    void clear(){
        cache.clear();
        used=0;
        renderer.shutdown();
    }
    // Extract the raw 70-channel pose for a stable-gait frame so the runtime can
    // interpolate between gait poses (crisp single skeleton, never a pixel
    // blend of two sprites). Only shared gait clips without board/fold/tail
    // overrides are eligible; callers fall back to the target frame otherwise.
    bool gaitPose(int id,double out[70]) const {
        const int kind=id>>16, coat=(id>>12)&0xF, local=id&0xFFF;
        if(coat<0 || coat>=kNumCoats) return false;
        const auto& skins=ccgen::allSkins();
        if(coat>=ccgen::kSkinCount) return false;
        const auto& skin=skins[coat];
        if(kind>=NK_PushIdle){
            if(!supportsRestCycle(coat)) return false;
            const auto* rc=ccgen::findRestClip(coat,kind);
            if(!rc || rc->count<=0) return false;
            const int dir=local/rc->count, frame=local%rc->count;
            if(dir<0 || dir>=rc->dirs || frame<0 || frame>=rc->count) return false;
            const auto& rf=ccgen::restFrame(*rc,local);
            if(rf.board!=0 || rf.height!=0 || rf.fold!=0 || rf.tail>=0) return false;
            for(int i=0;i<70;++i) out[i]=rf.pose[i];
            return true;
        }
        if(kind<0 || kind>=ClipBall) return false;
        const auto& ci=cc::clipTable()[kind];
        const int dir=ci.count>0?local/ci.count:0;
        const int frame=ci.count>0?local%ci.count:0;
        if(dir<0 || dir>=ci.dirs || frame<0 || frame>=ci.count) return false;
        const double yaw=ci.dirs==1?-cc::PI/4.0:cc::TAU*dir/ci.dirs;
        const char* styleName=std::strcmp(skin.family,"canine_upstream")==0?"retriever":skin.coat;
        cc::Pose pose=cc::makeFramePose(ci.key,frame,ci.count,yaw,styleName);
        cc::poseToArray(pose,out);
        return true;
    }
    // Render an intermediate interpolated gait pose at the display scale. This
    // bypasses the frame cache (and baked cache writes): only transition frames
    // use it, and every frame is a crisp vector raster, so moving anchors never
    // leave trailing ghost images.
    std::shared_ptr<const Sprite> smoothedGaitSprite(int targetId,const double pose[70],double scale){
        const int coat=(targetId>>12)&0xF;
        check(coat>=0 && coat<ccgen::kSkinCount && coat<kNumCoats);
        const auto& skins=ccgen::allSkins();
        const auto& skin=skins[coat];
        check(cc::skinRenderable(skin));
        if(currentCoat!=coat){
            engine.setSpec(skin.spec,cc::hooksForSkin(skin));
            currentCoat=coat;
        }
        const double skinScale=skin.animalScale>0?skin.animalScale:(skin.spec.scale>0?skin.spec.scale:1.0);
        const double k=2.0*skinScale*scale;
        cc::Pose p;
        cc::arrayToPose(pose,p);
        const int synthLocal=(0x800 | (++transitionSerial & 0x7FF));
        const int id=(targetId & 0xFFFFF000) | (synthLocal & 0xFFF);
        return rasterize(id,scale,k,L"",[&](cc::DrawSink& ctx){
            engine.adjustTail=nullptr;
            engine.frontSeparation=0;
            engine.draw(ctx,p,k);
        },false);
    }
    std::shared_ptr<const Sprite> sprite(int id,double scale){
        if(auto hit=find(id,scale)) return hit;
        if(readDisk){
            const int kind=id>>16;
            const int coat=(id>>12)&0xF;
            if(kind==ClipBall||kind==ClipBallFlip){
                if(auto s=loadFromDisk(cacheFileName("ball",scale),id,scale)) return insert(s);
            }else if(coat>=0 && coat<kNumCoats){
                if(auto s=loadFromDisk(cacheFileName(coats[coat].key,scale),id,scale)) return insert(s);
            }
        }
        return insert(decode(id,scale));
    }
};

struct Layer {
    HWND hwnd=nullptr;
    HDC dc=CreateCompatibleDC(nullptr);
    int last=-1,opacity=0;
    double zoom=0;
    POINT pos{};
    ~Layer(){DeleteDC(dc);}
    void hide(){if(last!=-1)ShowWindow(hwnd,SW_HIDE);last=-1;}
    // UpdateLayeredWindow keeps its own copy and also moves the window, so a
    // new position reuses the same path as a new frame instead of paying for a
    // separate SetWindowPos on top of the layered update. A stationary layer
    // needs no DIBs.
    void show(const Sprite& s,double x,double y,int alpha=255){
        POINT p{LONG(std::round(x))+s.x,LONG(std::round(y))+s.y};
        if(last==s.id && zoom==s.scale && alpha==opacity && p.x==pos.x && p.y==pos.y) return;
        auto old=SelectObject(dc,s.image);
        SIZE sz{s.width,s.height}; POINT src{};
        BLENDFUNCTION blend{AC_SRC_OVER,0,BYTE(alpha),AC_SRC_ALPHA};
        auto ok=UpdateLayeredWindow(hwnd,nullptr,&p,&sz,dc,&src,0,&blend,ULW_ALPHA);
        SelectObject(dc,old);
        check(ok!=FALSE);
        if(last==-1) ShowWindow(hwnd,SW_SHOWNOACTIVATE);
        pos=p;last=s.id;zoom=s.scale;opacity=alpha;
    }
};