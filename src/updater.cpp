#include "app.h"
#include "updater.h"
#include "installation.h"
#include "messages.h"
#include <bcrypt.h>
#include <commctrl.h>
#include <shellapi.h>
#include <array>
#include <atomic>
#include <cstring>
#include <fstream>
#include <thread>
#include <vector>
#include "third_party/miniz_tinfl.h"

namespace updater {
namespace {
constexpr wchar_t kZipName[]=L"CatCursor-Windows-x64.zip";
constexpr char kExeEntry[]="CatCursor.exe";
constexpr uint64_t kMaxZip=64ull*1024*1024;
constexpr wchar_t kProjectUrl[]=L"https://github.com/libook/CatCursor-Windows";

bool splitHttps(const std::wstring& url,std::wstring& host,std::wstring& path){
    const std::wstring prefix=L"https://";
    if(url.rfind(prefix,0)!=0)return false;
    const auto slash=url.find(L'/',prefix.size());
    host=url.substr(prefix.size(),slash==std::wstring::npos?std::wstring::npos:slash-prefix.size());
    path=slash==std::wstring::npos?L"/":url.substr(slash);
    return !host.empty();
}

struct Http {
    HINTERNET session=nullptr,connection=nullptr,request=nullptr;
    ~Http(){
        if(request)WinHttpCloseHandle(request);
        if(connection)WinHttpCloseHandle(connection);
        if(session)WinHttpCloseHandle(session);
    }
    bool open(const std::wstring& url,const wchar_t* headers=nullptr){
        std::wstring host,path;
        if(!splitHttps(url,host,path))return false;
        session=WinHttpOpen(L"CatCursor-Updater",WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
            WINHTTP_NO_PROXY_NAME,WINHTTP_NO_PROXY_BYPASS,0);
        if(!session)return false;
        WinHttpSetTimeouts(session,7000,7000,10000,15000);
        connection=WinHttpConnect(session,host.c_str(),INTERNET_DEFAULT_HTTPS_PORT,0);
        if(!connection)return false;
        request=WinHttpOpenRequest(connection,L"GET",path.c_str(),nullptr,WINHTTP_NO_REFERER,
            WINHTTP_DEFAULT_ACCEPT_TYPES,WINHTTP_FLAG_SECURE|WINHTTP_FLAG_REFRESH);
        if(!request)return false;
        DWORD redirects=WINHTTP_OPTION_REDIRECT_POLICY_DISALLOW_HTTPS_TO_HTTP;
        WinHttpSetOption(request,WINHTTP_OPTION_REDIRECT_POLICY,&redirects,sizeof(redirects));
        if(!WinHttpSendRequest(request,headers?headers:WINHTTP_NO_ADDITIONAL_HEADERS,
               headers?DWORD(-1):0,WINHTTP_NO_REQUEST_DATA,0,0,0))return false;
        if(!WinHttpReceiveResponse(request,nullptr))return false;
        DWORD status=0,size=sizeof(status);
        if(!WinHttpQueryHeaders(request,WINHTTP_QUERY_STATUS_CODE|WINHTTP_QUERY_FLAG_NUMBER,
               WINHTTP_HEADER_NAME_BY_INDEX,&status,&size,WINHTTP_NO_HEADER_INDEX))return false;
        return status==200;
    }
    DWORD read(void* data,DWORD n){
        DWORD got=0;
        if(!WinHttpReadData(request,data,n,&got))return 0;
        return got;
    }
    uint64_t length() const {
        DWORD len=0,size=sizeof(len);
        if(WinHttpQueryHeaders(request,WINHTTP_QUERY_CONTENT_LENGTH|WINHTTP_QUERY_FLAG_NUMBER,
               WINHTTP_HEADER_NAME_BY_INDEX,&len,&size,WINHTTP_NO_HEADER_INDEX))return len;
        return 0;
    }
};

bool httpGetString(const std::wstring& url,std::string& out){
    Http h;
    if(!h.open(url))return false;
    char buffer[8192];
    for(DWORD n;(n=h.read(buffer,sizeof(buffer)))!=0;){
        out.append(buffer,n);
        if(out.size()>1024*1024)return false;
    }
    return !out.empty();
}

bool httpDownload(const std::wstring& url,const std::wstring& path,
                  const std::atomic<bool>& cancelled,std::atomic<unsigned>& percent){
    Http h;
    if(!h.open(url))return false;
    const uint64_t total=h.length();
    if(total==0||total>128ull*1024*1024)return false;
    HANDLE file=CreateFileW(path.c_str(),GENERIC_WRITE,0,nullptr,CREATE_ALWAYS,
        FILE_ATTRIBUTE_NORMAL|FILE_FLAG_SEQUENTIAL_SCAN,nullptr);
    if(file==INVALID_HANDLE_VALUE)return false;
    std::vector<char> buffer(64*1024);
    uint64_t received=0;
    bool ok=true;
    for(;;){
        if(cancelled.load()){ok=false;break;}
        const DWORD n=h.read(buffer.data(),DWORD(buffer.size()));
        if(!n)break;
        DWORD written=0;
        if(!WriteFile(file,buffer.data(),n,&written,nullptr)||written!=n){ok=false;break;}
        received+=n;
        if(received>total){ok=false;break;}
        percent.store(unsigned(2+(received*84)/total));
    }
    FlushFileBuffers(file);
    CloseHandle(file);
    if(!ok||received!=total){DeleteFileW(path.c_str());return false;}
    return true;
}

struct Sha256 {
    BCRYPT_ALG_HANDLE algorithm=nullptr;
    BCRYPT_HASH_HANDLE hash=nullptr;
    bool init(){
        if(BCryptOpenAlgorithmProvider(&algorithm,BCRYPT_SHA256_ALGORITHM,nullptr,0)<0)return false;
        if(BCryptCreateHash(algorithm,&hash,nullptr,0,nullptr,0,0)<0)return false;
        return true;
    }
    void add(const void* data,DWORD size){
        BCryptHashData(hash,static_cast<PUCHAR>(const_cast<void*>(data)),size,0);
    }
    bool finish(std::string& hex){
        unsigned char digest[32]{};
        if(BCryptFinishHash(hash,digest,sizeof(digest),0)<0)return false;
        const char digits[]="0123456789abcdef";
        hex.clear();
        for(unsigned char byte:digest){hex+=digits[byte>>4];hex+=digits[byte&15];}
        return true;
    }
    ~Sha256(){
        if(hash)BCryptDestroyHash(hash);
        if(algorithm)BCryptCloseAlgorithmProvider(algorithm,0);
    }
};

bool sha256File(const std::wstring& path,std::string& hex){
    std::ifstream file(path.c_str(),std::ios::binary);
    if(!file)return false;
    Sha256 hash;
    if(!hash.init())return false;
    std::vector<char> buffer(64*1024);
    while(file){
        file.read(buffer.data(),std::streamsize(buffer.size()));
        const auto n=file.gcount();
        if(n>0)hash.add(buffer.data(),DWORD(n));
    }
    return hash.finish(hex);
}

bool checksumFromText(const std::string& text,const wchar_t* name,std::string& hex){
    std::string target;
    for(const wchar_t* p=name;*p;p++)target.push_back(char(*p));
    size_t pos=0;
    while(pos<text.size()){
        auto eol=text.find('\n',pos);
        if(eol==std::string::npos)eol=text.size();
        std::string line=text.substr(pos,eol-pos);
        pos=eol+1;
        while(!line.empty()&&(line.back()=='\r'||line.back()==' '))line.pop_back();
        const auto space=line.find("  ");
        if(space==std::string::npos)continue;
        std::string candidate=line.substr(0,space);
        const std::string file=line.substr(space+2);
        if(file!=target||candidate.size()!=64)continue;
        for(char& c:candidate)if(c>='A'&&c<='Z')c=char(c-'A'+'a');
        hex=candidate;
        return true;
    }
    return false;
}

inline uint16_t read16(const unsigned char* p){return uint16_t(p[0]|(p[1]<<8));}
inline uint32_t read32(const unsigned char* p){
    return uint32_t(p[0])|(uint32_t(p[1])<<8)|(uint32_t(p[2])<<16)|(uint32_t(p[3])<<24);
}

// Extracts one file from a ZIP archive using the central directory (no
// reliance on member order) and tinfl for deflate streams.
bool extractZipEntry(const std::wstring& zipPath,const char* entry,const std::wstring& outPath){
    std::ifstream file(zipPath.c_str(),std::ios::binary|std::ios::ate);
    if(!file)return false;
    const auto size=file.tellg();
    if(size<=22||uint64_t(size)>kMaxZip)return false;
    file.seekg(0);
    std::vector<unsigned char> data(static_cast<size_t>(size),0);
    if(!file.read(reinterpret_cast<char*>(data.data()),size))return false;
    size_t minimum=data.size()>65557?data.size()-65557:0;
    size_t eocd=std::string::npos;
    for(size_t i=data.size()-22;;i--){
        if(read32(&data[i])==0x06054b50){eocd=i;break;}
        if(i==minimum)break;
    }
    if(eocd==std::string::npos||eocd+22>data.size())return false;
    const uint16_t count=read16(&data[eocd+10]);
    const uint32_t cdSize=read32(&data[eocd+12]);
    const uint32_t cdOffset=read32(&data[eocd+16]);
    if(!count||uint64_t(cdOffset)+cdSize>data.size())return false;
    const size_t entryLength=std::strlen(entry);
    size_t p=cdOffset;
    for(unsigned i=0;i<count&&p+46<=data.size();i++){
        if(read32(&data[p])!=0x02014b50)return false;
        const uint16_t method=read16(&data[p+10]);
        const uint32_t compressed=read32(&data[p+20]);
        const uint32_t uncompressed=read32(&data[p+24]);
        const uint16_t nameLength=read16(&data[p+28]);
        const uint16_t extraLength=read16(&data[p+30]);
        const uint16_t commentLength=read16(&data[p+32]);
        const uint32_t local=read32(&data[p+42]);
        if(p+46+nameLength+extraLength+commentLength>data.size())return false;
        if(nameLength==entryLength&&std::memcmp(&data[p+46],entry,entryLength)==0){
            if(compressed>data.size()||uncompressed>kMaxZip)return false;
            if(uint64_t(local)+30>data.size()||read32(&data[local])!=0x04034b50)return false;
            const uint16_t localName=read16(&data[local+26]);
            const uint16_t localExtra=read16(&data[local+28]);
            const size_t start=size_t(local)+30+localName+localExtra;
            if(start+compressed>data.size()||(method!=0&&method!=8))return false;
            HANDLE output=CreateFileW(outPath.c_str(),GENERIC_WRITE,0,nullptr,CREATE_ALWAYS,
                FILE_ATTRIBUTE_NORMAL|FILE_FLAG_SEQUENTIAL_SCAN,nullptr);
            if(output==INVALID_HANDLE_VALUE)return false;
            bool ok=true;
            if(method==0){
                if(compressed!=uncompressed)ok=false;
                else{
                    DWORD written=0;
                    ok=WriteFile(output,&data[start],compressed,&written,nullptr)&&written==compressed;
                }
            }else{
                tinfl_decompressor inflater;
                tinfl_init(&inflater);
                std::array<unsigned char,TINFL_LZ_DICT_SIZE> dictionary{};
                size_t input=0,outputPos=0;
                uint64_t total=0;
                for(;;){
                    size_t consumed=size_t(compressed)-input;
                    size_t produced=dictionary.size()-outputPos;
                    const auto status=tinfl_decompress(&inflater,&data[start+input],&consumed,
                        dictionary.data(),dictionary.data()+outputPos,&produced,
                        input<compressed?TINFL_FLAG_HAS_MORE_INPUT:0);
                    input+=consumed;
                    total+=produced;
                    if(status<0||total>uncompressed){ok=false;break;}
                    if(produced){
                        DWORD written=0;
                        if(!WriteFile(output,dictionary.data()+outputPos,DWORD(produced),&written,nullptr)||
                           written!=produced){ok=false;break;}
                    }
                    outputPos=(outputPos+produced)%dictionary.size();
                    if(status==TINFL_STATUS_DONE)break;
                    if(!consumed&&!produced){ok=false;break;}
                }
                if(ok&&total!=uncompressed)ok=false;
            }
            FlushFileBuffers(output);
            CloseHandle(output);
            if(!ok){DeleteFileW(outPath.c_str());return false;}
            return true;
        }
        p+=46+nameLength+extraLength+commentLength;
    }
    return false;
}

std::wstring tempDir(){
    wchar_t buffer[32768]{};
    const DWORD n=GetTempPathW(32768,buffer);
    return n&&n<32768?std::wstring(buffer,n):L".";
}

std::wstring uniqueTemp(const wchar_t* prefix,const wchar_t* extension){
    return tempDir()+prefix+std::to_wstring(GetCurrentProcessId())+L"-"+
        std::to_wstring(GetTickCount64())+extension;
}

HANDLE launchTarget(const std::wstring& target){
    std::wstring command=L"\""+target+L"\"";
    STARTUPINFOW si{};
    si.cb=sizeof(si);
    PROCESS_INFORMATION pi{};
    std::vector<wchar_t> buffer(command.begin(),command.end());
    buffer.push_back(0);
    if(!CreateProcessW(target.c_str(),buffer.data(),nullptr,nullptr,FALSE,0,nullptr,
           install::folderOf(target).c_str(),&si,&pi))return nullptr;
    CloseHandle(pi.hThread);
    return pi.hProcess;
}
} // namespace

void cleanupTemp(){
    WIN32_FIND_DATAW find{};
    const std::wstring pattern=tempDir()+L"CatCursor-update-*.*";
    HANDLE search=FindFirstFileW(pattern.c_str(),&find);
    if(search==INVALID_HANDLE_VALUE)return;
    do{
        if(find.dwFileAttributes&FILE_ATTRIBUTE_DIRECTORY)continue;
        DeleteFileW((tempDir()+find.cFileName).c_str());
    }while(FindNextFileW(search,&find));
    FindClose(search);
}

bool applyUpdateMain(const std::wstring& args,int& exitCode){
    exitCode=1;
    const std::wstring commandLine=L"program "+args;
    int argc=0;
    LPWSTR* argv=CommandLineToArgvW(commandLine.c_str(),&argc);
    if(!argv)return true;
    if(argc<5){LocalFree(argv);exitCode=2;return true;}
    const std::wstring target=argv[2],stage=argv[3];
    const DWORD pid=DWORD(wcstoul(argv[4],nullptr,10));
    LocalFree(argv);
    if(target.empty()||stage.empty()){exitCode=3;return true;}
    if(pid){
        HANDLE process=OpenProcess(SYNCHRONIZE,FALSE,pid);
        if(process){WaitForSingleObject(process,20000);CloseHandle(process);}
        Sleep(250);
    }
    if(!install::exists(stage)){exitCode=4;return true;}
    const std::wstring backup=target+L".bak";
    const bool hadOld=install::exists(target);
    if(hadOld){
        DeleteFileW(backup.c_str());
        if(!MoveFileExW(target.c_str(),backup.c_str(),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH)){
            exitCode=5;return true;
        }
    }
    if(!MoveFileExW(stage.c_str(),target.c_str(),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH)){
        if(hadOld)MoveFileExW(backup.c_str(),target.c_str(),MOVEFILE_REPLACE_EXISTING);
        exitCode=6;return true;
    }
    HANDLE child=launchTarget(target);
    if(!child){
        MoveFileExW(target.c_str(),stage.c_str(),MOVEFILE_REPLACE_EXISTING);
        if(hadOld){MoveFileExW(backup.c_str(),target.c_str(),MOVEFILE_REPLACE_EXISTING);launchTarget(target);}
        exitCode=7;return true;
    }
    if(WaitForSingleObject(child,3500)==WAIT_TIMEOUT){
        CloseHandle(child);
        DeleteFileW(backup.c_str());
        exitCode=0;
        return true;
    }
    // The new build exited right away: restore the previous version.
    CloseHandle(child);
    Sleep(200);
    DeleteFileW(target.c_str());
    if(hadOld){
        MoveFileExW(backup.c_str(),target.c_str(),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH);
        if(HANDLE old=launchTarget(target))CloseHandle(old);
    }
    exitCode=8;
    return true;
}

bool launchApplyUpdate(const std::wstring& target,const std::wstring& stage,DWORD waitPid){
    const std::wstring self=install::modulePath();
    if(self.empty()||target.empty()||stage.empty()||!install::exists(stage))return false;
    const std::wstring helper=uniqueTemp(L"CatCursor-update-",L".exe");
    DeleteFileW(helper.c_str());
    if(!CopyFileW(self.c_str(),helper.c_str(),FALSE))return false;
    const std::wstring command=L"\""+helper+L"\" --apply-update \""+target+L"\" \""+
        stage+L"\" "+std::to_wstring(waitPid);
    STARTUPINFOW si{};
    si.cb=sizeof(si);
    PROCESS_INFORMATION pi{};
    std::vector<wchar_t> buffer(command.begin(),command.end());
    buffer.push_back(0);
    const BOOL ok=CreateProcessW(helper.c_str(),buffer.data(),nullptr,nullptr,FALSE,0,nullptr,
        install::folderOf(helper).c_str(),&si,&pi);
    if(!ok){DeleteFileW(helper.c_str());return false;}
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    return true;
}

bool promptOpenedNewer(HWND owner){
    const std::wstring recorded=install::remembered();
    if(recorded.empty()||install::samePath(recorded,install::modulePath()))return false;
    if(!install::exists(recorded))return false;
    const auto oldProduct=install::productAt(recorded);
    const auto currentProduct=install::productAt(install::modulePath());
    if(!oldProduct.recognized||!currentProduct.recognized)return false;
    if(!install::versionLess(oldProduct.version,currentProduct.version))return false;
    std::wstring content=tr(L"已在 ",L"Found an older version in ")+install::folderOf(recorded)+
        tr(L" 找到旧版本 v",L" (v")+oldProduct.version+
        tr(L"，当前运行的是 v",L"). You are running v")+currentProduct.version+L"。\r\n\r\n";
    content+=tr(L"要更新原安装位置吗？选择「仅运行这一次」不会修改原安装位置和自启动目标。",
                L"Update the installed copy in place? Choose Run This Time Only to leave the installed copy and startup target untouched.");
    TASKDIALOG_BUTTON buttons[]={
        {2001,tr(L"更新原安装位置",L"Update Installed Copy")},
        {2002,tr(L"仅运行这一次",L"Run This Time Only")}
    };
    TASKDIALOGCONFIG config{};
    config.cbSize=sizeof(config);
    config.hwndParent=owner;
    config.dwFlags=TDF_ALLOW_DIALOG_CANCELLATION;
    config.pszWindowTitle=tr(L"猫猫光标",L"CatCursor");
    config.pszMainIcon=TD_INFORMATION_ICON;
    config.pszMainInstruction=tr(L"发现已安装的旧版本",L"Older Installed Version Found");
    config.pszContent=content.c_str();
    config.pButtons=buttons;
    config.cButtons=2;
    config.nDefaultButton=2001;
    int clicked=0;
    if(FAILED(TaskDialogIndirect(&config,nullptr,nullptr,&clicked))||clicked!=2001)return false;
    const std::wstring stage=recorded+L".update";
    DeleteFileW(stage.c_str());
    if(!CopyFileW(install::modulePath().c_str(),stage.c_str(),FALSE)){
        MessageBoxW(owner,tr(L"无法暂存新版本，原安装位置保持不变。",L"Could not stage the new version; the installed copy was left untouched."),
            tr(L"猫猫光标",L"CatCursor"),MB_OK|MB_ICONERROR);
        return false;
    }
    if(!launchApplyUpdate(recorded,stage,GetCurrentProcessId())){
        DeleteFileW(stage.c_str());
        MessageBoxW(owner,tr(L"无法启动更新程序，原安装位置保持不变。",L"Could not start the updater; the installed copy was left untouched."),
            tr(L"猫猫光标",L"CatCursor"),MB_OK|MB_ICONERROR);
        return false;
    }
    return true;
}

struct Dialog::Impl {
    HWND window=nullptr,owner=nullptr,quitTarget=nullptr,text=nullptr,primary=nullptr,secondary=nullptr,bar=nullptr;
    std::thread worker;
    std::atomic<bool> cancelled{false};
    std::atomic<unsigned> percent{0};
    enum class State {Checking,Available,Latest,NetworkError,Downloading,DownloadError,Installing};
    State state=State::Checking;
    bool success=false,newer=false,portable=false,hasPrefetched=false;
    updates::CheckResult prefetched{};
    std::wstring current,tag,url,notes,summary,destination,stage;

    void setText(const std::wstring& message){
        const std::wstring content=std::wstring(kProjectUrl)+L"\r\n\r\n\r\n"+message;
        SetWindowTextW(text,content.c_str());
        SendMessageW(text,EM_SETSEL,0,0);
        SendMessageW(text,EM_SCROLLCARET,0,0);
    }
    void configure(const std::wstring& message,const wchar_t* primaryText,const wchar_t* secondaryText){
        setText(message);
        if(primaryText){
            SetWindowTextW(primary,primaryText);
            ShowWindow(primary,SW_SHOW);
            EnableWindow(primary,TRUE);
        }else ShowWindow(primary,SW_HIDE);
        SetWindowTextW(secondary,secondaryText);
        EnableWindow(secondary,TRUE);
        ShowWindow(bar,state==State::Downloading?SW_SHOW:SW_HIDE);
        SetFocus(primaryText?primary:secondary);
    }
    std::wstring summaryText() const {
        std::wstring out;
        if(newer){
            out=tr(L"当前版本 ",L"Current version ")+updates::versionLabel(current)+
                L"\r\n"+tr(L"最新版本 ",L"Latest version ")+updates::versionLabel(tag);
        }else{
            out=tr(L"当前版本 ",L"Current version ")+updates::versionLabel(current)+
                L"\r\n"+tr(L"已经是最新版本",L"You are up to date");
        }
        if(!notes.empty())out+=L"\r\n\r\n"+updates::versionLabel(tag)+L"\r\n"+notes;
        return out;
    }
    void startCheck(){
        state=State::Checking;
        configure(tr(L"正在检查更新…",L"Checking for updates…"),nullptr,tr(L"关闭",L"Close"));
        worker=std::thread([this,dialog=window]{
            try{
                current=updates::executableVersion();
                updates::CheckResult result;
                if(hasPrefetched){
                    result=prefetched;
                    result.current=current;
                    result.newer=updates::isNewer(current,result.tag);
                }else result=updates::fetchLatestRelease(current);
                if(result.ok){
                    tag=result.tag;url=result.url;newer=result.newer;
                    notes=updates::fetchReleaseNotes(tag);
                    success=true;
                }else success=false;
            }catch(...){success=false;}
            if(dialog)PostMessageW(dialog,kDialogReadyMessage,0,0);
        });
    }
    void startDownload(){
        const std::wstring exe=install::modulePath();
        destination=exe;
        if(portable){
            std::wstring suggested=install::folderOf(install::remembered());
            if(suggested.empty())suggested=install::folderOf(exe);
            const std::wstring folder=install::chooseDirectory(window,
                tr(L"选择新版的保存位置",L"Choose where to save the new version"),gEnglish,suggested);
            if(folder.empty())return;
            destination=install::join(folder,L"CatCursor.exe");
            if(!install::samePath(destination,exe)&&install::exists(destination)){
                const auto existing=install::productAt(destination);
                if(!existing.recognized){
                    MessageBoxW(window,tr(L"这个文件夹已有同名文件，请选择其他位置。",
                        L"That folder already contains a file with the same name. Choose another folder."),
                        tr(L"猫猫光标",L"CatCursor"),MB_OK|MB_ICONWARNING);
                    return;
                }
                const auto self=install::productAt(exe);
                if(!install::versionLess(existing.version,self.version)){
                    MessageBoxW(window,tr(L"这个文件夹已有同版本或更高版本的 CatCursor，请选择其他位置。",
                        L"That folder already has the same or a newer CatCursor. Choose another folder."),
                        tr(L"猫猫光标",L"CatCursor"),MB_OK|MB_ICONWARNING);
                    return;
                }
                const std::wstring message=tr(L"要替换这个文件吗？\r\n",L"Replace this file?\r\n")+destination;
                if(MessageBoxW(window,message.c_str(),tr(L"保存新版",L"Save New Version"),
                       MB_YESNO|MB_DEFBUTTON2|MB_ICONQUESTION)!=IDYES)return;
            }
        }
        state=State::Downloading;
        configure(tr(L"正在下载并校验发布包，完成后将自动重启。",
                     L"Downloading and verifying the release. CatCursor will restart when it finishes."),
                  nullptr,tr(L"取消",L"Cancel"));
        percent=0;
        SetTimer(window,1,100,nullptr);
        const std::wstring tagCopy=tag;
        worker=std::thread([this,dialog=window,tagCopy]{
            try{
                success=false;
                std::string checksText;
                if(!httpGetString(updates::releaseAssetUrl(tagCopy,L"checksums.txt"),checksText))throw 1;
                std::string expected;
                if(!checksumFromText(checksText,kZipName,expected))throw 2;
                const std::wstring zip=uniqueTemp(L"CatCursor-update-",L".zip");
                if(!httpDownload(updates::releaseAssetUrl(tagCopy,kZipName),zip,cancelled,percent))throw 3;
                std::string actual;
                if(!sha256File(zip,actual)||actual!=expected){DeleteFileW(zip.c_str());throw 4;}
                stage=destination+L".update";
                DeleteFileW(stage.c_str());
                if(!extractZipEntry(zip,kExeEntry,stage)){DeleteFileW(zip.c_str());stage.clear();throw 5;}
                DeleteFileW(zip.c_str());
                const auto product=install::productAt(stage);
                if(!product.recognized||!install::versionEqual(product.version,tagCopy)){
                    DeleteFileW(stage.c_str());stage.clear();throw 6;
                }
                percent.store(100);
                success=true;
            }catch(...){success=false;}
            if(dialog)PostMessageW(dialog,kDialogReadyMessage,0,0);
        });
    }
    void complete(){
        if(worker.joinable())worker.join();
        KillTimer(window,1);
        if(state==State::Checking){
            if(cancelled){DestroyWindow(window);return;}
            if(!success){
                state=State::NetworkError;
                configure(tr(L"网络异常，无法检查更新。",L"Network error. Could not check for updates."),
                    nullptr,tr(L"关闭",L"Close"));
            }else if(newer){
                state=State::Available;
                configure(summaryText(),portable?tr(L"选择保存位置",L"Choose Save Location"):tr(L"下载并更新",L"Download and Update"),
                    tr(L"关闭",L"Close"));
            }else{
                state=State::Latest;
                configure(summaryText(),tr(L"重新下载",L"Re-download"),tr(L"关闭",L"Close"));
            }
        }else if(state==State::Downloading){
            if(cancelled||!success){
                if(!stage.empty()){DeleteFileW(stage.c_str());stage.clear();}
                if(cancelled){DestroyWindow(window);return;}
                state=State::DownloadError;
                configure(tr(L"下载或校验失败，请稍后重试。",L"Download or verification failed. Please try again later."),
                    nullptr,tr(L"关闭",L"Close"));
            }else{
                state=State::Installing;
                configure(tr(L"正在更新，程序即将重启…",L"Updating. CatCursor will restart shortly…"),
                    nullptr,tr(L"关闭",L"Close"));
                EnableWindow(secondary,FALSE);
                EnableWindow(primary,FALSE);
                if(launchApplyUpdate(destination,stage,GetCurrentProcessId())){
                    stage.clear();
                    if(quitTarget?quitTarget:owner)PostMessageW(quitTarget?quitTarget:owner,kUpdateQuitMessage,0,0);
                }else{
                    DeleteFileW(stage.c_str());
                    stage.clear();
                    state=State::DownloadError;
                    configure(tr(L"无法启动更新程序，当前版本仍可继续使用。",
                                 L"Could not start the updater. The current version keeps working."),
                        nullptr,tr(L"关闭",L"Close"));
                }
            }
        }
    }
    void close(){
        if(state==State::Installing)return;
        if(worker.joinable()){
            cancelled=true;
            setText(tr(L"正在取消…",L"Cancelling…"));
            EnableWindow(secondary,FALSE);
            return;
        }
        DestroyWindow(window);
    }
    static LRESULT CALLBACK proc(HWND w,UINT msg,WPARAM wp,LPARAM lp){
        auto self=reinterpret_cast<Impl*>(GetWindowLongPtrW(w,GWLP_USERDATA));
        if(msg==WM_NCCREATE){
            const auto* create=reinterpret_cast<const CREATESTRUCTW*>(lp);
            self=static_cast<Impl*>(create->lpCreateParams);
            SetWindowLongPtrW(w,GWLP_USERDATA,reinterpret_cast<LONG_PTR>(self));
        }
        if(!self)return DefWindowProcW(w,msg,wp,lp);
        switch(msg){
        case WM_SIZE:{
            const int width=LOWORD(lp),height=HIWORD(lp);
            MoveWindow(self->text,16,16,width-32,height-88,TRUE);
            MoveWindow(self->bar,16,height-62,width-32,12,TRUE);
            MoveWindow(self->primary,width-248,height-40,116,27,TRUE);
            MoveWindow(self->secondary,width-124,height-40,108,27,TRUE);
            return 0;
        }
        case WM_COMMAND:
            if(LOWORD(wp)==IDOK&&(self->state==State::Available||self->state==State::Latest)){
                try{self->startDownload();}
                catch(...){
                    KillTimer(w,1);
                    self->state=State::DownloadError;
                    self->configure(tr(L"无法开始下载，请稍后重试。",L"Could not start the download. Please try again later."),
                        nullptr,tr(L"关闭",L"Close"));
                }
            }
            if(LOWORD(wp)==IDCANCEL)self->close();
            return 0;
        case WM_TIMER:
            SendMessageW(self->bar,PBM_SETPOS,self->percent.load(),0);
            return 0;
        case kDialogReadyMessage:
            try{self->complete();}catch(...){self->state=State::DownloadError;}
            return 0;
        case WM_CLOSE:
            self->close();
            return 0;
        case WM_NCDESTROY: {
            HWND ownerWnd=self->owner;
            self->window=nullptr;
            if(ownerWnd&&IsWindow(ownerWnd))PostMessageW(ownerWnd,kUpdateClosedMessage,0,0);
            break;
        }
        }
        return DefWindowProcW(w,msg,wp,lp);
    }

    void show(HWND parent,const updates::CheckResult* prefetch,HWND quitHwnd=nullptr){
        if(window){SetForegroundWindow(window);return;}
        if(worker.joinable())worker.join();
        owner=parent;
        quitTarget=quitHwnd;
        cancelled=false;success=false;newer=false;percent=0;
        notes.clear();summary.clear();stage.clear();destination.clear();
        hasPrefetched=prefetch&&prefetch->ok;
        if(hasPrefetched)prefetched=*prefetch;
        portable=install::temporary(install::modulePath());
        INITCOMMONCONTROLSEX controls{sizeof(controls),ICC_PROGRESS_CLASS};
        InitCommonControlsEx(&controls);
        HINSTANCE instance=GetModuleHandleW(nullptr);
        static bool registered=false;
        if(!registered){
            WNDCLASSW cls{};
            cls.lpfnWndProc=proc;cls.hInstance=instance;cls.lpszClassName=L"CatCursor.Update";
            cls.hCursor=LoadCursorW(nullptr,IDC_ARROW);
            cls.hbrBackground=GetSysColorBrush(COLOR_BTNFACE);
            RegisterClassW(&cls);
            registered=true;
        }
        MONITORINFO nearest{};
        nearest.cbSize=sizeof(nearest);
        POINT cursor{};
        GetCursorPos(&cursor);
        GetMonitorInfoW(MonitorFromPoint(cursor,MONITOR_DEFAULTTONEAREST),&nearest);
        const auto work=nearest.rcWork;
        const int width=std::min(620,int(work.right-work.left));
        const int height=std::min(430,int(work.bottom-work.top));
        window=CreateWindowExW(WS_EX_DLGMODALFRAME,L"CatCursor.Update",tr(L"检查更新",L"Check for Updates"),
            WS_OVERLAPPED|WS_CAPTION|WS_SYSMENU,
            (work.left+work.right-width)/2,(work.top+work.bottom-height)/2,width,height,parent,nullptr,instance,this);
        if(!window)return;
        auto control=[&](DWORD ex,const wchar_t* type,DWORD style,UINT id){
            return CreateWindowExW(ex,type,L"",WS_CHILD|WS_VISIBLE|style,0,0,0,0,window,
                reinterpret_cast<HMENU>(UINT_PTR(id)),instance,nullptr);
        };
        text=control(WS_EX_CLIENTEDGE,L"EDIT",WS_VSCROLL|ES_MULTILINE|ES_READONLY|ES_AUTOVSCROLL,0);
        bar=control(0,PROGRESS_CLASSW,PBS_SMOOTH,0);
        primary=control(0,L"BUTTON",WS_TABSTOP|BS_PUSHBUTTON,IDOK);
        secondary=control(0,L"BUTTON",WS_TABSTOP|BS_DEFPUSHBUTTON,IDCANCEL);
        if(!text||!bar||!primary||!secondary){DestroyWindow(window);return;}
        RECT client{};
        GetClientRect(window,&client);
        SendMessageW(window,WM_SIZE,0,MAKELPARAM(client.right,client.bottom));
        startCheck();
        ShowWindow(window,SW_SHOW);
    }
};

Dialog::Dialog():impl(std::make_unique<Impl>()){}
Dialog::~Dialog(){
    if(!impl)return;
    impl->cancelled=true;
    if(impl->worker.joinable())impl->worker.join();
    if(impl->window)DestroyWindow(impl->window);
    if(!impl->stage.empty())DeleteFileW(impl->stage.c_str());
}
void Dialog::show(HWND parent,const updates::CheckResult* prefetched,HWND quitTarget){impl->show(parent,prefetched,quitTarget);}
bool Dialog::isOpen() const{return impl&&impl->window!=nullptr;}
HWND Dialog::hwnd() const{return impl?impl->window:nullptr;}
void Dialog::close(){if(impl)impl->close();}
} // namespace updater
