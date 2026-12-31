@echo off
setlocal
cd /d "%~dp0..\src"
if not defined VCToolsInstallDir (
  for /f "usebackq tokens=*" %%i in (`"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do call "%%i\VC\Auxiliary\Build\vcvars64.bat"
)
set OUT=..\dist\native
if not exist "%OUT%" mkdir "%OUT%"
if not exist "%OUT%\obj" mkdir "%OUT%\obj"
node "..\spec\tools\make-embedded-packs.cjs" || exit /b 1
rc /nologo /fo "%OUT%\app.res" app.rc || exit /b 1
cl /nologo /O1 /GL /Gy /std:c++17 /utf-8 /W4 /EHsc /MT /DUNICODE /D_UNICODE /Fo"%OUT%\obj\\" /Fe"%OUT%\CatCursor.exe" main.cpp settings.cpp tray.cpp bake.cpp auto_quiet.cpp input.cpp updates_ui.cpp updater.cpp install_ui.cpp third_party\miniz_tinfl.c "%OUT%\app.res" user32.lib gdi32.lib shell32.lib ole32.lib d2d1.lib windowscodecs.lib shcore.lib advapi32.lib hid.lib wtsapi32.lib comctl32.lib xaudio2.lib mmdevapi.lib winhttp.lib version.lib dwmapi.lib bcrypt.lib uuid.lib /link /LTCG /SUBSYSTEM:WINDOWS /MANIFEST:NO /OPT:REF /OPT:ICF || exit /b 1
node "..\tools\write-build-manifest.cjs" || exit /b 1
