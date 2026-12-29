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

void App::showUpdateDialog(const updates::CheckResult& result){
        if(updateDialogOpen||!updatesEnabled)return;
        updateDialogOpen=true;
        wchar_t content[512]{};
        swprintf_s(content,
            tr(L"当前版本为 %ls，新版本为 %ls。请前往 GitHub 下载适合 Windows 的压缩包。选择「稍后提醒」将在 24 小时后再次检查。",
               L"You are using %ls. %ls is available on GitHub. Choose Remind Me Later to check again in 24 hours."),
            result.current.c_str(),result.tag.c_str());
        TASKDIALOG_BUTTON buttons[]={
            {1001,tr(L"打开发布页",L"Open Release Page")},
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
            ShellExecuteW(nullptr,L"open",result.url.c_str(),nullptr,nullptr,SW_SHOWNORMAL);
        }else if(FAILED(hr)){
            int answer=MessageBoxW(dialog?dialog:control,content,
                tr(L"猫猫光标有新版本",L"CatCursor Update Available"),
                MB_YESNO|MB_ICONINFORMATION);
            if(answer==IDYES)
                ShellExecuteW(nullptr,L"open",result.url.c_str(),nullptr,nullptr,SW_SHOWNORMAL);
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
