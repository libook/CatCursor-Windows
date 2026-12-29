#pragma once
// Background update check against this project's GitHub Releases. This header
// only performs network/version work; the caller posts results back to the
// UI thread before showing any dialog. No local data is sent beyond the
// ordinary GitHub API request (with a plain "CatCursor" User-Agent).
#define NOMINMAX
#include <windows.h>
#include <winhttp.h>
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>

namespace updates {
struct Version {
    int parts[4]{0,0,0,0};
};
inline bool parseVersion(const std::wstring& text,Version& out){
    out=Version{};
    size_t i=0;
    if(!text.empty() && (text[0]==L'v' || text[0]==L'V')) i=1;
    int n=0;
    while(i<text.size() && n<4){
        if(text[i]<L'0' || text[i]>L'9') return false;
        int value=0;
        while(i<text.size() && text[i]>=L'0' && text[i]<=L'9'){
            value=value*10+int(text[i]-L'0');
            if(value>100000) return false;
            ++i;
        }
        out.parts[n++]=value;
        if(i==text.size()) break;
        if(text[i]!=L'.') return false;
        ++i;
        if(i==text.size()) return false;
    }
    return n>0 && i==text.size();
}
inline int compareVersion(const Version& a,const Version& b){
    for(int i=0;i<4;i++){
        if(a.parts[i]<b.parts[i]) return -1;
        if(a.parts[i]>b.parts[i]) return 1;
    }
    return 0;
}
inline bool isNewer(const std::wstring& installed,const std::wstring& releaseTag){
    Version a,b;
    if(!parseVersion(installed,a) || !parseVersion(releaseTag,b)) return false;
    return compareVersion(b,a)>0;
}
inline std::wstring executableVersion(){
    wchar_t path[MAX_PATH]{};
    if(!GetModuleFileNameW(nullptr,path,MAX_PATH)) return L"";
    DWORD dummy=0;
    DWORD size=GetFileVersionInfoSizeW(path,&dummy);
    if(!size) return L"";
    std::vector<BYTE> data(size);
    if(!GetFileVersionInfoW(path,0,size,data.data())) return L"";
    VS_FIXEDFILEINFO* info=nullptr;
    UINT len=0;
    if(!VerQueryValueW(data.data(),L"\\",reinterpret_cast<LPVOID*>(&info),&len)||!info)
        return L"";
    wchar_t text[64]{};
    swprintf_s(text,L"%u.%u.%u",
        unsigned(HIWORD(info->dwFileVersionMS)),
        unsigned(LOWORD(info->dwFileVersionMS)),
        unsigned(HIWORD(info->dwFileVersionLS)));
    return text;
}
// Check the latest published release (not a draft or prerelease): GitHub's
// releases/latest page redirects to /releases/tag/<tag>. Reading the redirect
// avoids the unauthenticated API rate limit (which is easy to hit on a shared
// NAT address) and gives us the tag directly.
struct CheckResult {
    bool ok=false;
    bool newer=false;
    std::wstring current;
    std::wstring tag;
    std::wstring url;
};
inline std::wstring trimTag(const std::wstring& location){
    const std::wstring marker=L"/releases/tag/";
    size_t at=location.find(marker);
    if(at==std::wstring::npos) return L"";
    std::wstring tag=location.substr(at+marker.size());
    size_t cut=tag.find_first_of(L"?#/");
    if(cut!=std::wstring::npos) tag.resize(cut);
    while(!tag.empty() && (tag.back()==L' '||tag.back()==L'\r'||tag.back()==L'\n')) tag.pop_back();
    return tag;
}
inline CheckResult fetchLatestRelease(const std::wstring& current){
    CheckResult result;
    result.current=current;
    HINTERNET session=WinHttpOpen(L"CatCursor",
#ifdef WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY
        WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
#else
        WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
#endif
        WINHTTP_NO_PROXY_NAME,WINHTTP_NO_PROXY_BYPASS,0);
    if(!session) return result;
    WinHttpSetTimeouts(session,5000,5000,5000,10000);
    HINTERNET connection=WinHttpConnect(session,L"github.com",INTERNET_DEFAULT_HTTPS_PORT,0);
    if(!connection){ WinHttpCloseHandle(session); return result; }
    HINTERNET request=WinHttpOpenRequest(connection,L"GET",
        L"/libook/CatCursor-Windows/releases/latest",nullptr,WINHTTP_NO_REFERER,
        WINHTTP_DEFAULT_ACCEPT_TYPES,WINHTTP_FLAG_SECURE);
    if(!request){
        WinHttpCloseHandle(connection);WinHttpCloseHandle(session);return result;
    }
    DWORD redirectPolicy=WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
    WinHttpSetOption(request,WINHTTP_OPTION_REDIRECT_POLICY,&redirectPolicy,sizeof(redirectPolicy));
    const wchar_t* headers=L"User-Agent: CatCursor\r\nAccept: text/html\r\n";
    WinHttpAddRequestHeaders(request,headers,(DWORD)-1,WINHTTP_ADDREQ_FLAG_ADD|WINHTTP_ADDREQ_FLAG_REPLACE);
    BOOL sent=WinHttpSendRequest(request,WINHTTP_NO_ADDITIONAL_HEADERS,0,
        WINHTTP_NO_REQUEST_DATA,0,0,0);
    BOOL received=sent && WinHttpReceiveResponse(request,nullptr);
    DWORD status=0;
    if(received){
        DWORD size=sizeof(status);
        WinHttpQueryHeaders(request,WINHTTP_QUERY_STATUS_CODE|WINHTTP_QUERY_FLAG_NUMBER,
            WINHTTP_HEADER_NAME_BY_INDEX,&status,&size,WINHTTP_NO_HEADER_INDEX);
    }
    if(received && status>=300 && status<400){
        wchar_t location[1024]{};
        DWORD length=sizeof(location);
        if(WinHttpQueryHeaders(request,WINHTTP_QUERY_LOCATION,WINHTTP_HEADER_NAME_BY_INDEX,
                location,&length,WINHTTP_NO_HEADER_INDEX)){
            std::wstring url(location);
            std::wstring tag=trimTag(url);
            if(!tag.empty()){
                result.tag=tag;
                result.url=url;
                result.newer=isNewer(current,tag);
                result.ok=true;
            }
        }
    }
    WinHttpCloseHandle(request);
    WinHttpCloseHandle(connection);
    WinHttpCloseHandle(session);
    return result;
}

inline std::wstring releaseAssetUrl(const std::wstring& tag,const wchar_t* name){
    return L"https://github.com/libook/CatCursor-Windows/releases/download/"+tag+L"/"+name;
}

inline std::wstring versionLabel(const std::wstring& text){
    return (!text.empty()&&(text[0]==L'v'||text[0]==L'V'))?text:L"v"+text;
}

inline void appendUtf8(std::string& out,unsigned cp){
    if(cp<0x80)out.push_back(char(cp));
    else if(cp<0x800){out.push_back(char(0xC0|(cp>>6)));out.push_back(char(0x80|(cp&0x3F)));}
    else if(cp<0x10000){
        out.push_back(char(0xE0|(cp>>12)));out.push_back(char(0x80|((cp>>6)&0x3F)));out.push_back(char(0x80|(cp&0x3F)));
    }else{
        out.push_back(char(0xF0|(cp>>18)));out.push_back(char(0x80|((cp>>12)&0x3F)));
        out.push_back(char(0x80|((cp>>6)&0x3F)));out.push_back(char(0x80|(cp&0x3F)));
    }
}

// Minimal extraction of a top-level JSON string field; enough for the release
// `body` and `tag_name` without pulling in a JSON library.
inline std::wstring jsonStringField(const std::string& json,const char* key){
    const std::string needle=std::string("\"")+key+"\"";
    size_t at=0;
    while((at=json.find(needle,at))!=std::string::npos){
        size_t i=at+needle.size();
        while(i<json.size()&&(json[i]==' '||json[i]=='\t'||json[i]=='\r'||json[i]=='\n'))++i;
        if(i>=json.size()||json[i]!=':'){at+=needle.size();continue;}
        ++i;
        while(i<json.size()&&(json[i]==' '||json[i]=='\t'||json[i]=='\r'||json[i]=='\n'))++i;
        if(i>=json.size()||json[i]!='"')return {};
        ++i;
        std::string bytes;
        while(i<json.size()){
            char c=json[i++];
            if(c=='"')break;
            if(c!='\\'){bytes.push_back(c);continue;}
            if(i>=json.size())break;
            char e=json[i++];
            switch(e){
            case 'n':bytes.push_back('\n');break;
            case 'r':bytes.push_back('\r');break;
            case 't':bytes.push_back('\t');break;
            case 'b':bytes.push_back('\b');break;
            case 'f':bytes.push_back('\f');break;
            case 'u':{
                if(i+4>json.size())return {};
                unsigned cp=0;
                for(int k=0;k<4;k++){
                    char h=json[i++];cp<<=4;
                    if(h>='0'&&h<='9')cp|=unsigned(h-'0');
                    else if(h>='a'&&h<='f')cp|=unsigned(h-'a'+10);
                    else if(h>='A'&&h<='F')cp|=unsigned(h-'A'+10);
                    else return {};
                }
                if(cp>=0xD800&&cp<=0xDBFF&&i+6<=json.size()&&json[i]=='\\'&&json[i+1]=='u'){
                    unsigned low=0;bool ok=true;
                    for(int k=0;k<4;k++){
                        char h=json[i+2+k];low<<=4;
                        if(h>='0'&&h<='9')low|=unsigned(h-'0');
                        else if(h>='a'&&h<='f')low|=unsigned(h-'a'+10);
                        else if(h>='A'&&h<='F')low|=unsigned(h-'A'+10);
                        else{ok=false;break;}
                    }
                    if(ok&&low>=0xDC00&&low<=0xDFFF){cp=0x10000+((cp-0xD800)<<10)+(low-0xDC00);i+=6;}
                }
                appendUtf8(bytes,cp);
                break;
            }
            default:bytes.push_back(e);break;
            }
        }
        if(bytes.empty())return {};
        int n=MultiByteToWideChar(CP_UTF8,0,bytes.data(),int(bytes.size()),nullptr,0);
        if(n<=0)return {};
        std::wstring out(n,L'\0');
        MultiByteToWideChar(CP_UTF8,0,bytes.data(),int(bytes.size()),out.data(),n);
        return out;
    }
    return {};
}

// Release notes are fetched from the GitHub API as an optional enhancement.
// Rate limits or network failures return an empty string and never block the
// version check (which stays on the redirect path above) or the download.
inline std::wstring fetchReleaseNotes(const std::wstring& tag){
    if(tag.empty())return {};
    HINTERNET session=WinHttpOpen(L"CatCursor",WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
        WINHTTP_NO_PROXY_NAME,WINHTTP_NO_PROXY_BYPASS,0);
    if(!session)return {};
    WinHttpSetTimeouts(session,4000,4000,6000,8000);
    HINTERNET connection=WinHttpConnect(session,L"api.github.com",INTERNET_DEFAULT_HTTPS_PORT,0);
    if(!connection){WinHttpCloseHandle(session);return {};}
    const std::wstring path=L"/repos/libook/CatCursor-Windows/releases/tags/"+tag;
    HINTERNET request=WinHttpOpenRequest(connection,L"GET",path.c_str(),nullptr,WINHTTP_NO_REFERER,
        WINHTTP_DEFAULT_ACCEPT_TYPES,WINHTTP_FLAG_SECURE|WINHTTP_FLAG_REFRESH);
    if(!request){WinHttpCloseHandle(connection);WinHttpCloseHandle(session);return {};}
    const wchar_t* headers=L"User-Agent: CatCursor\r\nAccept: application/vnd.github+json\r\n";
    std::string data;
    bool ok=WinHttpSendRequest(request,headers,DWORD(-1),WINHTTP_NO_REQUEST_DATA,0,0,0) &&
            WinHttpReceiveResponse(request,nullptr);
    if(ok){
        DWORD status=0,size=sizeof(status);
        ok=WinHttpQueryHeaders(request,WINHTTP_QUERY_STATUS_CODE|WINHTTP_QUERY_FLAG_NUMBER,
            WINHTTP_HEADER_NAME_BY_INDEX,&status,&size,WINHTTP_NO_HEADER_INDEX)&&status==200;
    }
    while(ok){
        char buffer[8192];
        DWORD count=0;
        if(!WinHttpReadData(request,buffer,sizeof(buffer),&count)||!count)break;
        data.append(buffer,count);
        if(data.size()>1024*1024){data.clear();break;}
    }
    WinHttpCloseHandle(request);
    WinHttpCloseHandle(connection);
    WinHttpCloseHandle(session);
    if(data.empty())return {};
    return jsonStringField(data,"body");
}
} // namespace updates