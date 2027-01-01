# 猫猫光标 · Windows 原生版（CatCursor-Windows）

> [!IMPORTANT]
> 本项目已停止维护。后续更新与维护请前往 [snowmanwa/CatCursor-Windows-rust](https://github.com/snowmanwa/CatCursor-Windows-rust)。

**简体中文** · [English](README.en.md)

Windows 10 2004+ / 11 x64 · C++ / Win32 原生 · MIT · 单包约 3 MB

一款轻量的 Windows 桌面光标动画工具：十五种小猫和小动物住在系统托盘里，追着鼠标跑，点击时挥爪，滚轮时翻滚，拖动时推毛线球，还会跟着系统音量叫出声。

[下载最新版](https://github.com/libook/CatCursor-Windows/releases/latest) · [怎么玩](#怎么玩) · [轻量化与性能](#轻量化与性能) · [从源码构建](#从源码构建)

![十五款皮肤：黑猫、橘猫、三花猫、金渐层、熊喵喵、耄耋、小狗、巴哥犬、腊肠犬、金毛、金丝熊、灰兔、银渐层、三花德文、蓝灰英长](Assets/skins-preview.png)

## 目录

- [版本关系](#版本关系)
- [下载和安装](#下载和安装)
- [怎么玩](#怎么玩)
- [轻量化与性能](#轻量化与性能)
- [主要特性](#主要特性)
- [设置、隐私与常见问题](#设置隐私与常见问题)
- [从源码构建](#从源码构建)
- [项目结构](#项目结构)
- [许可证与致谢](#许可证与致谢)

## 版本关系

猫猫光标最初是 [SpaceX-Vision/CatCursor](https://github.com/SpaceX-Vision/CatCursor)（macOS）项目，早期也带有 Windows 代码；原作者后来宣布不再维护 Windows 版，只保留 macOS 版。Windows 版此后由社区独立维护：

- **本仓库 CatCursor-Windows**：独立的 Windows 原生实现（C++ / Win32），只包含 Windows 相关代码。
- **[ICLiuLi/CatCursor4Win](https://github.com/ICLiuLi/CatCursor4Win)**：另一个独立接手的 Windows 实现。本项目从中移植了 v1.8.0 的三只新猫（银渐层、三花德文、蓝灰英长）、重做休息周期、推球四档步态与紧密跟随等新特性。
- **[snowmanwa/CatCursor-Windows-rust](https://github.com/snowmanwa/CatCursor-Windows-rust)**：参考本项目移植的 Rust 下游衍生版，本项目停止维护后由它继续维护和更新。

## 下载和安装

1. 前往 [Releases](https://github.com/libook/CatCursor-Windows/releases/latest) 下载 `CatCursor-Windows-x64.zip`（当前版本约 3.07 MB，内置全部 15 款动物）。
2. 退出旧的猫猫光标，解压并双击运行 `CatCursor.exe`（约 4.1 MB），无需安装。
3. 支持 Windows 10 2004 或更新版本、Windows 11，x64。

程序未进行代码签名，Windows 可能显示安全提示。可在下载目录用 PowerShell 运行 `Get-FileHash .\CatCursor-Windows-x64.zip -Algorithm SHA256`，与 Release 页面提供的 SHA-256 核对。

## 怎么玩

| 你做什么 | 小猫怎么反应 |
| --- | --- |
| 移动鼠标 | 追着鼠标跑，离得远了会跑起来 |
| 点左键、右键或中键 | 挥爪拍一下（不发声） |
| 滚动滚轮，或在精确触摸板上双指滚动 | 翻滚（不发声） |
| 按住左键拖动 | 推毛线球；松手后毛线球滚动淡出（不发声） |
| 轻轻左右晃动 / 快速左右晃动 | 呼噜转圈（带呼噜或喘气循环）/ 更快的转圈（不发声）；带冷却避免误触 |
| 把鼠标停一会儿 | 经典动物约 8 秒后睡下；黑猫、橘猫、银渐层、三花德文、蓝灰英长会走完整的休息周期：坐 → 趴 → 打盹 → 蜷睡或翻身仰睡 → 两段式醒来 |
| 调高 / 调低系统音量 | 探头并叫一声（升降调叫声不同）；静音后停止音效 |
| 双击托盘图标 | 暂停 / 恢复 |

右键托盘图标可以打开「设置…」，切换界面语言、动物、尺寸、不透明度、指针模式、帧率上限、音效、本地烘焙、全屏自动静默、紧密跟随、开机自启和更新等全部选项。更多实现细节见 [docs/windows-native.md](docs/windows-native.md)。

## 轻量化与性能

在 CatCursor 的各实现中，这套性能与体积优化由本项目率先落地，下游 Rust 衍生版也参照本项目方案进行了移植。

本机实测（Intel Ultra 7 258V / Windows 11 / 96 DPI，默认中号、黑猫 + 毛线球）：

| 场景 | 单核 CPU | 帧率 | 私有内存 |
| --- | ---: | ---: | ---: |
| 默认实时矢量渲染 | 约 32% | 60 FPS | 约 35 MB |
| 开启本地烘焙（低 CPU） | 约 11% | 59 FPS | 约 31 MB |
| 深睡（新休息周期五猫） | — | 低帧率呼吸与翻身 | 约 16–17 MB（工作集约 43 MB） |

- **实时矢量渲染，不内嵌预烘焙帧**：C++ / Win32 + Direct2D 实时计算并绘制每一帧，发行包不需要位图帧或 JS 引擎；15 款动物、18,258 帧、493 个动作片段、45 个钩子程序压缩成约 413 KB（原始 568 KB）的内嵌资产包。
- **Direct2D 软件渲染目标**：绕开硬件渲染目标附带的 D3D 设备池（探针约 +28 MB 私有内存），私有内存从约 75.7 MB 降到约 35 MB，帧率从约 35 升到约 60 FPS。
- **本地烘焙（低 CPU，可选）**：在后台把当前动物与尺寸的全部帧烘焙为无损 PNG 缓存，之后直接读取缓存播放；单核占用从约 32% 降到约 11%；缓存最多保留 8 个文件（约 160 MB），程序更新后自动失效重建。
- **多线程烘焙**：默认最多 6 个工作线程动态领帧，主线程统一刷盘并原子替换；黑猫 5,192 帧约 25 秒缩短到 10–11 秒，狗 1,698 帧约 8.3 秒缩短到 3.4–3.6 秒；逐帧确定性画布，重复烘焙的缓存字节一致。
- **深睡内存回收**：经典动物睡下后停止绘制并释放 Direct2D 表面；新休息周期五猫进入深睡时清空帧缓存并把预算收紧到 8 MB / 128 项，醒来恢复；深睡私有内存从约 37.9 MB 降到约 16–17 MB，唤醒首帧约 4–8 ms、醒来动画最大帧间隔约 27–47 ms。
- **按需初始化与释放**：XAudio2 音效引擎、指针恢复进程和光标资源都只在首次真正用到时创建，关闭对应功能即释放。
- **最小发行体积**：15 款动物全部内置，单包约 3 MB（v1.9.1 的 zip 为 3.07 MB）；基于预渲染帧的实现体积要大几十到上百倍（例如 CatCursor4Win 精简版约 112 MB、完整版约 378 MB）。
- **三档帧率调度**：自动高刷（跟随猫所在显示器的刷新率，最高 120 Hz）/ 60 FPS（低占用）/ 30 FPS（极省电）；休息状态使用更低帧率，睡眠后停止绘制。

缓存格式、预算和测量方法等细节见 [docs/windows-native.md](docs/windows-native.md#渲染方式与本地烘焙)。

## 主要特性

### 形象与动作

- **15 款动物形象**：黑猫、橘猫、三花猫、金渐层、熊喵喵、耄耋、小狗、巴哥犬、腊肠犬、金毛、金丝熊、灰兔、银渐层、三花德文、蓝灰英长，支持小、中、大三档尺寸。全部按 JS 版骨骼、动作曲线和毛色钩子逐一移植，并通过逐帧黄金回归校验。
- **重做的休息周期**：黑猫、橘猫、银渐层、三花德文、蓝灰英长停步后自然进入休息流程——停步摆尾、坐姿歪头扫尾、转圈趴下、扇耳、打盹、蜷睡与翻身仰睡、两段式醒来（伸懒腰/直起），也可以从坐姿、趴姿、托腮直接起身跟随。
- **推球四档步态**：按住拖动时按速度切换原地推、慢走推、快走推与奔跑推，带收尾小步；其余十款经典动物保留原有节奏。
- **紧密跟随**：默认关闭，可在设置中按 6 个子项配置（坐姿后直接跟随、趴姿后直接跟随、睡醒后跳过伸展和慢追、停步后就近休息、眩晕转圈时继续跟随、三花德文加快下板），仅对支持新休息周期的五只猫生效。
- **轻晃与快速晃动**：轻轻左右晃动触发呼噜转圈，快速晃动触发更快的转圈，带冷却避免误触。
- **不遮挡指针与标题栏**：静止和行走时与指针保持约一个字的净空，猫咪和毛线球避开屏幕顶部标题栏按钮区域。

### 指针与系统集成

- **三种指针模式**：激光光标、系统原指针、系统原指针 + 红点叠加层。
- **激光指针随场景变形**：文本选择为 I 形光柱，调整窗口大小为对应方向的双向箭头，移动为四向箭头，精确选择为十字，不可用为禁止圆环，链接选择为简笔小鱼（嘴尖对准实际点击位置）；箭头、忙碌、帮助等场景保留红点。
- **真实指针拖动推球**：拖动时保留系统实际光标形状，毛线球退到指针后方、按「动物和毛线球不透明度」设置显示并自动镜像尾巴方向；红点始终不透明。
- **触摸板双指滚动翻滚**：直接读取 Windows 精确触摸板触点报告，在 Chrome、Firefox、WorkBuddy 等窗口中同样生效。
- **高权限窗口支持**：可从托盘菜单以管理员身份重启，响应任务管理器等管理员窗口中的鼠标事件。
- **锁屏与休眠恢复**：解锁或从睡眠唤醒后重新应用光标并刷新图层，置顶状态被系统清除时自动恢复。
- **全屏/游戏自动静默（默认开启）**：独占全屏或无边框全屏窗口在前台时（含全屏视频、浏览器 F11 全屏；普通最大化窗口和窗口化游戏不触发），隐藏小猫、毛线球与红点，恢复系统指针，并暂停监听、音效、音量互动和后台烘焙；退出全屏自动恢复。可在设置或托盘菜单关闭，与手动「暂停」相互独立。检测只基于本机窗口几何、`SHQueryUserNotificationState` 与 DWM，不采集或上传数据。
- **托盘提示**：悬停托盘图标显示实时 FPS 与最近两秒的最长帧间隔；开启本地烘焙后还显示后台烘焙进度。

### 声音与界面

- **动物音效与音量互动**：与 macOS 版一致——调高或调低系统音量时探头叫一声（叫声不同），轻晃转圈播放呼噜或喘气循环，静音后停止音效；点击、滚动、拖动与快速晃动只播放动画，不发声。内嵌 WAV + XAudio2 本地播放，可随时开关。
- **中英文界面**：设置窗口、托盘菜单、动物名与提示文本均支持简体中文 / English；默认简体中文，可在设置窗口顶部即时切换并自动保存。
- **原生设置窗口**：集中调整语言、动物、尺寸、动物和毛线球不透明度（10%–100%）、指针模式、帧率上限、形状随场景变化、动物音效、本地烘焙、全屏自动静默、紧密跟随、开机静默自启、更新提醒与暂停/恢复；更改即时生效并自动保存，右下角显示当前版本号。
- **开机静默自启（安装目录）**：默认关闭。首次开启时选择安装目录（默认 `%LOCALAPPDATA%\Programs`），程序把自身复制到该目录并以 `--startup` 在启动文件夹创建 `CatCursor.lnk` 快捷方式；检测到旧版注册表 Run 启动项时会提示迁移并删除。
- **更新提醒与应用内更新**：默认开启，启动时及之后每 24 小时检查本仓库 GitHub Releases 最新正式版（忽略 draft/prerelease）；发现新版提示「立即更新 / 稍后提醒」，更新窗口显示当前版本、最新版本与发布说明。点击「下载并更新」后下载 `CatCursor-Windows-x64.zip`、按 `checksums.txt` 校验 SHA-256 并核对 exe 版本与产品名，关闭旧版、原地替换并重启；新版启动失败时用 `.bak` 自动恢复；已是最新也可「重新下载」。便携运行时先选择保存位置；托盘与设置均提供「检查更新…」。

### 跨栈动物资产规范

- **跨栈动物资产规范 v1.0**：定义与技术栈无关的 `.ccpack` 资产容器、清单格式、`CCIR` v1 钩子字节码、适配器协议与 L0/L1/L2 一致性测试；15 款皮肤全部由内嵌的 `animals.ccpack` 驱动，转换器、校验器与测试套件在 `spec/`，并提供 Rust M2 与 Mac/JS M3 的接入交接说明。详见 [spec/README.md](spec/README.md)。

## 设置、隐私与常见问题

**隐私**

- 鼠标位置、点击和滚动只在本机用于显示动画，不保存鼠标轨迹，不上传任何数据。
- 唯一的联网行为是更新检查：默认在启动时及每 24 小时请求本仓库 GitHub Releases 的公开版本信息（检查发布说明时访问 GitHub API，点击更新时下载安装包与 `checksums.txt` 并校验 SHA-256）；不发送鼠标事件、音量或偏好设置；关闭「更新提醒」后不发起任何自动检查。
- 音量互动只通过 Windows 核心音频接口读取默认输出设备的音量、静音状态和变化通知，不创建录音流，不采集、保存或上传声音或音量历史。
- 诊断日志 `%LOCALAPPDATA%\CatCursor\catcursor.log` 只记录启动、退出、锁屏解锁、唤醒、帧率、显示刷新率及进出全屏静默等生命周期事件，不记录鼠标位置。
- 仅在激光光标模式下临时替换常用系统指针，退出时恢复；不修改系统指针方案。

**常见问题**

- **强制结束程序后系统指针没恢复？** 激光光标模式下会有一个同名恢复进程负责在主进程退出或异常时恢复系统光标；如果两个进程都被强制结束，在程序目录运行 `CatCursor.exe --restore`，或在「鼠标属性」中重新应用指针方案。
- **某些窗口里还是系统原指针？** 部分使用自绘指针的应用或独占全屏程序可能显示原指针。
- **Windows 提示程序未签名？** 程序未进行代码签名，SmartScreen 可能显示安全提示；可先核对 Release 页面的 SHA-256，再选择继续运行。
- **和 macOS 版有什么不同？** Windows 版用 C++ 原生矢量实时绘制，与 JS 版逐帧渲染存在极小的抗锯齿差异（黄金回归平均 MAE 小于 1.5）；拖动时毛线球跟随鼠标，松开后按速度滚动淡出。详见 [与 Mac 版的区别](docs/windows-native.md#与-mac-版的区别)。

<details>
<summary>设置文件与偏好键名</summary>

设置保存在 `%LOCALAPPDATA%\CatCursor\preferences.txt`，兼容旧版的前四行格式，并以追加键保存：`sounds=`、`opacity=`、`pointer=`、`baked=`、`updates=`、`language=`、`rate=`（`auto|60|30`）、`autoquiet=`（`1|0`，缺失时默认开启）与紧密跟随（`tightfollow`、`tightsit`、`tightprone`、`tightwake`、`tightrest`、`tightdizzy`、`tightboard`）。安装目录记录保存在同目录的 `install.txt`；旧版 `fps=30` 配置会迁移为本地烘焙并默认 60 FPS 上限。

</details>

## 从源码构建

需要 Windows 10/11 x64、Visual Studio 2022 或更新版本（安装「使用 C++ 的桌面开发」和 Windows SDK）。构建与运行不需要 Node.js、npm 或任何外部第三方包（更新包解压使用仓库内置的 [miniz](src/third_party/miniz-LICENSE.txt) `tinfl` 单文件解码器，MIT 许可）。在项目根目录用 PowerShell 运行：

```powershell
.\tools\build.ps1
```

构建脚本会编译 `src/` 下的 C++ 源码生成 `dist\native\CatCursor.exe`，编译并运行放置回归测试（遍历 `coats[]` 中全部动物，检查跟随、顶部围栏、休息与醒来帧的指针净空），再打包 `dist\CatCursor-Windows-x64.zip`（含 `CatCursor.exe`、`LICENSE`、`NOTICE.md`、`README.md`、`README.en.md`）并输出 SHA-256。仅修改 C++ 代码时可直接运行 `tools\build.cmd`。

完整的验证命令与性能自测（`tools\measure.ps1`、`--benchmark` 系列）见 [docs/windows-native.md](docs/windows-native.md)。

<details>
<summary>自动构建与发布（GitHub Actions）</summary>

- 推送 `v*` 标签时，`.github/workflows/release.yml` 自动调用 `tools\build.ps1` 构建，校验标签版本与 `CatCursor.exe` 的 `ProductVersion` 一致，上传 `CatCursor-Windows-x64.zip`、`CatCursor.exe`、`checksums.txt` 并创建 GitHub Release（发布说明取自 `docs/releases/<tag>.md`，缺失时回退为自动生成的说明）。
- 也可在 Actions 页面手动运行 `workflow_dispatch`，只构建并上传 artifact，不创建 Release。
- 发布新版本前先把 `src/app.rc` 的 `FILEVERSION` 更新为对应版本号、在 `docs/releases/` 新增 `<tag>.md` 并提交；先把提交推送到 `main` 并通过 Spec Gates 工作流，再打标签推送。

</details>

## 项目结构

- `src/`：Windows 原生版 C++/Win32 源码与资源，包括 `main.cpp`、实时渲染接入 `graphics.h`、动作元数据 `clips.h`、本地烘焙缓存 `frame_cache.h`、PNG 编解码 `frame_png.h` 与更新检查 `updates.h`。
- `src/rig/`：C++ 动物资产驱动引擎（`ccpack_core.h`/`ccpack_eval.h`）与 15 款皮肤绘制后端，桌面程序默认只加载内嵌 `animals.ccpack`，详见 [PORTING.md](src/rig/PORTING.md) 与 [spec/SPEC.md](spec/SPEC.md)。
- `tools/`：构建与打包脚本 `build.ps1`、性能测试 `measure.ps1`、构建清单生成 `write-build-manifest.cjs`，以及 `rig/` 下的皮肤注册表与放置包络生成工具。
- `tests/rig/`：独立 C++ 适配器 `ccpack_adapter.cpp` 与构建脚本 `build_ccpack.cmd`（供 conformance/benchmark 调用）；`tests/preview/calico.html` 是三花猫配色检查页面。
- `Resources/`：`Sounds/` 为内嵌音效 WAV；`upstream/` 为上游小猫与小动物骨骼和动作脚本（`cat.js`、`calico.js`、`golden.js`、`yarn.js`、`animals.js`，以及新休息周期使用的 `cat_models.cjs`、`silver_rest.cjs`、`breed_rest.cjs` 等），作为转换输入与像素真值来源。
- `spec/`：通用动物资产格式规范 v1.0（`SPEC.md`、`DELIVERABLES.md`、`handoff/` 跨栈交接包）、转换器、夹具、测试、报告与门禁脚本，详见 [spec/README.md](spec/README.md)；唯一运行时资产为 `spec/generated/animals.ccpack` 与 JSON 清单。
- `Assets/`：应用图标与 15 款皮肤预览图。

## 许可证与致谢

本项目采用 [MIT License](LICENSE)，Copyright (c) 2026 CatCursor contributors。上游署名、派生测试真值与发行包资产边界见 [NOTICE.md](NOTICE.md)。

- 项目源自 [SpaceX-Vision/CatCursor](https://github.com/SpaceX-Vision/CatCursor) 的 Windows 实现，并包含来自上游社区 PR #13、#14、#20、#23 的 Windows 相关改动；金毛模型（`Resources/upstream/animals.js`）与动物音效素材（`Resources/Sounds/`）来自上游 v1.3.0（MIT 许可）。
- v1.8.0 的三只新猫（银渐层、三花德文、蓝灰英长）、重做的休息周期、推球四档步态、紧密跟随与相关上游脚本/数据移植自 [ICLiuLi/CatCursor4Win](https://github.com/ICLiuLi/CatCursor4Win)（MIT 许可）。
- 更新包解压使用 [miniz](https://github.com/richgel999/miniz) 的 `tinfl` 单文件解码器（MIT 许可，见 `src/third_party/miniz-LICENSE.txt`）。
- [snowmanwa/CatCursor-Windows-rust](https://github.com/snowmanwa/CatCursor-Windows-rust) 是参考本项目移植的 Rust 下游衍生版。

本项目已停止维护，问题反馈请前往 [snowmanwa/CatCursor-Windows-rust](https://github.com/snowmanwa/CatCursor-Windows-rust) 的 Issues。
