# 猫猫光标 · Windows 原生版（CatCursor-Windows）

一款轻量的 Windows 桌面光标动画工具：十二种小猫和小动物住在系统托盘里，追着鼠标跑，点击时挥爪，滚轮时翻滚，拖动时推毛线球，还会跟着系统音量叫出声。

本仓库是独立的 Windows 原生版本，只包含 Windows 相关代码，基于上游 [SpaceX-Vision/CatCursor](https://github.com/SpaceX-Vision/CatCursor) 的 Windows 实现继续维护，采用 [MIT 许可证](LICENSE)。

![十二款皮肤：黑猫、橘猫、三花猫、金渐层、熊喵喵、耄耋、小狗、巴哥犬、腊肠犬、金毛、金丝熊、灰兔](Assets/skins-preview.png)

## 主要特性

- **原生低占用**：C++ 与 Win32 实现，只更新小猫、毛线球和红点所在的分层窗口；运行时无需 WebView2、.NET 或 Node.js。动物动画由内置的 C++ Direct2D 矢量渲染器实时计算，发行包不内嵌预烘焙动画帧，也不需要任何位图资源或 JS 引擎。
- **十二款动态形象**：黑猫、橘猫、三花猫、金渐层、熊喵喵、耄耋、小狗、巴哥犬、腊肠犬、金毛、金丝熊、灰兔，支持小、中、大三档尺寸。金毛模型来自上游 `animals.js`，其余形象保留本地定制细节；全部按 JS 版骨骼、动作曲线和毛色钩子逐一移植，并通过逐帧黄金回归校验。
- **按需运行时烘焙与持久化缓存**：默认实时渲染帧保存在内存 LRU 缓存中；开启「低占用模式（30 帧）」时，渲染出的帧会同时写入 `%LOCALAPPDATA%\CatCursor\frame-cache\`，下次启动直接复用（缓存版本随 exe 修改时间失效，并按数量和体积自动清理）。不播放动画时无需磁盘读写。
- **动物音效与音量互动**：点击时按物种播放叫声，调节系统音量时小猫会探爪叫一声（调高、调低使用不同叫声），轻晃转圈时播放呼噜或喘气循环，静音后停止循环音效。使用内嵌 WAV 与 XAudio2 本地播放，可在托盘菜单或设置窗口开关。
- **三种指针模式**：激光光标（随场景变形的 I 形、双向箭头、十字、禁止圆环、小鱼等）、系统原指针，以及系统原指针加红点叠加层；可在设置窗口切换。
- **原生设置窗口**：右键托盘图标选择「设置…」，可集中调整动物、大小、动物不透明度（10%–100%）、指针模式、形状随场景变化、动物音效、30 帧低占用、开机自启、暂停/恢复；所有更改即时生效并自动保存。
- **激光指针随场景变形**：文本选择为 I 形光柱，调整窗口大小为对应方向的双向箭头，移动为四向箭头，精确选择为十字，不可用为禁止圆环，链接选择为简笔小鱼（嘴尖对准实际点击位置）；箭头、忙碌、帮助等场景保留红点。
- **轻晃与快速晃动**：轻轻左右晃动鼠标触发呼噜转圈，快速晃动触发更快的转圈，带冷却避免连续误触。
- **不遮挡指针与标题栏**：静止和行走时与指针保持约一个字的净空，猫咪和毛线球避开屏幕顶部标题栏按钮区域。
- **真实指针拖动推球**：拖动时保留系统实际光标形状，毛线球退到指针后方保持不透明并自动镜像尾巴方向。
- **触摸板双指滚动翻滚**：直接读取 Windows 精确触摸板触点报告，在 Chrome、Firefox、WorkBuddy 等窗口中同样生效。
- **高权限窗口支持**：可从托盘菜单以管理员身份重启，响应任务管理器等管理员窗口中的鼠标事件。
- **锁屏与休眠恢复**：解锁或从睡眠唤醒后重新应用光标并刷新图层，置顶状态被系统清除时自动恢复。
- **低占用休眠与运行状态**：静止约 8 秒后停留在睡姿、停止绘制并释放位图缓存与 Direct2D 表面，移动鼠标或触摸板滚动会唤醒；托盘提示显示实时 FPS 与最近两秒的最长帧间隔；可选「低占用模式（30 帧）」，开启后同时启用运行时烘焙与磁盘缓存。
- **开机自启**：托盘菜单或设置窗口可选「开机静默自启」（默认关闭，仅写入当前用户注册表启动项）。

## 下载和安装

1. 前往 [Releases](https://github.com/libook/CatCursor-Windows/releases/latest) 下载 `CatCursor-Windows-x64.zip`（完整版不到 4 MB）。
2. 退出旧的猫猫光标，解压并双击运行 `CatCursor.exe`，无需安装。
3. 支持 Windows 10 2004 或更新版本、Windows 11，x64。

程序未进行代码签名，Windows 可能显示安全提示。可在下载目录用 PowerShell 运行 `Get-FileHash .\CatCursor-Windows-x64.zip -Algorithm SHA256`，与 Release 页面提供的 SHA-256 核对。

## 使用说明

- 右键托盘图标：打开「设置…」，在「动物」子菜单切换 12 种形象，调整小/中/大尺寸，切换「指针形状随场景变化」、「动物音效」、「低占用模式（30 帧）」、「开机静默自启」、「以管理员身份重启」、暂停或退出。
- 双击托盘图标：暂停或恢复。
- 左键/右键/中键点击：小猫拍爪并发出对应动物的叫声。
- 滚动滚轮或在精确触摸板上双指滚动：小猫翻滚。
- 按住左键拖动：小猫推毛线球；松手后毛线球滚动淡出。
- 快速左右晃动鼠标，或轻轻左右晃动：小猫转圈；轻晃会播放呼噜/喘气音效。
- 调节系统音量：小猫会根据音量升降探头叫一声；静音后停止循环音效。
- 程序会临时替换常用系统光标（仅「激光光标」模式）。第二个同名进程负责在主进程退出或异常时恢复系统光标；如果两个进程都被强制结束，可在程序目录运行 `CatCursor.exe --restore`，或在「鼠标属性」中重新应用指针方案。
- 设置保存在 `%LOCALAPPDATA%\CatCursor\preferences.txt`，兼容旧版的前四行格式并用追加键保存音效、不透明度与指针模式。诊断日志位于 `%LOCALAPPDATA%\CatCursor\catcursor.log`，只记录启动、退出、锁屏解锁、唤醒等生命周期事件，不记录鼠标位置。
- 「低占用模式（30 帧）」下，当前动物与尺寸的动画帧会在实际用到时实时渲染并写入 `%LOCALAPPDATA%\CatCursor\frame-cache\<exe 时间戳>\`，下次启动自动复用；缓存最多保留 8 个文件（约 160 MB），超过上限时自动删除最旧的缓存文件，切换尺寸或重新编译程序都会生成新的缓存文件。
- 「激光光标」模式会临时替换系统指针；切换到「系统指针」或「系统指针和红点」后立即恢复系统原指针。

## 工作方式与隐私

Windows 版使用 Win32 分层窗口和 C++ Direct2D 原生矢量渲染器，按当前姿势、动作进度与毛色实时绘制动物和毛线球，不再内嵌或解码预烘焙位图。透明窗口允许鼠标事件穿透。程序完全离线运行，只在本地处理鼠标事件，不保存或上传鼠标轨迹，也不修改系统指针方案（仅激光光标模式临时替换常用指针，退出时恢复）。部分使用自绘指针的应用或独占全屏程序可能显示原指针。

动物音效使用内嵌的 44.1 kHz 单声道 PCM WAV，通过 XAudio2 在本地播放。音量互动通过 Windows 核心音频接口只读取默认输出设备的音量与静音状态和变化通知，不创建录音流，不采集、保存或上传任何声音、播放内容或音量历史。

## 从源码构建

需要 Windows 10/11 x64、Visual Studio 2022 或更新版本（安装「使用 C++ 的桌面开发」和 Windows SDK）；不需要 Node.js、npm 或任何第三方包。在项目根目录用 PowerShell 运行：

```powershell
.\Windows\build.ps1
```

构建脚本会依次：

1. 在 `Windows\native` 用 MSVC 编译 `main.cpp`（内含 C++ 动物模型、动作曲线、毛色钩子和 Direct2D 渲染器），链接资源、Common Controls、Direct2D、WIC、XAudio2 与 MMDevice API，生成 `dist\native\CatCursor.exe`（版本资源来自 `Windows\native\app.rc`）。
2. 打包 `dist\CatCursor-Windows-x64.zip`（含 `CatCursor.exe`、`LICENSE`、`README.md`）并输出 SHA-256。

仅修改 C++ 代码时可直接运行 `Windows\native\build.cmd` 重编，无需任何预生成步骤。

验证与性能自测：

```powershell
# 黄金帧回归：以仓库内 JS CatRig 渲染为真值检查原生渲染（需 Node.js 与 Windows/native 的 npm 依赖，仅开发验证用）
node Windows\native\rig\tools\golden_regress.cjs --quick

# 依次测试默认 60 帧、30 帧和静止休眠模式
.\Windows\native\measure.ps1
```

也可以直接运行 `CatCursor.exe --benchmark`、`--benchmark-30`、`--benchmark-idle`，结果写入当前目录的 `benchmark.txt`；这些模式不会修改系统指针。更详细的 Windows 原生实现说明见 [Windows/native/README.md](Windows/native/README.md)。

## 目录结构

- `Windows/native/`：Windows 原生版 C++/Win32 源码与资源，包括 `main.cpp`、实时渲染接入 `graphics.h`、动作元数据 `clips.h`、运行时烘焙缓存 `frame_cache.h`，以及历史烘焙/检查脚本（已不参与默认构建）。
- `Windows/native/rig/`：C++ 原生矢量渲染器与 12 款皮肤移植，桌面程序默认直接使用，详见 [PORTING.md](Windows/native/rig/PORTING.md)。
- `Windows/build.ps1`：完整构建与打包脚本。
- `Resources/`：上游小猫与小动物骨骼和动作脚本（`cat.js`、`calico.js`、`golden.js`、`yarn.js`、`animals.js` 等，作为移植数据来源与黄金回归真值）以及 36 个动物音效 WAV（`Sounds/`）。
- `Assets/`：应用图标与 12 款皮肤预览图。
- `tests/calico.html`：三花猫配色检查页面。

## 许可证

本项目采用 [MIT License](LICENSE)，Copyright (c) 2026 CatCursor contributors。

项目源自 [SpaceX-Vision/CatCursor](https://github.com/SpaceX-Vision/CatCursor) 的 Windows 实现，并包含来自上游社区 PR #13、#14、#20、#23 的 Windows 相关改动；金毛模型（`Resources/animals.js`）与动物音效素材（`Resources/Sounds/`）来自上游 v1.3.0（含 MIT 许可）。原项目及上述贡献同样以 MIT 许可证授权。Windows 独立版本由本仓库维护，问题反馈请前往本仓库 Issues。
