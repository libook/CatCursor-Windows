#pragma once
#include <wincodec.h>
#include <wrl/client.h>
#include <objbase.h>
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <memory>
#include <stdexcept>
#include <vector>
#include "placement.h"
using Microsoft::WRL::ComPtr;

inline void check(bool ok) { if(!ok) throw std::runtime_error("Windows operation failed"); }
inline void hr(HRESULT result) { check(SUCCEEDED(result)); }

constexpr double kFrameTau = 6.28318530717958647692;
struct Clip {
    int first, dirs, count;
    int at(double yaw, double progress) const {
        int d = (int(std::round(yaw * dirs / kFrameTau)) % dirs + dirs) % dirs;
        return first + d * count + std::clamp(int(progress * count), 0, count - 1);
    }
};
#include "clips.h"
struct Frame {int x,y,w,h,offset,length;};
static_assert(sizeof(Frame)==24);

// One decoded, scaled animation frame plus its precomputed placement silhouette.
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

// Deep module: callers only ask for `sprite(id, scale)` and get back a ready
// sprite. Behind the interface sit WIC decoding, scaling, silhouette scanning
// and an LRU cache bounded by decoded pixels and GDI handles. All frames are
// embedded compressed and only a bounded set of premultiplied DIBs is resident.
// No full-screen surface or graphics device.
class SpriteSupply {
    ComPtr<IWICImagingFactory> factory;
    const BYTE* bytes=nullptr;
    // Bound both GDI handles and decoded pixels on high-DPI displays. The slot
    // cap only trims small/medium sprites (about 22 KB each at 100% DPI) so the
    // 4 MB pixel budget stays the real high-DPI bound.
    static constexpr size_t budget=4*1024*1024;
    static constexpr size_t maxEntries=48;
    struct Entry { std::shared_ptr<Sprite> sprite; uint64_t lastUse=0; };
    std::vector<Entry> cache;
    uint64_t tick=0;
    size_t used=0;

    std::shared_ptr<const Sprite> find(int id,double scale){
        for(auto& e:cache) if(e.sprite->id==id && e.sprite->scale==scale){
            e.lastUse=++tick;
            return e.sprite;
        }
        return nullptr;
    }
    std::shared_ptr<const Sprite> insert(std::shared_ptr<Sprite> s){
        const size_t size=s->bytes();
        if(size>budget) return s;
        while(!cache.empty() && (cache.size()>=maxEntries || used+size>budget)){
            auto victim=std::min_element(cache.begin(),cache.end(),
                [](const Entry& a,const Entry& b){return a.lastUse<b.lastUse;});
            used-=victim->sprite->bytes();
            cache.erase(victim);
        }
        Entry e; e.sprite=s; e.lastUse=++tick;
        used+=size;
        cache.push_back(std::move(e));
        return s;
    }
    std::shared_ptr<Sprite> decode(IWICImagingFactory* fac,int id,double scale){
        const Frame& f=reinterpret_cast<const Frame*>(bytes)[id];
        auto s=std::make_shared<Sprite>();
        s->width=std::max(1,int(std::round(f.w*scale)));
        s->height=std::max(1,int(std::round(f.h*scale)));
        ComPtr<IWICStream> stream;
        hr(fac->CreateStream(&stream));
        hr(stream->InitializeFromMemory(const_cast<BYTE*>(bytes+f.offset),f.length));
        ComPtr<IWICBitmapDecoder> decoder;
        hr(fac->CreateDecoderFromStream(stream.Get(),nullptr,WICDecodeMetadataCacheOnDemand,&decoder));
        ComPtr<IWICBitmapFrameDecode> png;
        hr(decoder->GetFrame(0,&png));
        ComPtr<IWICFormatConverter> rgba;
        hr(fac->CreateFormatConverter(&rgba));
        hr(rgba->Initialize(png.Get(),GUID_WICPixelFormat32bppPBGRA,WICBitmapDitherTypeNone,nullptr,0,WICBitmapPaletteTypeCustom));
        s->x=int(std::round(f.x*scale)); s->y=int(std::round(f.y*scale));
        ComPtr<IWICBitmapScaler> scaled;
        hr(fac->CreateBitmapScaler(&scaled));
        hr(scaled->Initialize(rgba.Get(),s->width,s->height,WICBitmapInterpolationModeLinear));
        BITMAPINFO info{};
        info.bmiHeader={sizeof(BITMAPINFOHEADER),s->width,-s->height,1,32,BI_RGB};
        void* pixels=nullptr;
        s->image=CreateDIBSection(nullptr,&info,DIB_RGB_COLORS,&pixels,nullptr,0);
        check(s->image!=nullptr);
        hr(scaled->CopyPixels(nullptr,4*s->width,4*s->width*s->height,static_cast<BYTE*>(pixels)));
        s->silhouette.scan(static_cast<const unsigned char*>(pixels),s->width,s->height,s->x,s->y);
        s->id=id;s->scale=scale;
        return s;
    }
public:
    void init(){
        hr(CoCreateInstance(CLSID_WICImagingFactory,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&factory)));
        auto res=FindResource(nullptr,MAKEINTRESOURCE(102),RT_RCDATA);
        check(res!=nullptr);
        bytes=static_cast<const BYTE*>(LockResource(LoadResource(nullptr,res)));
        check(bytes!=nullptr);
    }
    // Free all decoded frames (sleep, pause).
    void clear(){
        cache.clear();
        used=0;
    }
    std::shared_ptr<const Sprite> sprite(int id,double scale){
        if(auto hit=find(id,scale)) return hit;
        return insert(decode(factory.Get(),id,scale));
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