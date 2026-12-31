# 猫猫光标 · Windows 原生版（CatCursor-Windows）

**简体中文** · [English](README.en.md)

一款轻量的 Windows 桌面光标动画工具：十五种小猫和小动物住在系统托盘里，追着鼠标跑，点击时挥爪，滚轮时翻滚，拖动时推毛线球，还会跟着系统音量叫出声。

本仓库是独立的 Windows 原生版本，只包含 Windows 相关代码，基于上游 [SpaceX-Vision/CatCursor](https://github.com/SpaceX-Vision/CatCursor) 的 Windows 实现继续维护，采用 [MIT 许可证](LICENSE)。

![十五款皮肤：黑猫、橘猫、三花猫、金渐层、熊喵喵、耄耋、小狗、巴哥犬、腊肠犬、金毛、金丝熊、灰兔、银渐层、三花德文、蓝灰英长](Assets/skins-preview.png)

## 目录

- [主要特性](#主要特性)
- [下载和安装](#下载和安装)
- [使用说明](#使用说明)
- [工作方式与隐私](#工作方式与隐私)
- [从源码构建](#从源码构建)
- [目录结构](#目录结构)
- [许可证](#许可证)

## 主要特性

- **原生低占用**：C++ 与 Win32 实现，只更新小猫、毛线球和红点所在的分层窗口；运行时无需 WebView2、.NET 或 Node.js。动物动画由内置的 C++ Direct2D 矢量渲染器实时计算，发行包不内嵌预烘焙动画帧，也不需要任何位图资源或 JS 引擎。
- **十五款动态形象**：黑猫、橘猫、三花猫、金渐层、熊喵喵、耄耋、小狗、巴哥犬、腊肠犬、金毛、金丝熊、灰兔、银渐层、三花德文、蓝灰英长，支持小、中、大三档尺寸。金毛模型来自上游 `animals.js`，其余形象保留本地定制细节；全部按 JS 版骨骼、动作曲线和毛色钩子逐一移植，并通过逐帧黄金回归校验。银渐层、三花德文、蓝灰英长新增了尾部半径与形状、腿部分段、前肢间距、贴地桥接、肢体定义与瞳孔闭合等渲染细节。
- **重做的休息周期与推球步态**：黑猫、橘猫、银渐层、三花德文、蓝灰英长使用新的休息状态机——停步摆尾、坐姿歪头扫尾、转圈趴下、扇耳、打盹、蜷睡与翻身仰睡、两段式醒来（伸懒腰/直起）以及从坐姿/趴姿/托腮直接起身跟随；推毛线球分档为原地推、慢走推、快走推与奔跑推，并带收尾小步。其余十款经典动物保留原有休息与推球节奏。
- **全屏/游戏自动静默**：默认开启。检测到独占全屏或无边框全屏窗口占据前台时（含全屏视频、浏览器 F11 全屏），自动隐藏小猫、毛线球与红点，恢复系统指针，并暂停鼠标/触摸板监听、音效、音量互动和后台烘焙；退出全屏后自动恢复。普通最大化窗口和窗口化游戏不会被当作全屏。可在设置窗口或托盘菜单关闭；与手动「暂停」相互独立，全屏期间手动暂停不影响退出全屏后的继续隐藏。检测基于本机前台窗口几何、`SHQueryUserNotificationState` 与 DWM，不采集或上传任何数据。
- **本地烘焙模式（低 CPU）**：默认由 C++ 原生矢量实时渲染，帧保存在内存 LRU 缓存中；在设置或托盘菜单勾选「使用本地烘焙数据（低 CPU）」后，程序会在后台把当前动物与尺寸的全部帧（含毛线球）在本机烘焙为无损 PNG 并保存到 `%LOCALAPPDATA%\CatCursor\frame-cache\`：经典动物 1698 帧，新休息周期五猫 5192–5554 帧，完成后播放直接解码本地烘焙帧。默认实时矢量渲染约 32% 单核 / 60 FPS，烘焙后约 11% 单核 / 59 FPS，私有内存由约 35 MiB 降至约 31 MiB（不同机器与尺寸会有差异；原生矢量光栅化已改用 D2D 软件渲染目标，固定基线明显降低，本地烘焙主要进一步降低 CPU）。烘焙进度显示在设置窗口底部和托盘提示中；烘焙期间仍可正常使用（未完成的帧实时渲染）。已烘焙的动物/尺寸再次切换或下次启动直接复用；缓存最多保留 8 个文件（总量约 160 MB 上限），超过上限或程序更新时自动清理旧的缓存文件。
- **帧率上限**：托盘菜单与设置窗口提供「自动高刷（推荐）」「60 FPS（低占用）」「30 FPS（极省电）」三档。自动模式跟随猫所在显示器的当前刷新率（最高 120 Hz，查询失败或高精度定时器不可用时回退 60 Hz）；趴下、坐、睡等休息状态仍沿用更低帧率，睡眠后停止绘制。帧率设置与「使用本地烘焙数据（低 CPU）」相互独立，切换帧率不会清空缓存或触发重新烘焙。
- **动物音效与音量互动**：与 macOS 版保持一致——调节系统音量时小猫会探爪叫一声（调高、调低使用不同叫声），轻晃转圈时播放呼噜或喘气循环，静音后停止音效；点击、滚动、拖动与快速晃动只播放动画，不发声。使用内嵌 WAV 与 XAudio2 本地播放，可在托盘菜单或设置窗口开关；XAudio2 引擎与声源在首次需要播放时初始化，关闭音效时停止播放并释放引擎资源，再次开启后首次播放会重新初始化。
- **三种指针模式**：激光光标（随场景变形的 I 形、双向箭头、十字、禁止圆环、小鱼等）、系统原指针，以及系统原指针加红点叠加层；可在设置窗口切换。
- **中英文界面**：设置窗口、托盘菜单、下拉选项、动物名与提示文本均支持简体中文 / English；默认简体中文，可在设置窗口顶部的「语言」即时切换并自动保存。
- **更新提醒与应用内更新**：默认开启，启动时和之后每 24 小时查询本仓库 GitHub Releases 的最新正式版（忽略 draft/prerelease）；发现新版时弹出提示，可选择「立即更新」或「稍后提醒」（24 小时后再次检查）。更新窗口显示当前版本、最新版本与发布说明（发布说明获取失败时静默省略），点击「下载并更新」后下载 `CatCursor-Windows-x64.zip`、按 Release 的 `checksums.txt` 校验 SHA-256、校验 exe 版本与产品名，然后关闭旧版、原地替换并自动重启；新版本启动失败时用 `.bak` 自动恢复旧版；已是最新也可「重新下载」。从压缩包或临时目录运行（便携运行）时会先让用户选择保存位置；手动打开新版时若发现已记住的旧安装，可选择「更新原安装位置」或「仅运行这一次」。托盘与设置窗口均提供「检查更新…」。可在设置窗口关闭「更新提醒」，关闭后不发起自动检查请求，也不上传任何本机数据。
- **原生设置窗口**：右键托盘图标选择「设置…」，可集中调整语言、动物、大小、动物和毛线球不透明度（10%–100%）、指针模式、帧率上限、形状随场景变化、动物音效、使用本地烘焙数据（低 CPU）、全屏/游戏自动静默、紧密跟随、开机静默自启、更新提醒、检查更新…、暂停/恢复；所有更改即时生效并自动保存；窗口右下角显示当前版本号（取自 exe 版本资源，如 `v1.9.0`）。
- **紧密跟随**：设置窗口提供「紧密跟随」分组与 6 个子项：坐姿后直接跟随、趴姿后直接跟随、睡醒后跳过伸展和慢追、停步后就近休息、眩晕转圈时继续跟随、三花德文加快下板；总开关默认关闭，子项默认勾选前三个。仅对支持新休息周期的动物生效，其他动物在设置中置灰；总开关开启后加快跟随后直接跟随速度并跳过部分慢速收尾，全部选项持久化到 `preferences.txt`。
- **激光指针随场景变形**：文本选择为 I 形光柱，调整窗口大小为对应方向的双向箭头，移动为四向箭头，精确选择为十字，不可用为禁止圆环，链接选择为简笔小鱼（嘴尖对准实际点击位置）；箭头、忙碌、帮助等场景保留红点。
- **轻晃与快速晃动**：轻轻左右晃动鼠标触发呼噜转圈，快速晃动触发更快的转圈，带冷却避免连续误触。
- **不遮挡指针与标题栏**：静止和行走时与指针保持约一个字的净空，猫咪和毛线球避开屏幕顶部标题栏按钮区域。
- **真实指针拖动推球**：拖动时保留系统实际光标形状，毛线球退到指针后方、按「动物和毛线球不透明度」设置显示并自动镜像尾巴方向；红点始终不透明。
- **触摸板双指滚动翻滚**：直接读取 Windows 精确触摸板触点报告，在 Chrome、Firefox、WorkBuddy 等窗口中同样生效。
- **高权限窗口支持**：可从托盘菜单以管理员身份重启，响应任务管理器等管理员窗口中的鼠标事件。
- **锁屏与休眠恢复**：解锁或从睡眠唤醒后重新应用光标并刷新图层，置顶状态被系统清除时自动恢复。
- **低占用休眠与运行状态**：经典动物静止约 8 秒后停留在睡姿；新休息周期五猫会在停步后自然进入坐、趴、打盹/睡眠与翻身的循环。经典动物进入静息睡姿后停止绘制并释放位图缓存与 Direct2D 表面；五只新休息周期猫进入稳定深睡时清空一次帧缓存并把缓存预算收紧到 8 MB / 128 项，醒来恢复默认预算（实时 32 MB / 4096 项，烘焙 16 MB / 512 项），不关闭 Direct2D 表面也不打断呼吸与翻身动画。实测深睡阶段私有内存约 15–16 MiB、工作集约 43 MiB，模拟移动唤醒首帧约 4–8 ms、醒来动画窗口最大帧间隔约 27–47 ms。移动鼠标或触摸板滚动会唤醒，其中睡眠中轻微移动鼠标会完整播放两段式伸懒腰唤醒动画、大幅或快速移动则快速起身；托盘提示显示实时 FPS 与最近两秒的最长帧间隔；开启「使用本地烘焙数据（低 CPU）」后还会显示后台烘焙进度。
- **开机自启（安装目录）**：托盘菜单或设置窗口可选「开机静默自启」（默认关闭）。首次开启时选择安装目录（默认 `%LOCALAPPDATA%\Programs`），程序把自身复制到该目录并以 `--startup` 参数在启动文件夹创建 `CatCursor.lnk` 快捷方式；安装记录保存在独立文件 `%LOCALAPPDATA%\CatCursor\install.txt`。从临时目录或压缩包运行时不会改动已记住的安装位置。若检测到旧版本的注册表 Run 启动项，会提示迁移并删除旧项。

## 下载和安装

1. 前往 [Releases](https://github.com/libook/CatCursor-Windows/releases/latest) 下载 `CatCursor-Windows-x64.zip`（完整版不到 4 MB）。
2. 退出旧的猫猫光标，解压并双击运行 `CatCursor.exe`，无需安装。
3. 支持 Windows 10 2004 或更新版本、Windows 11，x64。

程序未进行代码签名，Windows 可能显示安全提示。可在下载目录用 PowerShell 运行 `Get-FileHash .\CatCursor-Windows-x64.zip -Algorithm SHA256`，与 Release 页面提供的 SHA-256 核对。

## 使用说明

- 右键托盘图标：打开「设置…」，可切换界面语言，在「动物」子菜单切换 15 种形象，调整小/中/大尺寸、动物和毛线球不透明度，在「帧率上限」子菜单选择自动高刷（推荐）/ 60 FPS（低占用）/ 30 FPS（极省电），切换「指针形状随场景变化」、「动物音效」、「使用本地烘焙数据（低 CPU）」、「全屏/游戏自动静默」、「紧密跟随」、「开机静默自启」、「更新提醒」、「检查更新…」、「以管理员身份重启」、暂停或退出；「检查更新…」下方以灰色文字显示当前版本号（如「当前版本 v1.9.0」）。
- 双击托盘图标：暂停或恢复。
- 左键/右键/中键点击：小猫拍爪（不发声）。
- 滚动滚轮或在精确触摸板上双指滚动：小猫翻滚（不发声）。
- 按住左键拖动：小猫推毛线球；松手后毛线球滚动淡出（不发声）。
- 快速左右晃动鼠标，或轻轻左右晃动：小猫转圈；轻晃会播放呼噜/喘气循环，快速晃动不发声。
- 调节系统音量：小猫会根据音量升降探头并叫一声；静音后停止音效。
- 程序仅在激光光标模式下临时替换常用系统光标；恢复进程和光标资源在首次真正替换系统指针时按需创建，系统指针或红点模式下不常驻。第二个同名进程负责在主进程退出或异常时恢复系统光标；如果两个进程都被强制结束，可在程序目录运行 `CatCursor.exe --restore`，或在「鼠标属性」中重新应用指针方案。
- 设置保存在 `%LOCALAPPDATA%\CatCursor\preferences.txt`，兼容旧版的前四行格式并用追加键保存音效、不透明度、指针模式、烘焙模式、更新提醒、界面语言、帧率上限（`rate=auto|60|30`）、全屏自动静默（`autoquiet=1|0`，缺失时默认开启）与紧密跟随（`tightfollow`、`tightsit`、`tightprone`、`tightwake`、`tightrest`、`tightdizzy`、`tightboard`）。安装目录记录保存在同目录的 `install.txt`。诊断日志位于 `%LOCALAPPDATA%\CatCursor\catcursor.log`，只记录启动、退出、锁屏解锁、唤醒、帧率、显示刷新率及进入/退出全屏静默等生命周期事件，不记录鼠标位置。
- 开启「全屏/游戏自动静默」（默认开启）后，当独占全屏或无边框全屏窗口位于前台（全屏视频、浏览器 F11 也算）时，程序会进入全屏静默：完全隐藏小猫、毛线球和红点，恢复系统指针，并停止监听、音效与后台烘焙；退出全屏后自动恢复。普通最大化窗口和窗口化游戏不会触发。全屏期间也可在设置或托盘菜单关闭该功能，立即退出静默；手动暂停/恢复与自动静默相互独立。
- 开启「使用本地烘焙数据（低 CPU）」后，程序会在后台为当前动物和当前尺寸烘焙全部帧（经典动物 1698 帧：16 个动作分段共 1634 帧加毛线球正反两向 64 帧；新休息周期五猫 5192–5554 帧：含经典动作与新增休息/推球动作片段及毛线球），写入 `%LOCALAPPDATA%\CatCursor\frame-cache\<exe 时间戳>\<coat>_<scale×10000>.bin` 与 `ball_<scale×10000>.bin`。烘焙完成前当前新帧仍由实时渲染兜底；完成后自动切换为读取本地烘焙帧并释放矢量渲染表面。实时模式下切换动物或尺寸会清空旧的帧缓存；烘焙模式切换目标会取消旧任务并重新烘焙，同一组合下次启动直接复用。缓存最多保留 8 个文件、总量超过约 160 MB 时自动删除最旧的非当前文件；程序更新后缓存目录会随 exe 时间戳自动失效重建；关闭烘焙模式时会关闭缓存文件句柄并释放 WIC 解码工厂。
- 「激光光标」模式会临时替换系统指针；切换到「系统指针」或「系统指针和红点」后立即恢复系统原指针。

## 工作方式与隐私

Windows 版默认使用 Win32 分层窗口和 C++ Direct2D 原生矢量渲染器（D2D 软件渲染目标，避免硬件渲染目标的 D3D 设备池占用），按当前姿势、动作进度与毛色实时绘制动物和毛线球，不内嵌预烘焙位图；开启「使用本地烘焙数据（低 CPU）」后则在用户本机把当前动物和尺寸的帧烘焙成无损 PNG 缓存，运行时直接解码本地缓存，大幅降低 CPU 占用。透明窗口允许鼠标事件穿透。「更新提醒」默认开启，可在设置窗口关闭；开启时启动及每 24 小时查询 GitHub Releases 最新正式版（向 GitHub 请求公开的版本重定向信息；检查更新说明时访问 GitHub API；点击更新时从本仓库 GitHub Releases 下载安装包与 `checksums.txt`，并校验 SHA-256），不发送鼠标事件、音量或偏好设置，关闭后不发起自动更新检查请求。除此之外程序离线运行，只在本地处理鼠标事件，不保存或上传鼠标轨迹，也不修改系统指针方案（仅激光光标模式临时替换常用指针，退出时恢复）。部分使用自绘指针的应用或独占全屏程序可能显示原指针。

动物音效使用内嵌的 44.1 kHz 单声道 PCM WAV，通过 XAudio2 在本地播放。音量互动通过 Windows 核心音频接口只读取默认输出设备的音量与静音状态和变化通知，不创建录音流，不采集、保存或上传任何声音、播放内容或音量历史。

## 从源码构建

需要 Windows 10/11 x64、Visual Studio 2022 或更新版本（安装「使用 C++ 的桌面开发」和 Windows SDK）；不需要 Node.js、npm 或任何外部第三方包（更新包解压使用仓库内置的 [miniz](src/third_party/miniz-LICENSE.txt) `tinfl` 单文件解码器，MIT 许可）。在项目根目录用 PowerShell 运行：

```powershell
.\tools\build.ps1
```

构建脚本会依次：

1. 在 `src/` 用 MSVC 编译 `main.cpp`（内含 C++ 动物模型、动作曲线、毛色钩子和 Direct2D 渲染器），链接资源、Common Controls、Direct2D、WIC、XAudio2、MMDevice API、WinHTTP、Version API 与 DWM API，生成 `dist\native\CatCursor.exe`（版本资源来自 `src\app.rc`）。
2. 编译并运行放置回归测试（`tests\native\placement_test.cpp`），遍历 `coats[]` 中全部动物，检查跟随、顶部围栏、休息与醒来帧的指针净空，避免以后新增动物遗漏放置约束。
3. 打包 `dist\CatCursor-Windows-x64.zip`（含 `CatCursor.exe`、`LICENSE`、`NOTICE.md`、`README.md`、`README.en.md`）并输出 SHA-256。

仅修改 C++ 代码时可直接运行 `tools\build.cmd` 重编，无需任何预生成步骤。

验证与性能自测：

```powershell
# 放置回归（遍历全部皮肤，验证指针净空与顶部围栏；build.ps1 会自动运行）
.\tests\native\build_test.cmd; .\tests\native\build\placement_test.exe

# 通用动物资产包冷校验：重算转换结果并与 spec\generated\animals.ccpack / 清单逐字节比对
node spec\tools\convert-assets.cjs --skins all --classic-variants rabbit,dog,pug,dachshund,hamster,panda,maodie,retriever --out spec\generated --name animals --check

# 体积预算校验（包 raw/DEFLATE 与 3.8MB 发行 zip 硬上限）
node spec\tools\check-size-gate.cjs

# 兼容性、未知能力跳过与成对回滚验证
node spec\tools\verify-compat-gates.cjs

# 规范 v1.0 交付物/许可/哈希/发行包内容审计（完整运行还会冷跑转换器 --check）
node spec\tools\audit-v1.cjs

# 依次测试默认实时渲染、本地烘焙读取和静止休眠模式（加 -Sleep 追加约 65 秒的深睡与唤醒测量）
.\tools\measure.ps1
.\tools\measure.ps1 -Sleep
```

也可以直接运行 `CatCursor.exe --benchmark`、`--benchmark-baked`、`--benchmark-idle` 或 `--benchmark-sleep`，结果写入当前目录的 `benchmark.txt`；这些模式不会修改系统指针。`--benchmark-sleep` 前 60 秒保持静止以覆盖新休息周期猫约 46 秒进入的深睡，第 60 秒模拟移动唤醒并继续运行约 5 秒，额外输出 `sleep_observed`、`sleep_first_s`、`wake_first_frame_ms`（唤醒触发到首帧显示的毫秒数）与 `wake_max_gap_ms`（唤醒窗口内最大帧间隔）。`--benchmark-baked` 读取已由本地烘焙模式生成的 cache，若目标尺寸的 cache 尚不存在会退回实时渲染，因此请先运行一次程序并开启本地烘焙模式（或在首次烘焙完成后再测）。更详细的 Windows 原生实现说明见 [docs/windows-native.md](docs/windows-native.md)。

### GitHub Actions 自动构建与发布

仓库包含 `.github/workflows/release.yml`，使用 GitHub 托管的 `windows-latest` 运行器：

- 推送 `v*` 标签（例如 `v1.6.0`）时，自动调用 `tools\build.ps1` 构建，校验标签版本与 `CatCursor.exe` 的 `ProductVersion` 一致，上传 `CatCursor-Windows-x64.zip`、`CatCursor.exe`、`checksums.txt` 构建产物，并创建对应的 GitHub Release（发布说明取自 `docs/releases/<tag>.md`，同版本说明文件缺失时回退为 GitHub 自动生成的说明）。
- 也可以在 Actions 页面手动运行 `workflow_dispatch`，只构建并上传 Actions artifact，不创建 Release。
- 发布新版本前请先把 `src/app.rc` 中的 `FILEVERSION` 更新为对应版本号、在 `docs/releases/` 下新增 `<tag>.md` 发布说明并提交；先把提交推送到 `main` 并等该提交的 Spec Gates 工作流通过，再打标签推送（`release.yml` 会先校验标签提交在 `main` 的历史中，不在则直接失败）：

```powershell
git tag v1.6.0
git push origin v1.6.0
```

## 目录结构

- `src/`：Windows 原生版 C++/Win32 源码与资源，包括 `main.cpp`、实时渲染接入 `graphics.h`、动作元数据 `clips.h`、本地烘焙缓存 `frame_cache.h`、PNG 编解码 `frame_png.h` 与更新检查 `updates.h`。
- `src/rig/`：C++ 动物资产驱动引擎（`ccpack_core.h`/`ccpack_eval.h`）与 15 款皮肤绘制后端，桌面程序默认只加载内嵌 `animals.ccpack`，详见 [PORTING.md](src/rig/PORTING.md) 与 [spec/SPEC.md](spec/SPEC.md)。
- `tools/`：构建与打包脚本 `build.ps1`、性能测试 `measure.ps1`、构建清单生成 `write-build-manifest.cjs`，以及 `rig/` 下的皮肤注册表与放置包络生成工具。
- `tests/rig/`：独立 C++ 适配器 `ccpack_adapter.cpp` 与构建脚本 `build_ccpack.cmd`（供 conformance/benchmark 调用）；`tests/preview/calico.html` 是三花猫配色检查页面。
- `Resources/`：`Sounds/` 为内嵌音效 WAV；`upstream/` 为上游小猫与小动物骨骼和动作脚本（`cat.js`、`calico.js`、`golden.js`、`yarn.js`、`animals.js`，以及新休息周期使用的 `cat_models.cjs`、`silver_rest.cjs`、`breed_rest.cjs` 等），作为转换输入与像素真值来源。
- `spec/`：通用动物资产格式规范 v1.0（`SPEC.md`、`DELIVERABLES.md`、`handoff/` 跨栈交接包）、转换器、夹具、测试、报告与门禁脚本，详见 [spec/README.md](spec/README.md)；唯一运行时资产为 `spec/generated/animals.ccpack` 与 JSON 清单。
- `Assets/`：应用图标与 15 款皮肤预览图。

## 许可证

本项目采用 [MIT License](LICENSE)，Copyright (c) 2026 CatCursor contributors。上游署名、派生测试真值与发行包资产边界见 [NOTICE.md](NOTICE.md)。

项目源自 [SpaceX-Vision/CatCursor](https://github.com/SpaceX-Vision/CatCursor) 的 Windows 实现，并包含来自上游社区 PR #13、#14、#20、#23 的 Windows 相关改动；金毛模型（`Resources/upstream/animals.js`）与动物音效素材（`Resources/Sounds/`）来自上游 v1.3.0（含 MIT 许可）。v1.8.0 的三只新猫（银渐层、三花德文、蓝灰英长）、重做的休息周期、推球四档步态、紧密跟随与相关上游脚本/数据移植自 [ICLiuLi/CatCursor4Win](https://github.com/ICLiuLi/CatCursor4Win)（MIT 许可）。更新包解压使用 [miniz](https://github.com/richgel999/miniz) 的 `tinfl` 单文件解码器（MIT 许可，见 `src/third_party/miniz-LICENSE.txt`）。原项目及上述贡献同样以 MIT 许可证授权。Windows 独立版本由本仓库维护，问题反馈请前往本仓库 Issues。
