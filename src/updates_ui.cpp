#include "app.h"

void App::checkForUpdates(){
        if(benchmark||!updatesEnabled||updateChecking.exchange(true))return;
        HWND target=control;
        std::thread([target]{
            std::wstring current=updates::executableVersion();
            auto* result=new updates::CheckResult(updates::fetchLatestRelease(current));
            if(!PostMessageW(target,kUpdateDoneMessage,0,reinterpret_cast<LPARAM>(result)))
                delete result;
        }).detach();
    }

void App::scheduleUpdates(){
        if(benchmark||!updatesEnabled)return;
        SetTimer(control,kUpdateTimerId,kUpdateCheckIntervalMs,nullptr);
        checkForUpdates();
    }

void App::openUpdateWindow(const updates::CheckResult* prefetched){
        if(benchmark)return;
        if(!updateWin)updateWin=std::make_unique<updater::Dialog>();
        if(updateWin->isOpen()){
            SetForegroundWindow(updateWin->hwnd());
            return;
        }
        updateWin->show(dialog?dialog:control,prefetched,control);
    }

void App::showUpdateDialog(const updates::CheckResult& result){
        if(updateDialogOpen||!updatesEnabled)return;
        updateDialogOpen=true;
        wchar_t content[600]{};
        swprintf_s(content,
            tr(L"当前版本为 %ls，新版本 %ls 已发布。选择「立即更新」将在应用内下载并校验安装包，完成后自动重启；选择「稍后提醒」将在 24 小时后再次检查。",
               L"You are using %ls. %ls has been released. Choose Update Now to download and verify the package in the app and restart automatically, or Remind Me Later to check again in 24 hours."),
            result.current.c_str(),result.tag.c_str());
        TASKDIALOG_BUTTON buttons[]={
            {1001,tr(L"立即更新",L"Update Now")},
            {1002,tr(L"稍后提醒",L"Remind Me Later")}
        };
        TASKDIALOGCONFIG config{};
        config.cbSize=sizeof(config);
        config.hwndParent=dialog?dialog:control;
        config.dwFlags=TDF_ALLOW_DIALOG_CANCELLATION;
        config.pszWindowTitle=tr(L"猫猫光标",L"CatCursor");
        config.pszMainIcon=TD_INFORMATION_ICON;
        config.pszMainInstruction=tr(L"猫猫光标有新版本",L"CatCursor Update Available");
        config.pszContent=content;
        config.pButtons=buttons;
        config.cButtons=2;
        config.nDefaultButton=1001;
        int clicked=0;
        HRESULT hr=TaskDialogIndirect(&config,nullptr,nullptr,&clicked);
        if(SUCCEEDED(hr)&&clicked==1001){
            updates::CheckResult prefetched=result;
            if(control)SetTimer(control,kUpdateTimerId,kUpdateCheckIntervalMs,nullptr);
            updateDialogOpen=false;
            openUpdateWindow(&prefetched);
            return;
        }else if(FAILED(hr)){
            int answer=MessageBoxW(dialog?dialog:control,content,
                tr(L"猫猫光标有新版本",L"CatCursor Update Available"),
                MB_YESNO|MB_ICONINFORMATION);
            if(answer==IDYES){
                updates::CheckResult prefetched=result;
                if(control)SetTimer(control,kUpdateTimerId,kUpdateCheckIntervalMs,nullptr);
                updateDialogOpen=false;
                openUpdateWindow(&prefetched);
                return;
            }
        }
        if(control&&updatesEnabled)SetTimer(control,kUpdateTimerId,kUpdateCheckIntervalMs,nullptr);
        updateDialogOpen=false;
    }

void App::onUpdateResult(updates::CheckResult* raw){
        std::unique_ptr<updates::CheckResult> result(raw);
        updateChecking=false;
        if(!result||!result->ok||!result->newer||benchmark||!updatesEnabled||quiet)return;
        showUpdateDialog(*result);
    }
