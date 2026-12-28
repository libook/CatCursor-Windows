# 猫猫光标 · Windows 原生版（CatCursor-Windows）

一款轻量的 Windows 桌面光标动画工具：小猫住在系统托盘里，追着鼠标跑，点击时挥爪，滚轮时翻滚，拖动时推毛线球。

本仓库是独立的 Windows 原生版本，只包含 Windows 相关代码，基于上游 [SpaceX-Vision/CatCursor](https://github.com/SpaceX-Vision/CatCursor) 的 Windows 实现继续维护，采用 [MIT 许可证](LICENSE)。

![六款皮肤：黑猫、橘猫、三花猫、金渐层、熊喵喵、耄耋](Assets/skins-preview.png)

## 主要特性

- **原生低占用**：C++ 与 Win32 实现，只更新小猫和毛线球所在的两个分层窗口；运行时无需 WebView2、.NET 或 Node.js。
- **六款动态皮肤**：黑猫、橘猫、三花猫、金渐层、熊喵喵、耄耋，支持小、中、大三档尺寸。
- **激光指针随场景变形**：文本选择为 I 形光柱，调整窗口大小为对应方向的双向箭头，移动为四向箭头，精确选择为十字，不可用为禁止圆环，链接选择为小老鼠（鼻尖对准实际点击位置）；箭头、忙碌、帮助等场景保留红点。
- **不遮挡指针与标题栏**：静止和行走时与指针保持约一个字的净空，猫咪和毛线球避开屏幕顶部标题栏按钮区域。
- **真实指针拖动推球**：拖动时保留系统实际光标形状，毛线球退到指针后方保持不透明并自动镜像尾巴方向。
- **触摸板双指滚动翻滚**：直接读取 Windows 精确触摸板触点报告，在 Chrome、Firefox、WorkBuddy 等窗口中同样生效。
- **高权限窗口支持**：可从托盘菜单以管理员身份重启，响应任务管理器等管理员窗口中的鼠标事件。
- **锁屏与休眠恢复**：解锁或从睡眠唤醒后重新应用光标并刷新图层，置顶状态被系统清除时自动恢复。
- **低占用休眠**：静止约 8 秒后停留在睡姿、停止绘制并释放位图缓存，移动鼠标或触摸板滚动会唤醒；托盘菜单可选「低占用模式（30 帧）」。
- **开机自启**：托盘菜单可选「开机静默自启」（默认关闭，仅写入当前用户注册表启动项）。

## 下载和安装

1. 前往 [Releases](https://github.com/libook/CatCursor-Windows/releases/latest) 下载 `CatCursor-Windows-x64.zip`。
2. 退出旧的猫猫光标，解压并双击运行 `CatCursor.exe`，无需安装。
3. 支持 Windows 10 2004 或更新版本、Windows 11，x64。

程序未进行代码签名，Windows 可能显示安全提示。可在下载目录用 PowerShell 运行 `Get-FileHash .\CatCursor-Windows-x64.zip -Algorithm SHA256`，与 Release 页面提供的 SHA-256 核对。

## 使用说明

- 右键托盘图标：切换皮肤、尺寸、「指针形状随场景变化」、「低占用模式（30 帧）」、「开机静默自启」、「以管理员身份重启」、暂停或退出。
- 双击托盘图标：暂停或恢复。
- 左键/右键/中键点击：小猫拍爪。
- 滚动滚轮或在精确触摸板上双指滚动：小猫翻滚。
- 按住左键拖动：小猫推毛线球；松手后毛线球滚动淡出。
- 快速左右晃动鼠标：小猫转圈。
- 程序会临时替换常用系统光标。第二个同名进程负责在主进程退出或异常时恢复系统光标；如果两个进程都被强制结束，可在程序目录运行 `CatCursor.exe --restore`，或在「鼠标属性」中重新应用指针方案。
- 设置保存在 `%LOCALAPPDATA%\CatCursor\preferences.txt`。诊断日志位于 `%LOCALAPPDATA%\CatCursor\catcursor.log`，只记录启动、退出、锁屏解锁、唤醒等生命周期事件，不记录鼠标位置。

## 工作方式与隐私

Windows 版使用 Win32 和 Windows 图像处理组件（WIC）按需解码预烘焙动画帧，透明窗口允许鼠标事件穿透。程序完全离线运行，只在本地处理鼠标事件，不保存或上传鼠标轨迹，也不修改系统指针方案。部分使用自绘指针的应用或独占全屏程序可能显示原指针。

## 从源码构建

需要 Windows 10/11 x64、Visual Studio 2022 或更新版本（安装「使用 C++ 的桌面开发」和 Windows SDK）、Node.js 与 npm。在项目根目录用 PowerShell 运行：

```powershell
.\Windows\build.ps1
```

构建脚本会依次：

1. 在 `Windows\native` 执行 `npm ci`，安装锁定版本的公共依赖 `@napi-rs/canvas`（仅构建时需要，运行时不需要 Node.js）。
2. 运行 `node bake.cjs ..\..\dist\native`，从仓库内的 `Resources/*.js` 和 `Assets/AppIcon.ico` 烘焙六款皮肤共 9592 帧动画及资源头文件。
3. 用 MSVC 编译 `Windows\native\main.cpp`，生成 `dist\native\CatCursor.exe`（版本资源来自 `Windows\native\app.rc`）。
4. 打包 `dist\CatCursor-Windows-x64.zip`（含 `CatCursor.exe`、`LICENSE`、`README.md`）并输出 SHA-256。

仅修改 C++ 代码时，可复用已有帧数据快速重编：

```powershell
.\Windows\native\build.cmd quick
```

验证与性能自测：

```powershell
# 校验烘焙出的帧表与 PNG 解码
cd Windows\native
node check-atlas.cjs

# 依次测试默认 60 帧、30 帧和静止休眠模式
cd ..\..
.\Windows\native\measure.ps1
```

也可以直接运行 `CatCursor.exe --benchmark`、`--benchmark-30`、`--benchmark-idle`，结果写入当前目录的 `benchmark.txt`；这些模式不会修改系统指针。更详细的 Windows 原生实现说明见 [Windows/native/README.md](Windows/native/README.md)。

## 目录结构

- `Windows/native/`：Windows 原生版 C++/Win32 源码、资源、烘焙与检查脚本。
- `Windows/build.ps1`：完整构建与打包脚本。
- `Resources/`：小猫骨骼与动作脚本（`cat.js`、`calico.js`、`golden.js`、`yarn.js`），用于构建时烘焙动画帧。
- `Assets/`：应用图标与皮肤预览图。
- `tests/calico.html`：三花猫配色检查页面。

## 许可证

本项目采用 [MIT License](LICENSE)，Copyright (c) 2026 CatCursor contributors。

项目源自 [SpaceX-Vision/CatCursor](https://github.com/SpaceX-Vision/CatCursor) 的 Windows 实现，并包含来自上游社区 PR #13、#14、#20、#23 的 Windows 相关改动；原项目及上述贡献同样以 MIT 许可证授权。Windows 独立版本由本仓库维护，问题反馈请前往本仓库 Issues。