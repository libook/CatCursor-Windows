@echo off
setlocal
cd /d "%~dp0"
if not exist build mkdir build
if not defined VCToolsInstallDir (
  for /f "usebackq tokens=*" %%i in (`"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do call "%%i\VC\Auxiliary\Build\vcvars64.bat"
)
cl /nologo /O2 /std:c++17 /utf-8 /W4 /wd4244 /wd4838 /wd4458 /wd4459 /wd4457 /wd4996 /wd4456 /wd4100 /wd4189 /EHsc /MT /DUNICODE /D_UNICODE /I"..\..\src" /I"..\..\src\rig" /Fo"build\\" /Fe"build\placement_test.exe" placement_test.cpp ..\..\src\third_party\miniz_tinfl.c /link /SUBSYSTEM:CONSOLE /OPT:REF /OPT:ICF user32.lib gdi32.lib ole32.lib d2d1.lib windowscodecs.lib shcore.lib advapi32.lib xaudio2.lib