#include "app.h"

double App::spriteScale() const { return pet.dpi*pet.size/200.0; }
    uint64_t App::targetKey(int coat,double scale) {
    return (uint64_t(uint32_t(coat))<<32)|uint32_t(std::llround(scale*10000.0));
}

void App::bakeThreadProc(HWND control,BakeJob* job) {
        HRESULT co=CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED);
        SetThreadPriority(GetCurrentThread(),THREAD_PRIORITY_BELOW_NORMAL);
        bool ok=false;
        try{
            SpriteSupply worker;
            worker.init(true);
            worker.setWriteDisk(true);
            worker.setRetain(false);
            const double scale=job->scale;
            for(int id:job->ids){
                if(job->cancel.load(std::memory_order_relaxed)) break;
                worker.sprite(id,scale);
                job->done.fetch_add(1,std::memory_order_relaxed);
                if(worker.writeFailureCount()>0) break;
            }
            ok=!job->cancel.load() && worker.writeFailureCount()==0 &&
               job->done.load()==int(job->ids.size());
        }catch(const std::exception& e){
            ccLog(L"bake worker exception: %hs",e.what());
        }catch(...){ ccLog(L"bake worker exception"); }
        job->ok.store(ok);
        if(SUCCEEDED(co))CoUninitialize();
        if(control)PostMessageW(control,kBakeDoneMessage,WPARAM(job->generation),0);
    }

std::wstring App::bakeHint() const {
        if(bake){
            int total=bake->total,done=bake->done.load();
            wchar_t buf[64];
            swprintf_s(buf,tr(L"本地烘焙 %d%%",L"Local baking %d%%"),
                total>0?done*100/total:0);
            return buf;
        }
        return tr(L"更改即时生效并自动保存",L"Changes apply instantly and are saved automatically");
    }

void App::removeStaging() {
        std::wstring dir=pet.supply.diskDirectory();
        if(dir.empty())return;
        std::wstring staging=dir+L"staging\\";
        WIN32_FIND_DATAW fd{};
        HANDLE h=FindFirstFileW((staging+L"*").c_str(),&fd);
        if(h!=INVALID_HANDLE_VALUE){
            do{
                if(fd.cFileName[0]==L'.'&&(!fd.cFileName[1]||(fd.cFileName[1]==L'.'&&!fd.cFileName[2])))continue;
                if(!(fd.dwFileAttributes&FILE_ATTRIBUTE_DIRECTORY))
                    DeleteFileW((staging+fd.cFileName).c_str());
            }while(FindNextFileW(h,&fd));
            FindClose(h);
        }
        RemoveDirectoryW((dir+L"staging").c_str());
    }

void App::cancelBake() {
        if(!bake)return;
        bake->cancel.store(true);
        if(bake->thread.joinable())bake->thread.join();
        bake.reset();
    }

void App::startBake(int coat,double scale,uint64_t key) {
        cancelBake();
        auto job=std::make_shared<BakeJob>();
        job->coat=coat;job->scale=scale;job->key=key;
        job->generation=++bakeGeneration;
        job->ids=SpriteSupply::frameIds(coat);
        job->total=int(job->ids.size());
        HWND w=control;BakeJob* raw=job.get();
        bake=job;
        bake->thread=std::thread([w,raw]{ bakeThreadProc(w,raw); });
        ccLog(L"bake start coat=%d scale=%.4f frames=%d",coat,scale,job->total);
    }

bool App::finalizeBake() {
        std::wstring dir=pet.supply.diskDirectory();
        if(dir.empty())return false;
        std::wstring staging=dir+L"staging\\";
        pet.supply.closeDiskFiles();
        std::vector<std::wstring> keep;
        bool ok=true;
        WIN32_FIND_DATAW fd{};
        HANDLE h=FindFirstFileW((staging+L"*.bin").c_str(),&fd);
        if(h!=INVALID_HANDLE_VALUE){
            do{
                std::wstring name=fd.cFileName;
                if(MoveFileExW((staging+name).c_str(),(dir+name).c_str(),
                               MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH)){
                    keep.push_back(name);
                }else{
                    ccLog(L"bake move failed name=%ls err=%lu",name.c_str(),GetLastError());
                    ok=false;
                }
            }while(FindNextFileW(h,&fd));
            FindClose(h);
        }else ok=false;
        if(!ok||keep.size()<2)return false;
        pet.supply.pruneDisk(keep);
        removeStaging();
        return true;
    }

void App::finishBake(uint64_t generation) {
        if(!bake||bake->generation!=generation)return;
        if(bake->thread.joinable())bake->thread.join();
        const int coat=bake->coat;const double scale=bake->scale;const uint64_t key=bake->key;
        const bool ok=bake->ok.load();
        bake.reset();
        if(!baked){ removeStaging(); return; }
        const double cur=spriteScale();
        if(coat!=pet.coat||targetKey(coat,scale)!=targetKey(pet.coat,cur)){
            removeStaging();
            return;
        }
        if(!ok){
            bakeFailedKey=key;
            ccLog(L"bake failed coat=%d scale=%.4f",coat,scale);
        }else if(finalizeBake()){
            bakeReadyKey=key;
            pet.supply.reloadBaked();
            dirty=true;
            ccLog(L"bake ready coat=%d scale=%.4f",coat,scale);
        }else{
            bakeFailedKey=key;
            ccLog(L"bake finalize failed coat=%d scale=%.4f",coat,scale);
        }
        refreshSettings();
    }

void App::ensureBake() {
        if(benchmark)return;
        if(!baked){ cancelBake(); bakeReadyKey=0; return; }
        if(paused||quiet||!pet.screen)return;
        const double scale=spriteScale();
        const uint64_t key=targetKey(pet.coat,scale);
        if(bake&&bake->key==key&&!bake->cancel)return;
        if(bake){ cancelBake(); bakeReadyKey=0; }
        if(key==bakeReadyKey||key==bakeFailedKey)return;
        if(pet.supply.hasBakedSet(pet.coat,scale)){
            bakeReadyKey=key;
            pet.supply.reloadBaked();
            dirty=true;
            ccLog(L"bake reuse coat=%d scale=%.4f",pet.coat,scale);
            return;
        }
        startBake(pet.coat,scale,key);
    }

void App::onBakeTargetChanged() {
        if(!baked){
            // Realtime frames are keyed by coat/scale; drop frames that can no
            // longer match so the old coat or size does not sit in the LRU.
            pet.supply.clearMemory();
            return;
        }
        cancelBake();
        bakeReadyKey=0;bakeFailedKey=0;
        pet.supply.clearMemory();
        ensureBake();
        refreshSettings();
    }

void App::setBaked(bool on) {
        if(baked==on)return;
        baked=on;
        bakeFailedKey=0;bakeReadyKey=0;
        if(!on){ cancelBake(); removeStaging(); }
        pet.supply.setBakedMode(on);
        dirty=true;
        if(on)ensureBake();
        refreshSettings();
    }
