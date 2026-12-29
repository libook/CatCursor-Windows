#pragma once
// Install-directory model for "Launch Silently at Login" and in-place updates.
// The installation record is a standalone file (install.txt) next to
// preferences.txt under %LOCALAPPDATA%\CatCursor, shared by portable and
// installed copies.
#include <windows.h>
#include <shlobj.h>
#include <shobjidl.h>
#include <shlwapi.h>
#include <wrl/client.h>
#include <string>
#include <vector>
#include <fstream>
#include "updates.h"

namespace install {
using Microsoft::WRL::ComPtr;

inline std::wstring modulePath(){
    std::wstring path(32768,L'\0');
    const DWORD n=GetModuleFileNameW(nullptr,path.data(),DWORD(path.size()));
    if(!n||n>=path.size())return {};
    path.resize(n);
    return path;
}

inline std::wstring folderOf(const std::wstring& path){
    const auto slash=path.find_last_of(L"\\/");
    return slash==std::wstring::npos?std::wstring{}:path.substr(0,slash==2?3:slash);
}

inline std::wstring fileNameOf(const std::wstring& path){
    const auto slash=path.find_last_of(L"\\/");
    return slash==std::wstring::npos?path:path.substr(slash+1);
}

inline std::wstring join(const std::wstring& folder,const std::wstring& name){
    if(folder.empty()||name.empty())return {};
    return folder+(folder.back()==L'\\'?L"":L"\\")+name;
}

inline std::wstring knownFolder(REFKNOWNFOLDERID id){
    PWSTR folder=nullptr;
    const auto result=SHGetKnownFolderPath(id,0,nullptr,&folder);
    const std::unique_ptr<wchar_t,decltype(&CoTaskMemFree)> path(folder,CoTaskMemFree);
    return SUCCEEDED(result)&&folder?std::wstring(folder):std::wstring{};
}

inline std::wstring localAppData(){
    std::wstring path(32768,L'\0');
    const DWORD size=GetEnvironmentVariableW(L"LOCALAPPDATA",path.data(),DWORD(path.size()));
    if(!size||size>=path.size())return knownFolder(FOLDERID_LocalAppData);
    path.resize(size);
    return path;
}

inline std::wstring storageDir(){ return join(localAppData(),L"CatCursor"); }

inline bool exists(const std::wstring& path){
    return !path.empty()&&GetFileAttributesW(path.c_str())!=INVALID_FILE_ATTRIBUTES;
}

inline bool ensureDirectory(const std::wstring& path){
    if(path.empty())return false;
    if(CreateDirectoryW(path.c_str(),nullptr))return true;
    const auto attributes=GetFileAttributesW(path.c_str());
    return attributes!=INVALID_FILE_ATTRIBUTES&&(attributes&FILE_ATTRIBUTE_DIRECTORY);
}

inline std::wstring resolvedPath(const std::wstring& path){
    HANDLE file=CreateFileW(path.c_str(),0,FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,
        nullptr,OPEN_EXISTING,FILE_FLAG_BACKUP_SEMANTICS,nullptr);
    if(file==INVALID_HANDLE_VALUE)return path;
    const DWORD length=GetFinalPathNameByHandleW(file,nullptr,0,FILE_NAME_NORMALIZED);
    std::wstring result;
    if(length){
        result.assign(length,L'\0');
        const DWORD copied=GetFinalPathNameByHandleW(file,result.data(),length,FILE_NAME_NORMALIZED);
        if(copied&&copied<length)result.resize(copied); else result.clear();
    }
    CloseHandle(file);
    return result.empty()?path:result;
}

inline bool samePath(const std::wstring& first,const std::wstring& second){
    if(first.empty()||second.empty())return false;
    const auto left=resolvedPath(first),right=resolvedPath(second);
    return CompareStringOrdinal(left.c_str(),-1,right.c_str(),-1,TRUE)==CSTR_EQUAL;
}

inline bool within(const std::wstring& path,std::wstring directory){
    if(path.empty()||directory.empty())return false;
    while(directory.size()>3&&(directory.back()==L'\\'||directory.back()==L'/'))directory.pop_back();
    directory=resolvedPath(directory);
    if(directory.back()!=L'\\')directory+=L'\\';
    return path.size()>directory.size()&&
        CompareStringOrdinal(path.c_str(),int(directory.size()),directory.c_str(),int(directory.size()),TRUE)==CSTR_EQUAL;
}

// True when running from a temporary location (archive extract / temp folder):
// that copy is a "portable run" and never overwrites the remembered install.
inline bool temporary(const std::wstring& path){
    const auto actual=resolvedPath(path);
    std::wstring temp(32768,L'\0');
    const DWORD size=GetTempPathW(DWORD(temp.size()),temp.data());
    if(size&&size<temp.size()){
        temp.resize(size);
        if(within(actual,temp)||samePath(path,temp))return true;
    }
    const auto tempFolder=join(localAppData(),L"Temp");
    return within(actual,tempFolder)||samePath(actual,tempFolder);
}

inline std::wstring shortcutPath(){
    return join(knownFolder(FOLDERID_Startup),L"CatCursor.lnk");
}

inline std::wstring shortcutTarget(const std::wstring& shortcut=shortcutPath()){
    ComPtr<IShellLinkW> link;
    ComPtr<IPersistFile> file;
    if(shortcut.empty()||FAILED(CoCreateInstance(CLSID_ShellLink,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&link)))||
       FAILED(link.As(&file))||FAILED(file->Load(shortcut.c_str(),STGM_READ)))return {};
    wchar_t target[32768]{};
    return SUCCEEDED(link->GetPath(target,32768,nullptr,SLGP_RAWPATH))?std::wstring(target):std::wstring{};
}

inline bool createShortcut(const std::wstring& target){
    const auto shortcut=shortcutPath();
    if(shortcut.empty()||target.empty())return false;
    ComPtr<IShellLinkW> link;
    ComPtr<IPersistFile> file;
    if(FAILED(CoCreateInstance(CLSID_ShellLink,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&link)))||
       FAILED(link->SetPath(target.c_str()))||
       FAILED(link->SetArguments(L"--startup"))||
       FAILED(link->SetWorkingDirectory(folderOf(target).c_str()))||
       FAILED(link->SetDescription(L"CatCursor"))||
       FAILED(link.As(&file))||
       FAILED(file->Save(shortcut.c_str(),TRUE)))return false;
    return exists(shortcut);
}

inline bool removeShortcut(){
    const auto shortcut=shortcutPath();
    if(shortcut.empty())return false;
    if(DeleteFileW(shortcut.c_str()))return true;
    return GetLastError()==ERROR_FILE_NOT_FOUND;
}

// Legacy HKCU Run item written by CatCursor <= v1.6.
constexpr wchar_t legacyRunKey[]=L"Software\\Microsoft\\Windows\\CurrentVersion\\Run";
constexpr wchar_t legacyRunName[]=L"CatCursor";

inline bool legacyRunExists(){
    wchar_t value[1024]{};
    DWORD bytes=sizeof(value);
    auto status=RegGetValueW(HKEY_CURRENT_USER,legacyRunKey,legacyRunName,RRF_RT_REG_SZ,nullptr,value,&bytes);
    return status==ERROR_SUCCESS;
}

inline bool legacyRunPointsToUs(){
    wchar_t value[1024]{};
    DWORD bytes=sizeof(value);
    if(RegGetValueW(HKEY_CURRENT_USER,legacyRunKey,legacyRunName,RRF_RT_REG_SZ,nullptr,value,&bytes)!=ERROR_SUCCESS)
        return false;
    return wcsstr(value,L"CatCursor.exe")!=nullptr;
}

inline void removeLegacyRun(){
    RegDeleteKeyValueW(HKEY_CURRENT_USER,legacyRunKey,legacyRunName);
}

inline std::string utf8(const std::wstring& text){
    if(text.empty())return {};
    const int size=WideCharToMultiByte(CP_UTF8,0,text.data(),int(text.size()),nullptr,0,nullptr,nullptr);
    if(size<=0)return {};
    std::string result(size,'\0');
    WideCharToMultiByte(CP_UTF8,0,text.data(),int(text.size()),result.data(),size,nullptr,nullptr);
    return result;
}

inline std::wstring fromUtf8(const std::string& text){
    if(text.empty())return {};
    const int size=MultiByteToWideChar(CP_UTF8,0,text.data(),int(text.size()),nullptr,0);
    if(size<=0)return {};
    std::wstring result(size,L'\0');
    MultiByteToWideChar(CP_UTF8,0,text.data(),int(text.size()),result.data(),size);
    return result;
}

// --- installation record -----------------------------------------------------
inline std::wstring recordPath(){ return join(storageDir(),L"install.txt"); }

inline std::wstring remembered(){
    std::ifstream file(recordPath().c_str(),std::ios::binary);
    if(!file)return {};
    std::string data;
    std::getline(file,data);
    while(!data.empty()&&(data.back()=='\r'||data.back()=='\n'))data.pop_back();
    return fromUtf8(data);
}

inline bool remember(const std::wstring& target){
    const auto dir=storageDir();
    if(!ensureDirectory(dir))return false;
    const auto path=recordPath();
    if(target.empty()){
        if(DeleteFileW(path.c_str()))return true;
        return GetLastError()==ERROR_FILE_NOT_FOUND;
    }
    const auto pending=path+L".tmp-"+std::to_wstring(GetCurrentProcessId())+L"-"+std::to_wstring(GetTickCount64());
    {
        std::ofstream file(pending.c_str(),std::ios::binary|std::ios::trunc);
        if(!file)return false;
        file<<utf8(target);
        if(!file.good())return false;
    }
    if(MoveFileExW(pending.c_str(),path.c_str(),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH))return true;
    DeleteFileW(pending.c_str());
    return false;
}

// --- product recognition / versions -----------------------------------------
struct Product {
    bool recognized=false;
    std::wstring version;
    std::wstring name;
};

inline Product productAt(const std::wstring& path){
    Product out;
    if(path.empty()||!exists(path))return out;
    DWORD dummy=0;
    const DWORD size=GetFileVersionInfoSizeW(path.c_str(),&dummy);
    if(!size)return out;
    std::vector<BYTE> data(size);
    if(!GetFileVersionInfoW(path.c_str(),0,size,data.data()))return out;
    VS_FIXEDFILEINFO* info=nullptr;
    UINT len=0;
    if(!VerQueryValueW(data.data(),L"\\",reinterpret_cast<LPVOID*>(&info),&len)||!info)return out;
    wchar_t version[64]{};
    swprintf_s(version,L"%u.%u.%u.%u",
        unsigned(HIWORD(info->dwFileVersionMS)),unsigned(LOWORD(info->dwFileVersionMS)),
        unsigned(HIWORD(info->dwFileVersionLS)),unsigned(LOWORD(info->dwFileVersionLS)));
    out.version=version;
    struct Lang { WORD language, codepage; };
    Lang* translation=nullptr;
    UINT tlen=0;
    if(VerQueryValueW(data.data(),L"\\VarFileInfo\\Translation",reinterpret_cast<LPVOID*>(&translation),&tlen)&&translation&&tlen>=sizeof(Lang)){
        wchar_t key[128]{};
        swprintf_s(key,L"\\StringFileInfo\\%04x%04x\\ProductName",translation->language,translation->codepage);
        wchar_t name[128]{};
        UINT nlen=0;
        if(VerQueryValueW(data.data(),key,reinterpret_cast<LPVOID*>(&name),&nlen)&&nlen)
            out.name=name;
    }
    if(out.name.empty()){
        wchar_t original[128]{};
        wchar_t key[]=L"\\StringFileInfo\\040904b0\\ProductName";
        UINT nlen=0;
        if(VerQueryValueW(data.data(),key,reinterpret_cast<LPVOID*>(&original),&nlen)&&nlen)out.name=original;
    }
    out.recognized=(out.name==L"CatCursor-Windows");
    return out;
}

inline bool versionLess(const std::wstring& a,const std::wstring& b){
    updates::Version va,vb;
    updates::parseVersion(a,va);updates::parseVersion(b,vb);
    return updates::compareVersion(va,vb)<0;
}

inline bool versionEqual(const std::wstring& a,const std::wstring& b){
    updates::Version va,vb;
    updates::parseVersion(a,va);updates::parseVersion(b,vb);
    return updates::compareVersion(va,vb)==0;
}

inline bool eligible(const std::wstring& exe){
    if(exe.empty()||!exists(exe)||temporary(exe))return false;
    return productAt(exe).recognized;
}

// --- folder picker -----------------------------------------------------------
inline std::wstring chooseDirectory(HWND owner,const wchar_t* title,bool english,const std::wstring& suggested){
    ComPtr<IFileOpenDialog> dialog;
    if(FAILED(CoCreateInstance(CLSID_FileOpenDialog,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&dialog)))){
        MessageBoxW(owner,english?L"Cannot open the folder picker.":L"无法打开文件夹选择窗口。",
            english?L"CatCursor":L"猫猫光标",MB_OK|MB_ICONWARNING);
        return {};
    }
    FILEOPENDIALOGOPTIONS options=0;
    if(FAILED(dialog->GetOptions(&options))||
       FAILED(dialog->SetOptions(options|FOS_PICKFOLDERS|FOS_FORCEFILESYSTEM|FOS_PATHMUSTEXIST))||
       FAILED(dialog->SetTitle(title)))return {};
    ComPtr<IShellItem> start;
    if(!suggested.empty()&&SUCCEEDED(SHCreateItemFromParsingName(suggested.c_str(),nullptr,IID_PPV_ARGS(&start))))
        dialog->SetFolder(start.Get());
    ComPtr<IShellItem> chosen;
    if(FAILED(dialog->Show(owner))||FAILED(dialog->GetResult(&chosen)))return {};
    PWSTR folder=nullptr;
    const auto result=chosen->GetDisplayName(SIGDN_FILESYSPATH,&folder);
    const std::unique_ptr<wchar_t,decltype(&CoTaskMemFree)> path(folder,CoTaskMemFree);
    if(FAILED(result)||!folder)return {};
    if(temporary(folder)){
        MessageBoxW(owner,english?L"Please choose a long-term folder.":L"请选择一个长期使用的文件夹。",
            english?L"CatCursor":L"猫猫光标",MB_OK|MB_ICONINFORMATION);
        return {};
    }
    return path.get();
}
} // namespace install
