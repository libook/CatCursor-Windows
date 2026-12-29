// Native C++ rig prototype harness: pure C++ pose+geometry+commands -> Direct2D.
#define NOMINMAX
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <d2d1.h>
#include <wincodec.h>
#include <wrl/client.h>
#include <psapi.h>
#include <timeapi.h>
#include <cstdio>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <cstdlib>
#include <cmath>
#include <string>
#include <vector>
#include <algorithm>
#include "pose_clips.h"
#include "rig_engine.h"
#include "rig_draw.h"
#include "rig_animals.h"

using Microsoft::WRL::ComPtr;
using namespace cc;

static const double PI_ = 3.14159265358979323846;
static const double TAU_ = 6.28318530717958647692;

static void hrCheck(HRESULT r, const char* what) {
    if (FAILED(r)) { std::fprintf(stderr, "HRESULT 0x%08lx at %s\n", (unsigned long)r, what); std::exit(1); }
}
static std::wstring utf8ToWide(const char* s) {
    if (!s) return L"";
    int n = MultiByteToWideChar(CP_UTF8, 0, s, -1, nullptr, 0);
    if (n <= 0) return L"";
    std::wstring w((size_t)n, L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s, -1, &w[0], n);
    while (!w.empty() && w.back() == L'\0') w.pop_back();
    return w;
}

struct Mat { float a=1,b=0,c=0,d=1,e=0,f=0; };
static Mat mul(const Mat& m, const Mat& n) {
    return { m.a*n.a + m.c*n.b, m.b*n.a + m.d*n.b, m.a*n.c + m.c*n.d, m.b*n.c + m.d*n.d,
             m.a*n.e + m.c*n.f + m.e, m.b*n.e + m.d*n.f + m.f };
}
static D2D1_MATRIX_3X2_F toD2D(const Mat& m) { return D2D1_MATRIX_3X2_F{ m.a, m.b, m.c, m.d, m.e, m.f }; }

struct Seg { int type; float v[6]; };

struct Renderer {
    ComPtr<ID2D1Factory> factory;
    ComPtr<ID2D1DCRenderTarget> rt;
    ComPtr<ID2D1StrokeStyle> strokeStyles[3][3];
    HDC dc = nullptr; HBITMAP dib = nullptr; HGDIOBJ oldBmp = nullptr; void* bits = nullptr;
    int w = 0, h = 0;
    std::vector<Seg> path;
    size_t lastSegs = 0;
    struct LayerRef { ComPtr<ID2D1Layer> layer; };
    std::vector<LayerRef> layers;
    std::vector<size_t> saveLayers;
    std::vector<ComPtr<ID2D1Bitmap>> bitmaps;

    bool init(int W, int H) {
        w = W; h = H;
        D2D1_FACTORY_OPTIONS opt{};
        HRESULT r = D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, __uuidof(ID2D1Factory), &opt,
                                      reinterpret_cast<void**>(factory.GetAddressOf()));
        if (FAILED(r)) return false;
        BITMAPINFO bi{};
        bi.bmiHeader = { sizeof(BITMAPINFOHEADER), W, -H, 1, 32, BI_RGB, 0, 0, 0, 0, 0 };
        dc = CreateCompatibleDC(nullptr);
        void* data = nullptr;
        dib = CreateDIBSection(dc, &bi, DIB_RGB_COLORS, &data, nullptr, 0);
        if (!dib || !data) return false;
        bits = data;
        oldBmp = SelectObject(dc, dib);
        D2D1_RENDER_TARGET_PROPERTIES props{};
        props.pixelFormat.format = DXGI_FORMAT_B8G8R8A8_UNORM;
        props.pixelFormat.alphaMode = D2D1_ALPHA_MODE_PREMULTIPLIED;
        props.dpiX = 96.0f; props.dpiY = 96.0f;
        r = factory->CreateDCRenderTarget(&props, &rt);
        if (FAILED(r)) return false;
        RECT rc{ 0, 0, W, H };
        rt->BindDC(dc, &rc);
        rt->SetAntialiasMode(D2D1_ANTIALIAS_MODE_PER_PRIMITIVE);
        return true;
    }
    ID2D1StrokeStyle* strokeStyle(int cap, int join) {
        cap = std::clamp(cap, 0, 2); join = std::clamp(join, 0, 2);
        if (!strokeStyles[cap][join]) {
            D2D1_STROKE_STYLE_PROPERTIES p{};
            p.startCap = cap == 1 ? D2D1_CAP_STYLE_ROUND : cap == 2 ? D2D1_CAP_STYLE_SQUARE : D2D1_CAP_STYLE_FLAT;
            p.endCap = p.startCap; p.dashCap = p.startCap;
            p.lineJoin = join == 1 ? D2D1_LINE_JOIN_ROUND : join == 2 ? D2D1_LINE_JOIN_BEVEL : D2D1_LINE_JOIN_MITER;
            p.miterLimit = 10.0f;
            p.dashStyle = D2D1_DASH_STYLE_SOLID;
            HRESULT r = factory->CreateStrokeStyle(&p, nullptr, 0, &strokeStyles[cap][join]);
            if (FAILED(r)) hrCheck(r, "CreateStrokeStyle");
        }
        return strokeStyles[cap][join].Get();
    }
    HRESULT buildGeometry(ID2D1PathGeometry** out, bool winding) {
        ComPtr<ID2D1PathGeometry> geo;
        HRESULT r = factory->CreatePathGeometry(&geo);
        if (FAILED(r)) return r;
        ComPtr<ID2D1GeometrySink> sink;
        r = geo->Open(&sink);
        if (FAILED(r)) return r;
        sink->SetFillMode(winding ? D2D1_FILL_MODE_WINDING : D2D1_FILL_MODE_ALTERNATE);
        bool inFig = false, hasPoint = false;
        float curX = 0, curY = 0, figX = 0, figY = 0;
        auto startFig = [&](float x, float y) {
            if (inFig) sink->EndFigure(D2D1_FIGURE_END_OPEN);
            sink->BeginFigure(D2D1_POINT_2F{x, y}, D2D1_FIGURE_BEGIN_FILLED);
            inFig = true; hasPoint = true; figX = curX = x; figY = curY = y;
        };
        auto ensureFig = [&]() { if (!inFig) startFig(curX, curY); };
        for (const Seg& s : path) {
            switch (s.type) {
            case 8: startFig(s.v[0], s.v[1]); break;
            case 9:
                if (!hasPoint) { startFig(s.v[0], s.v[1]); break; }
                ensureFig();
                if (curX != s.v[0] || curY != s.v[1]) { sink->AddLine(D2D1_POINT_2F{s.v[0], s.v[1]}); curX = s.v[0]; curY = s.v[1]; }
                break;
            case 10: {
                if (!hasPoint) startFig(0, 0);
                ensureFig();
                D2D1_QUADRATIC_BEZIER_SEGMENT q{ {s.v[0], s.v[1]}, {s.v[2], s.v[3]} };
                sink->AddQuadraticBezier(&q); curX = s.v[2]; curY = s.v[3];
                break;
            }
            case 11: {
                if (!hasPoint) startFig(0, 0);
                ensureFig();
                D2D1_BEZIER_SEGMENT b{ {s.v[0], s.v[1]}, {s.v[2], s.v[3]}, {s.v[4], s.v[5]} };
                sink->AddBezier(&b); curX = s.v[4]; curY = s.v[5];
                break;
            }
            case 12:
                if (inFig) { sink->EndFigure(D2D1_FIGURE_END_CLOSED); inFig = false; curX = figX; curY = figY; }
                break;
            case 13: {
                float cx = s.v[0], cy = s.v[1], rad = s.v[2];
                double a0 = s.v[3], a1 = s.v[4]; bool ccw = s.v[5] != 0;
                if (rad <= 0) break;
                double delta = a1 - a0;
                if (!ccw) { if (delta >= TAU_) delta = TAU_; else { delta = std::fmod(delta, TAU_); if (delta < 0) delta += TAU_; } }
                else { if (delta <= -TAU_) delta = -TAU_; else { delta = std::fmod(delta, TAU_); if (delta > 0) delta -= TAU_; } }
                if (std::fabs(delta) < 1e-9) break;
                double sx = cx + rad * std::cos(a0), sy = cy + rad * std::sin(a0);
                if (!hasPoint) startFig((float)sx, (float)sy);
                else {
                    ensureFig();
                    if (std::fabs(curX - sx) > 1e-3f || std::fabs(curY - sy) > 1e-3f) {
                        sink->AddLine(D2D1_POINT_2F{(float)sx, (float)sy}); curX = (float)sx; curY = (float)sy;
                    }
                }
                int pieces = std::max(1, (int)std::ceil(std::fabs(delta) / (PI_ / 2)));
                D2D1_SWEEP_DIRECTION dir = delta > 0 ? D2D1_SWEEP_DIRECTION_CLOCKWISE : D2D1_SWEEP_DIRECTION_COUNTER_CLOCKWISE;
                for (int k = 1; k <= pieces; k++) {
                    double a = a0 + delta * k / pieces;
                    D2D1_ARC_SEGMENT arc{};
                    arc.point = D2D1_POINT_2F{(float)(cx + rad * std::cos(a)), (float)(cy + rad * std::sin(a))};
                    arc.size = D2D1_SIZE_F{rad, rad};
                    arc.sweepDirection = dir; arc.arcSize = D2D1_ARC_SIZE_SMALL;
                    sink->AddArc(&arc); curX = arc.point.x; curY = arc.point.y;
                }
                break;
            }
            default: break;
            }
        }
        if (inFig) sink->EndFigure(D2D1_FIGURE_END_OPEN);
        lastSegs = path.size();
        sink->Close();
        *out = geo.Detach();
        return S_OK;
    }
    void render(const DrawSink& sink) {
        const double* c = sink.buf.data();
        size_t n = sink.buf.size();
        rt->BeginDraw();
        rt->SetTransform(toD2D(Mat{}));
        D2D1_COLOR_F transparent{ 0, 0, 0, 0 };
        rt->Clear(&transparent);
        Mat m; std::vector<Mat> stack; path.clear();
        layers.clear(); saveLayers.clear(); bitmaps.clear();
        size_t i = 0, totalSegs = 0, drawOps = 0;
        auto popLayers = [&](size_t mark) {
            while (layers.size() > mark) { rt->PopLayer(); layers.pop_back(); }
        };
        auto makeStops = [&](std::vector<D2D1_GRADIENT_STOP>& gs, const double* p, int count, float alphaMul) {
            gs.resize(count);
            for (int k = 0; k < count; k++) {
                double off = *p++;
                uint32_t argb = (uint32_t)*p++;
                float a = ((argb >> 24) & 255) / 255.0f * alphaMul;
                gs[k].position = (float)off;
                gs[k].color = D2D1_COLOR_F{ ((argb >> 16) & 255) / 255.0f, ((argb >> 8) & 255) / 255.0f,
                                            (argb & 255) / 255.0f, a };
            }
        };
        while (i < n) {
            int op = (int)c[i++];
            switch (op) {
            case 1: stack.push_back(m); saveLayers.push_back(layers.size()); break;
            case 2:
                if (!stack.empty()) { m = stack.back(); stack.pop_back(); }
                if (!saveLayers.empty()) { popLayers(saveLayers.back()); saveLayers.pop_back(); }
                break;
            case 3: { float x = (float)c[i++], y = (float)c[i++]; m = mul(m, Mat{1,0,0,1,x,y}); break; }
            case 4: { float r = (float)c[i++]; float co = std::cos(r), si = std::sin(r); m = mul(m, Mat{co,si,-si,co,0,0}); break; }
            case 5: { float x = (float)c[i++], y = (float)c[i++]; m = mul(m, Mat{x,0,0,y,0,0}); break; }
            case 6: { Mat t{(float)c[i],(float)c[i+1],(float)c[i+2],(float)c[i+3],(float)c[i+4],(float)c[i+5]}; i += 6; m = mul(m, t); break; }
            case 7: path.clear(); break;
            case 8: path.push_back(Seg{8, {(float)c[i], (float)c[i+1], 0,0,0,0}}); i += 2; break;
            case 9: path.push_back(Seg{9, {(float)c[i], (float)c[i+1], 0,0,0,0}}); i += 2; break;
            case 10: path.push_back(Seg{10, {(float)c[i], (float)c[i+1], (float)c[i+2], (float)c[i+3], 0,0}}); i += 4; break;
            case 11: path.push_back(Seg{11, {(float)c[i], (float)c[i+1], (float)c[i+2], (float)c[i+3], (float)c[i+4], (float)c[i+5]}}); i += 6; break;
            case 12: path.push_back(Seg{12, {0,0,0,0,0,0}}); break;
            case 13: path.push_back(Seg{13, {(float)c[i], (float)c[i+1], (float)c[i+2], (float)c[i+3], (float)c[i+4], (float)c[i+5]}}); i += 6; break;
            case 14: {
                uint32_t argb = (uint32_t)c[i++]; float alphaMul = (float)c[i++]; int evenodd = (int)c[i++];
                if (path.empty()) break;
                float a = ((argb >> 24) & 255) / 255.0f * alphaMul;
                if (a <= 0) break;
                float rr = ((argb >> 16) & 255) / 255.0f, gg = ((argb >> 8) & 255) / 255.0f, bb = (argb & 255) / 255.0f;
                ComPtr<ID2D1PathGeometry> geo;
                HRESULT r = buildGeometry(&geo, evenodd == 0);
                if (FAILED(r)) { hrCheck(r, "FillGeometry build"); break; }
                ComPtr<ID2D1SolidColorBrush> brush;
                r = rt->CreateSolidColorBrush(D2D1_COLOR_F{rr, gg, bb, a}, &brush);
                if (FAILED(r)) { hrCheck(r, "CreateBrush fill"); break; }
                rt->SetTransform(toD2D(m));
                rt->FillGeometry(geo.Get(), brush.Get());
                totalSegs += lastSegs; drawOps++;
                break;
            }
            case 15: {
                uint32_t argb = (uint32_t)c[i++]; float alphaMul = (float)c[i++]; float lw = (float)c[i++];
                int cap = (int)c[i++], join = (int)c[i++];
                if (path.empty() || lw <= 0) break;
                float a = ((argb >> 24) & 255) / 255.0f * alphaMul;
                if (a <= 0) break;
                float rr = ((argb >> 16) & 255) / 255.0f, gg = ((argb >> 8) & 255) / 255.0f, bb = (argb & 255) / 255.0f;
                ComPtr<ID2D1PathGeometry> geo;
                HRESULT r = buildGeometry(&geo, true);
                if (FAILED(r)) { hrCheck(r, "StrokeGeometry build"); break; }
                ComPtr<ID2D1SolidColorBrush> brush;
                r = rt->CreateSolidColorBrush(D2D1_COLOR_F{rr, gg, bb, a}, &brush);
                if (FAILED(r)) { hrCheck(r, "CreateBrush stroke"); break; }
                rt->SetTransform(toD2D(m));
                rt->DrawGeometry(geo.Get(), brush.Get(), lw, strokeStyle(cap, join));
                totalSegs += lastSegs; drawOps++;
                break;
            }
            case 16: { // OP_IMAGE
                int idx = (int)c[i++];
                float dx = (float)c[i++], dy = (float)c[i++], dw = (float)c[i++], dh = (float)c[i++];
                if (idx < 0 || idx >= (int)sink.images.size()) break;
                const auto& img = sink.images[idx];
                D2D1_BITMAP_PROPERTIES bp{};
                bp.pixelFormat.format = DXGI_FORMAT_B8G8R8A8_UNORM;
                bp.pixelFormat.alphaMode = D2D1_ALPHA_MODE_PREMULTIPLIED;
                ComPtr<ID2D1Bitmap> bmp;
                HRESULT r = rt->CreateBitmap(D2D1_SIZE_U{(UINT32)img.w, (UINT32)img.h}, img.pixels.data(),
                                             (UINT32)img.w * 4, &bp, &bmp);
                if (FAILED(r)) { hrCheck(r, "CreateBitmap image"); break; }
                rt->SetTransform(toD2D(m));
                rt->DrawBitmap(bmp.Get(), D2D1_RECT_F{dx, dy, dx + dw, dy + dh}, 1.0f,
                               D2D1_BITMAP_INTERPOLATION_MODE_LINEAR);
                drawOps++;
                break;
            }
            case 17: { // OP_CLIP
                int evenodd = (int)c[i++];
                if (path.empty()) break;
                ComPtr<ID2D1PathGeometry> geo;
                HRESULT r = buildGeometry(&geo, evenodd == 0);
                if (FAILED(r)) { hrCheck(r, "ClipGeometry build"); break; }
                ComPtr<ID2D1Layer> layer;
                r = rt->CreateLayer(nullptr, &layer);
                if (FAILED(r)) break;
                D2D1_LAYER_PARAMETERS lp{};
                lp.contentBounds = D2D1_RECT_F{-1e7f, -1e7f, 1e7f, 1e7f};
                lp.geometricMask = geo.Get();
                lp.maskAntialiasMode = D2D1_ANTIALIAS_MODE_PER_PRIMITIVE;
                lp.maskTransform = toD2D(m);
                lp.opacity = 1.0f;
                lp.opacityBrush = nullptr;
                rt->SetTransform(toD2D(Mat{}));
                rt->PushLayer(&lp, layer.Get());
                layers.push_back({layer});
                break;
            }
            case 18: { // OP_RECT solid
                uint32_t argb = (uint32_t)c[i++]; float alphaMul = (float)c[i++];
                float x = (float)c[i++], y = (float)c[i++], w = (float)c[i++], h = (float)c[i++];
                float a = ((argb >> 24) & 255) / 255.0f * alphaMul;
                if (a <= 0) break;
                ComPtr<ID2D1SolidColorBrush> brush;
                rt->CreateSolidColorBrush(D2D1_COLOR_F{((argb >> 16) & 255) / 255.0f, ((argb >> 8) & 255) / 255.0f,
                                                       (argb & 255) / 255.0f, a}, &brush);
                rt->SetTransform(toD2D(m));
                rt->FillRectangle(D2D1_RECT_F{x, y, x + w, y + h}, brush.Get());
                drawOps++;
                break;
            }
            case 19: { // OP_RECT_LINEAR
                uint32_t argb = (uint32_t)c[i++]; float alphaMul = (float)c[i++];
                float x = (float)c[i++], y = (float)c[i++], w = (float)c[i++], h = (float)c[i++];
                float x0 = (float)c[i++], y0 = (float)c[i++], x1 = (float)c[i++], y1 = (float)c[i++];
                int ns = (int)c[i++];
                std::vector<D2D1_GRADIENT_STOP> gs; makeStops(gs, c + i, ns, alphaMul); i += ns * 2;
                ComPtr<ID2D1GradientStopCollection> stops;
                hrCheck(rt->CreateGradientStopCollection(gs.data(), (UINT32)gs.size(), &stops), "Linear stops");
                D2D1_LINEAR_GRADIENT_BRUSH_PROPERTIES gp{ D2D1_POINT_2F{x0, y0}, D2D1_POINT_2F{x1, y1} };
                ComPtr<ID2D1LinearGradientBrush> brush;
                hrCheck(rt->CreateLinearGradientBrush(gp, stops.Get(), &brush), "Linear brush");
                rt->SetTransform(toD2D(m));
                rt->FillRectangle(D2D1_RECT_F{x, y, x + w, y + h}, brush.Get());
                drawOps++;
                break;
            }
            case 20: { // OP_RECT_RADIAL
                uint32_t argb = (uint32_t)c[i++]; float alphaMul = (float)c[i++];
                float x = (float)c[i++], y = (float)c[i++], w = (float)c[i++], h = (float)c[i++];
                float cx = (float)c[i++], cy = (float)c[i++], r0 = (float)c[i++], r1 = (float)c[i++];
                int ns = (int)c[i++];
                std::vector<D2D1_GRADIENT_STOP> gs; makeStops(gs, c + i, ns, alphaMul); i += ns * 2;
                if (r1 > 0.0001f && r0 > 0.0f) {
                    float off = std::min(0.99f, r0 / r1);
                    for (int k = 0; k < ns; k++) gs[k].position = gs[k].position * (1.0f - off) + off;
                }
                ComPtr<ID2D1GradientStopCollection> stops;
                hrCheck(rt->CreateGradientStopCollection(gs.data(), (UINT32)gs.size(), &stops), "Radial stops");
                D2D1_RADIAL_GRADIENT_BRUSH_PROPERTIES gp{ D2D1_POINT_2F{cx, cy}, D2D1_POINT_2F{0, 0}, r1, r1 };
                ComPtr<ID2D1RadialGradientBrush> brush;
                hrCheck(rt->CreateRadialGradientBrush(gp, stops.Get(), &brush), "Radial brush");
                rt->SetTransform(toD2D(m));
                rt->FillRectangle(D2D1_RECT_F{x, y, x + w, y + h}, brush.Get());
                drawOps++;
                break;
            }
            default: std::fprintf(stderr, "unknown op %d at %zu\n", op, i - 1); std::exit(1);
            }
        }
        while (!layers.empty()) { rt->PopLayer(); layers.pop_back(); }
        lastSegs = totalSegs;
        HRESULT hr = rt->EndDraw();
        if (FAILED(hr)) hrCheck(hr, "EndDraw");
    }
    bool present(HWND hwnd, int x, int y) {
        POINT dst{x, y}, src{0, 0}; SIZE sz{w, h};
        BLENDFUNCTION bf{AC_SRC_OVER, 0, 255, AC_SRC_ALPHA};
        return UpdateLayeredWindow(hwnd, nullptr, &dst, &sz, dc, &src, 0, &bf, ULW_ALPHA) != FALSE;
    }
    bool savePng(const char* outPath) {
        std::vector<uint8_t> bgra((size_t)w * h * 4);
        const uint8_t* src = static_cast<const uint8_t*>(bits);
        for (size_t i = 0; i < (size_t)w * h; i++) {
            uint8_t b = src[i*4], g = src[i*4+1], r = src[i*4+2], a = src[i*4+3];
            if (a == 0) { bgra[i*4]=bgra[i*4+1]=bgra[i*4+2]=bgra[i*4+3]=0; continue; }
            bgra[i*4] = (uint8_t)std::min(255, (b*255 + a/2)/a);
            bgra[i*4+1] = (uint8_t)std::min(255, (g*255 + a/2)/a);
            bgra[i*4+2] = (uint8_t)std::min(255, (r*255 + a/2)/a);
            bgra[i*4+3] = a;
        }
        ComPtr<IWICImagingFactory> wic;
        HRESULT hr = CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&wic));
        if (FAILED(hr)) return false;
        ComPtr<IWICStream> stream;
        if (FAILED(wic->CreateStream(&stream))) return false;
        std::wstring wp = utf8ToWide(outPath);
        if (FAILED(stream->InitializeFromFilename(wp.c_str(), GENERIC_WRITE))) return false;
        ComPtr<IWICBitmapEncoder> enc;
        if (FAILED(wic->CreateEncoder(GUID_ContainerFormatPng, nullptr, &enc))) return false;
        if (FAILED(enc->Initialize(stream.Get(), WICBitmapEncoderNoCache))) return false;
        ComPtr<IWICBitmapFrameEncode> frame;
        if (FAILED(enc->CreateNewFrame(&frame, nullptr))) return false;
        if (FAILED(frame->Initialize(nullptr))) return false;
        if (FAILED(frame->SetSize(w, h))) return false;
        WICPixelFormatGUID fmt = GUID_WICPixelFormat32bppBGRA;
        if (FAILED(frame->SetPixelFormat(&fmt))) return false;
        if (FAILED(frame->WritePixels(h, w * 4, (UINT)bgra.size(), bgra.data()))) return false;
        if (FAILED(frame->Commit())) return false;
        if (FAILED(enc->Commit())) return false;
        return true;
    }
    void shutdown() {
        if (dc && oldBmp) { SelectObject(dc, oldBmp); oldBmp = nullptr; }
        if (dib) { DeleteObject(dib); dib = nullptr; }
        if (dc) { DeleteDC(dc); dc = nullptr; }
        rt.Reset();
        for (auto& row : strokeStyles) for (auto& s : row) s.Reset();
        factory.Reset();
    }
};

static const struct { const char* key; int dirs; int count; } CLIPS[] = {
    {"walk", 16, 24}, {"run", 16, 20}, {"idle", 16, 6}, {"stretch", 16, 8},
    {"pawLeft", 8, 15}, {"pawRight", 8, 15}, {"pawBoth", 8, 18},
    {"sit", 1, 18}, {"lieDown", 1, 40}, {"sleep", 1, 36}, {"wake", 1, 26},
    {"roll", 1, 26}, {"spinFall", 1, 74}, {"purr360", 1, 56}, {"meow", 1, 28}
};
static const int NCLIPS = (int)(sizeof(CLIPS) / sizeof(CLIPS[0]));

static double nowSec() {
    static LARGE_INTEGER freq{};
    if (!freq.QuadPart) QueryPerformanceFrequency(&freq);
    LARGE_INTEGER t; QueryPerformanceCounter(&t);
    return double(t.QuadPart) / double(freq.QuadPart);
}
static double fileTimeSec(const FILETIME& ft) {
    ULARGE_INTEGER u; u.LowPart = ft.dwLowDateTime; u.HighPart = ft.dwHighDateTime;
    return double(u.QuadPart) / 1e7;
}
static HWND makeHiddenLayered(int w, int h) {
    WNDCLASSW wc{};
    wc.lpfnWndProc = DefWindowProcW; wc.hInstance = GetModuleHandleW(nullptr);
    wc.lpszClassName = L"CCNativeRigWindow";
    RegisterClassW(&wc);
    HWND hwnd = CreateWindowExW(WS_EX_LAYERED | WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
                                wc.lpszClassName, L"CCNativeRig", WS_POPUP, 40, 40, w, h,
                                nullptr, nullptr, wc.hInstance, nullptr);
    if (hwnd) ShowWindow(hwnd, SW_SHOWNOACTIVATE);
    return hwnd;
}

static void renderOne(RigEngine& eng, DrawSink& sink, const char* clip, double yaw, int f, int count, double scale, double ox, double oy, const char* styleCoat = nullptr) {
    Pose p = makeFramePose(clip, f, count, yaw, styleCoat);
    sink.reset(ox, oy, scale);
    eng.draw(sink, p, scale);
}

int main(int argc, char** argv) {
    CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    int rc = 0;
    RigEngine eng;
    DrawSink sink;
    const char* skinKey = "black";
    for (int i = 1; i < argc; i++) {
        if (!std::strcmp(argv[i], "--skin") && i + 1 < argc) skinKey = argv[++i];
    }
    if (argc >= 2 && !std::strcmp(argv[1], "--list-skins")) {
        const ccgen::SkinDef* skins = ccgen::allSkins();
        for (int i = 0; i < ccgen::kSkinCount; i++) {
            const ccgen::SkinDef& s = skins[i];
            std::printf("%-10s renderable=%d scale=%.2f hooks=0x%02X family=%-16s title=%s\n",
                        s.key, cc::skinRenderable(s) ? 1 : 0, s.animalScale, s.jsHooks, s.family, s.title);
        }
        CoUninitialize();
        return 0;
    }
    const ccgen::SkinDef* activeSkin = cc::findSkin(skinKey);
    if (!activeSkin) { std::fprintf(stderr, "unknown skin: %s\n", skinKey); return 2; }
    const char* styleName = std::strcmp(activeSkin->family, "canine_upstream") == 0 ? "retriever" : activeSkin->coat;
    if (!cc::skinRenderable(*activeSkin)) {
        std::fprintf(stderr, "skin %s (%s, hooks=0x%02X) is not renderable natively yet\n", activeSkin->key, activeSkin->family, activeSkin->jsHooks);
        return 3;
    }
    eng.setSpec(activeSkin->spec, cc::hooksForSkin(*activeSkin));
    const double skinScale = activeSkin->spec.scale > 0 ? activeSkin->spec.scale : 1.0;
    if (argc >= 5 && !std::strcmp(argv[1], "--dump-sk")) {
        renderOne(eng, sink, argv[2], 0, std::atoi(argv[3]), std::atoi(argv[4]), 2.0, 300, 300, styleName);
        std::printf("grid FA=%d pA=%d uq=%.4f mq=%.3f qV=%.3f Z=%d segs=%zu\n", eng.FA, eng.pA, eng.uq, eng.mq, eng.qV, eng.Z, eng.segs.size());
        {
            float mn=1e9,mx=-1e9; int neg=0,pos=0;
            for (int ii=0; ii<eng.FA*eng.pA; ii++){ float v=eng.xA[ii]; mn=std::min(mn,v); mx=std::max(mx,v); if(v<0)neg++; else pos++; }
            std::printf("xA min=%.2f max=%.2f neg=%d pos=%d\n", mn,mx,neg,pos);
        }
        {
            std::vector<RigEngine::Poly> polys;
            eng.zq(eng.xA, eng.spec.outline, 6, polys);
            std::printf("sticker contours=%zu\n", polys.size());
            for (size_t pi = 0; pi < polys.size() && pi < 8; pi++) {
                double x0=1e9,x1=-1e9,y0=1e9,y1=-1e9;
                for (size_t j=0;j+1<polys[pi].size();j+=2){x0=std::min(x0,polys[pi][j]);x1=std::max(x1,polys[pi][j]);y0=std::min(y0,polys[pi][j+1]);y1=std::max(y1,polys[pi][j+1]);}
                std::printf("  spoly%zu n=%zu x[%.1f,%.1f] y[%.1f,%.1f]\n", pi, polys[pi].size()/2, x0,x1,y0,y1);
            }
        }
        {
            std::vector<RigEngine::Poly> polys;
            eng.zq(eng.xA, 0, 1, polys);
            std::printf("base contours=%zu\n", polys.size());
            for (size_t pi = 0; pi < polys.size() && pi < 8; pi++) {
                double x0=1e9,x1=-1e9,y0=1e9,y1=-1e9;
                for (size_t j=0;j+1<polys[pi].size();j+=2){x0=std::min(x0,polys[pi][j]);x1=std::max(x1,polys[pi][j]);y0=std::min(y0,polys[pi][j+1]);y1=std::max(y1,polys[pi][j+1]);}
                std::printf("  poly%zu n=%zu x[%.1f,%.1f] y[%.1f,%.1f]\n", pi, polys[pi].size()/2, x0,x1,y0,y1);
            }
        }
        std::printf("head %.6f %.6f %.6f\n", eng.sk.head.x, eng.sk.head.y, eng.sk.head.z);
        std::printf("earL base %.4f %.4f %.4f tip %.4f %.4f %.4f\n", eng.sk.earL.base.x, eng.sk.earL.base.y, eng.sk.earL.base.z, eng.sk.earL.tip.x, eng.sk.earL.tip.y, eng.sk.earL.tip.z);
        std::printf("earR base %.4f %.4f %.4f tip %.4f %.4f %.4f\n", eng.sk.earR.base.x, eng.sk.earR.base.y, eng.sk.earR.base.z, eng.sk.earR.tip.x, eng.sk.earR.tip.y, eng.sk.earR.tip.z);
        std::printf("chest %.4f %.4f %.4f pelvis %.4f %.4f %.4f\n", eng.sk.chest.x, eng.sk.chest.y, eng.sk.chest.z, eng.sk.pelvis.x, eng.sk.pelvis.y, eng.sk.pelvis.z);
        for (int i = 0; i <= 12; i++) {
            const auto& v = eng.sk.tail[i];
            std::printf("tail%d %.6f %.6f %.6f\n", i, v.x, v.y, v.z);
        }
        CoUninitialize();
        return 0;
    }
    if (argc >= 5 && !std::strcmp(argv[1], "--dump-pose")) {
        Pose p = makeFramePose(argv[2], std::atoi(argv[3]), std::atoi(argv[4]), 0, styleName);
        std::printf("tail lift=%.9f side=%.9f curlUp=%.9f curlSide=%.9f wave=%.9f phase=%.9f ground=%.3f\n",
            p.tail.lift, p.tail.side, p.tail.curlUp, p.tail.curlSide, p.tail.wave, p.tail.phase, p.tail.ground);
        std::printf("head x=%.9f y=%.9f z=%.9f pitch=%.9f yaw=%.9f roll=%.9f\n",
            p.head.x, p.head.y, p.head.z, p.head.pitch, p.head.yaw, p.head.roll);
        std::printf("mouth open=%.9f earR splay=%.9f pitch=%.9f earL splay=%.9f pitch=%.9f\n", p.mouth.open, p.earR.splay, p.earR.pitch, p.earL.splay, p.earL.pitch);
        std::printf("pelvis x=%.9f y=%.9f z=%.9f roll=%.9f chest x=%.9f y=%.9f z=%.9f roll=%.9f\n",
            p.pelvis.x, p.pelvis.y, p.pelvis.z, p.pelvis.roll, p.chest.x, p.chest.y, p.chest.z, p.chest.roll);
        std::printf("root x=%.9f y=%.9f z=%.9f yaw=%.9f pitch=%.9f roll=%.9f pivotY=%.9f squash=%.9f\n",
            p.root.x, p.root.y, p.root.z, p.root.yaw, p.root.pitch, p.root.roll, p.root.pivotY, p.root.squash);
        std::printf("eyes open=%.9f happy=%.9f shadow alpha=%.6f scale=%.9f fx meow=%.6f loud=%.6f purr=%.6f zzz=%.6f phase=%.6f\n",
            p.eyes.open, p.eyes.happy, p.shadow.alpha, p.shadow.scale, p.fx.meow, p.fx.loud, p.fx.purr, p.fx.zzz, p.fx.phase);
        std::printf("legs FL %.6f %.6f %.6f %.4f FR %.6f %.6f %.6f %.4f BL %.6f %.6f %.6f %.4f BR %.6f %.6f %.6f %.4f\n",
            p.legFL.x, p.legFL.y, p.legFL.z, p.legFL.curl, p.legFR.x, p.legFR.y, p.legFR.z, p.legFR.curl,
            p.legBL.x, p.legBL.y, p.legBL.z, p.legBL.curl, p.legBR.x, p.legBR.y, p.legBR.z, p.legBR.curl);
        CoUninitialize();
        return 0;
    }
    if (argc >= 2 && !std::strcmp(argv[1], "bench")) {
        int seconds = argc >= 3 ? std::atoi(argv[2]) : 10;
        const int W = 240, H = 216;
        const double scale = 1.25 * skinScale, ox = 120.0, oy = 150.0;
        Renderer rnd;
        if (!rnd.init(W, H)) { std::fprintf(stderr, "renderer init failed\n"); return 1; }
        HWND hwnd = makeHiddenLayered(W, H);
        int clipIdx = 0, f = 0, d = 0;
        auto step = [&](double& cppMs, double& d2dMs, double& updMs, size_t& cmds, bool presentNow) -> bool {
            const auto& cl = CLIPS[clipIdx];
            double yaw = cl.dirs == 1 ? -PI_ / 4 : TAU_ * d / cl.dirs;
            double t0 = nowSec();
            renderOne(eng, sink, cl.key, yaw, f, cl.count, scale, ox, oy, styleName);
            double t1 = nowSec();
            rnd.render(sink);
            double t2 = nowSec();
            if (presentNow && !rnd.present(hwnd, 40, 40)) return false;
            double t3 = nowSec();
            cppMs += (t1 - t0) * 1000.0; d2dMs += (t2 - t1) * 1000.0; updMs += (t3 - t2) * 1000.0;
            cmds += sink.buf.size();
            f++; d = (d + 1) % std::max(1, cl.dirs);
            if (f >= cl.count) { f = 0; clipIdx = (clipIdx + 1) % NCLIPS; }
            return true;
        };
        double wc = 0, wd = 0, wu = 0; size_t wcmd = 0;
        for (int i = 0; i < 48; i++) if (!step(wc, wd, wu, wcmd, true)) return 1;
        timeBeginPeriod(1);
        const double period = 1.0 / 60.0;
        FILETIME c0, e0, k0, u0, c1, e1, k1, u1;
        GetProcessTimes(GetCurrentProcess(), &c0, &e0, &k0, &u0);
        double cpu0 = fileTimeSec(k0) + fileTimeSec(u0);
        double first = 0, next = nowSec(), prevStart = 0;
        double sumC = 0, sumD = 0, sumU = 0, minInt = 1e9, maxInt = 0, sumInt = 0;
        size_t sumCmd = 0; uint64_t frames = 0;
        double startWait = nowSec();
        while (true) {
            double now = nowSec();
            if (first > 0 && now >= first + seconds) break;
            double rem = next - now;
            if (rem > 0.0003) { if (rem > 0.0022) Sleep(1); else SwitchToThread(); continue; }
            double t0 = nowSec();
            if (first == 0) first = t0;
            if (!step(sumC, sumD, sumU, sumCmd, true)) return 1;
            double t1 = nowSec();
            if (frames > 0) {
                double iv = (t0 - prevStart) * 1000.0;
                minInt = std::min(minInt, iv); maxInt = std::max(maxInt, iv); sumInt += iv;
            }
            prevStart = t0; frames++; next += period;
            if (next < t0 + 0.0005) next = t0 + period;
        }
        double span = nowSec() - first;
        GetProcessTimes(GetCurrentProcess(), &c1, &e1, &k1, &u1);
        double cpu = fileTimeSec(k1) + fileTimeSec(u1) - cpu0;
        timeEndPeriod(1);
        PROCESS_MEMORY_COUNTERS_EX pmc{};
        pmc.cb = sizeof(pmc);
        GetProcessMemoryInfo(GetCurrentProcess(), reinterpret_cast<PROCESS_MEMORY_COUNTERS*>(&pmc), sizeof(pmc));
        double fps = frames / span;
        double cpuPct = 100.0 * cpu / span;
        double avgInt = frames > 1 ? sumInt / (frames - 1) : 0;
        double wall = nowSec() - startWait;
        std::printf("bench seconds=%.2f frames=%llu fps=%.2f cpu_one_core=%.2f%% private_mib=%.2f working_set_mib=%.2f\n",
                    span, (unsigned long long)frames, fps, cpuPct, pmc.PrivateUsage / 1048576.0, pmc.WorkingSetSize / 1048576.0);
        std::printf("timing_ms native=%.3f d2d=%.3f present=%.3f total_render=%.3f interval_avg=%.3f min=%.3f max=%.3f cmd_values=%.0f\n",
                    sumC / frames, sumD / frames, sumU / frames, (sumC + sumD + sumU) / frames,
                    avgInt, minInt, maxInt, double(sumCmd) / frames);
        (void)wall;
        DestroyWindow(hwnd);
        rnd.shutdown();
    } else if (argc >= 8 && !std::strcmp(argv[1], "render")) {
        const char* out = argv[2];
        const char* clip = argv[3];
        int yawIdx = std::atoi(argv[4]), dirs = std::atoi(argv[5]);
        int f = std::atoi(argv[6]), count = std::atoi(argv[7]);
        int size = argc >= 9 ? std::atoi(argv[8]) : 600;
        double scale = argc >= 10 ? std::atof(argv[9]) : 2.0;
        double yaw = dirs == 1 ? -PI_ / 4 : TAU_ * yawIdx / dirs;
        Renderer rnd;
        if (!rnd.init(size, size)) { std::fprintf(stderr, "renderer init failed\n"); return 1; }
        renderOne(eng, sink, clip, yaw, f, count, scale * skinScale, size * 0.5, size * 0.5, styleName);
        rnd.render(sink);
        if (!rnd.savePng(out)) { std::fprintf(stderr, "savePng failed\n"); rc = 1; }
        else {
            std::printf("rendered %s clip=%s yawIdx=%d frame=%d cmds=%zu segs=%zu\n", out, clip, yawIdx, f, sink.buf.size(), rnd.lastSegs);
        }
        rnd.shutdown();
    } else {
        std::fprintf(stderr, "usage: rig_test render <out.png> <clip> <yawIdx> <dirs> <frame> <count> [size] [scale]\n"
                             "       rig_test bench [seconds]\n");
        rc = 2;
    }
    CoUninitialize();
    return rc;
}




