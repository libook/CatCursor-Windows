#include "app.h"

bool App::startupOn() const {
    const std::wstring target=install::shortcutTarget();
    if(!target.empty()&&install::exists(target)&&install::productAt(target).recognized)return true;
    return install::legacyRunPointsToUs();
}

void App::toggleStartup(HWND owner){
    if(startupOn()){
        install::removeShortcut();
        if(install::legacyRunExists())install::removeLegacyRun();
        return;
    }
    if(install::legacyRunPointsToUs()){
        const std::wstring message=tr(
            L"检测到旧版本写入的开机启动项（注册表 Run）。是否迁移到安装目录方式？\r\n迁移后旧启动项会被删除。",
            L"An older version left a registry Run startup entry. Migrate to the install-directory shortcut?\r\nThe old entry will be removed.");
        if(MessageBoxW(owner,message.c_str(),tr(L"猫猫光标",L"CatCursor"),MB_YESNO|MB_ICONQUESTION)!=IDYES)return;
    }
    const std::wstring exe=install::modulePath();
    const std::wstring record=install::remembered();
    std::wstring suggested=record.empty()?install::knownFolder(FOLDERID_UserProgramFiles):install::folderOf(record);
    if(suggested.empty())suggested=install::folderOf(exe);
    std::wstring target;
    if(!record.empty()&&install::samePath(record,exe)&&install::productAt(exe).recognized){
        target=exe;
    }else{
        const std::wstring folder=install::chooseDirectory(owner,
            tr(L"选择安装目录（程序会被复制到这里）",L"Choose install folder (the program will be copied here)"),
            english,suggested);
        if(folder.empty())return;
        const std::wstring destination=install::join(folder,L"CatCursor.exe");
        if(install::samePath(destination,exe)){
            target=exe;
        }else{
            if(install::exists(destination)){
                const auto existing=install::productAt(destination);
                if(!existing.recognized){
                    MessageBoxW(owner,tr(L"这个文件夹已有同名文件，请选择其他位置。",
                        L"That folder already contains a file with the same name. Choose another folder."),
                        tr(L"猫猫光标",L"CatCursor"),MB_OK|MB_ICONWARNING);
                    return;
                }
                const auto self=install::productAt(exe);
                if(self.recognized&&!install::versionLess(existing.version,self.version)&&
                   !install::versionEqual(existing.version,self.version)){
                    MessageBoxW(owner,tr(L"这个文件夹已有更高版本的 CatCursor，请选择其他位置。",
                        L"That folder already has a newer CatCursor. Choose another folder."),
                        tr(L"猫猫光标",L"CatCursor"),MB_OK|MB_ICONWARNING);
                    return;
                }
                const std::wstring message=tr(L"目标文件夹已有 CatCursor.exe（",L"That folder already has CatCursor.exe (")+
                    existing.version+L"）。\r\n"+tr(L"要替换为当前版本吗？",L"Replace it with the current version?");
                if(MessageBoxW(owner,message.c_str(),tr(L"猫猫光标",L"CatCursor"),
                       MB_YESNO|MB_DEFBUTTON2|MB_ICONQUESTION)!=IDYES)return;
            }
            if(!CopyFileW(exe.c_str(),destination.c_str(),FALSE)){
                MessageBoxW(owner,tr(L"无法复制程序到所选目录。",L"Could not copy the program to the chosen folder."),
                    tr(L"猫猫光标",L"CatCursor"),MB_OK|MB_ICONERROR);
                return;
            }
            target=destination;
        }
    }
    if(!install::remember(target)){
        MessageBoxW(owner,tr(L"无法保存安装记录。",L"Could not save the install record."),
            tr(L"猫猫光标",L"CatCursor"),MB_OK|MB_ICONERROR);
        return;
    }
    if(!install::createShortcut(target)){
        MessageBoxW(owner,tr(L"无法创建开机启动快捷方式。",L"Could not create the startup shortcut."),
            tr(L"猫猫光标",L"CatCursor"),MB_OK|MB_ICONERROR);
        return;
    }
    if(install::legacyRunExists())install::removeLegacyRun();
}
