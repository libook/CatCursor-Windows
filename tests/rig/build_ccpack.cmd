@echo off
setlocal
cd /d "%~dp0"
if not exist build mkdir build
if not defined VCToolsInstallDir (
  for /f "usebackq tokens=*" %%i in (`"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do call "%%i\VC\Auxiliary\Build\vcvars64.bat"
)
rc /nologo /fo"build\embedded_pack.res" embedded_pack.rc || exit /b 1
cl /nologo /O2 /std:c++17 /utf-8 /W4 /EHsc /MT /DUNICODE /D_UNICODE /D_CRT_SECURE_NO_WARNINGS /I"..\..\src\rig" /Fo"build\\" /Fe"build\ccpack_adapter.exe" ..\..\src\rig\ccpack_adapter.cpp ..\..\src\third_party\miniz_tinfl.c build\embedded_pack.res /link /SUBSYSTEM:CONSOLE /OPT:REF /OPT:ICF d2d1.lib windowscodecs.lib ole32.lib user32.lib gdi32.lib psapi.lib winmm.lib
