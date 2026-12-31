# 猫猫光标 · Windows 原生版 v1.8.2

适用于 Windows 10 / 11 x64。先退出旧版，再解压并运行 CatCursor.exe。无需安装 WebView2、.NET 或 Node.js。程序未签名。

- 右键托盘猫咪打开「设置…」可调整界面语言（简体中文 / English）、15 种动物、小/中/大三档尺寸、动物和毛线球不透明度（10%–100%）、指针模式、帧率上限、形状随场景变化、动物音效、使用本地烘焙数据（低 CPU）、全屏/游戏自动静默、紧密跟随（含 6 个子项）、开机静默自启、更新提醒、检查更新…、暂停/恢复与关闭；托盘菜单的「动物」子菜单和「帧率上限」子菜单也可直接切换。双击托盘图标暂停或继续，右键选择「退出」关闭。设置窗口、菜单、下拉项、动物名和提示文本均支持中英文切换，默认简体中文并自动保存语言偏好。
- 「全屏/游戏自动静默」默认开启，可在设置窗口和托盘菜单关闭。检测到独占全屏或无边框全屏窗口位于前台时（含全屏视频与浏览器 F11 全屏，普通最大化窗口和窗口化游戏不算），程序会完全隐藏小猫、毛线球与红点并恢复系统指针，同时暂停输入监听、音效、音量互动和后台烘焙；退出全屏后自动恢复。全屏期间手动暂停/恢复与自动静默相互独立，不会因为点击托盘或设置窗口而退出静默。检测只使用本机前台窗口几何、`SHQueryUserNotificationState`（仅采信 D3D 独占全屏）与 DWM，不采集或上传数据。
- 「更新提醒」默认开启，可在设置窗口关闭；开启时启动及之后每 24 小时通过 WinHTTP 查询 `libook/CatCursor-Windows` 的 GitHub Releases 最新正式版（访问 `/releases/latest` 的公开重定向，避免 API 匿名限流，忽略 draft/prerelease）；发现高于当前 exe 版本资源的新版时给出「打开发布页」和「稍后提醒」两个选项，不自动下载、不上传本机数据。检查在后台线程执行，关闭更新提醒或 `benchmark` 模式不检查、不发起网络请求。
- 指针模式有三种：激光光标（随场景变形的 I 形、双向箭头、十字、禁止圆环、小鱼等）、系统原指针、系统原指针加红点叠加层。激光模式和红点居中对准实际点击位置；拖动时隐藏红点并保留系统实际光标形状，松手后恢复所选模式。
- 左键/右键/中键点击触发拍爪并按物种播放叫声；滚轮或触摸板双指滚动触发翻滚；拉动左键推毛线球；轻晃触发呼噜转圈，快速晃动触发快速转圈；调节系统音量时小猫会探头叫一声，静音时停止循环音效。动物音效使用内嵌 WAV 与 XAudio2 双路混音，可在托盘菜单或设置窗口关闭；XAudio2 引擎与声源在首次需要播放时初始化，关闭音效时停止播放并释放引擎资源，再次开启后首次播放会重新初始化（音量监听仍常驻以响应音量键与静音）。
- 帧率上限可选「自动高刷（推荐）」「60 FPS（低占用）」「30 FPS（极省电）」。自动模式按猫所在显示器的当前刷新率调度（上限 120 Hz，读取失败或没有高精度等待定时器时回退 60 Hz），坐、趴、睡等休息状态仍保持各自更低的刷新周期；默认由 C++ 原生矢量实时绘制，开启「使用本地烘焙数据（低 CPU）」后会在后台为本机烘焙当前动物与尺寸的帧，烘焙完成后直接读取本地缓存，降低 CPU 占用。帧率设置与烘焙模式相互独立，切换帧率不会清空缓存或触发重新烘焙，重启后保留各自选择。经典动物在静止约 8 秒后停留在睡姿，释放位图缓存并关闭 Direct2D 表面；具备新休息周期的黑猫、橘猫、银渐层、三花德文、蓝灰英长会按停步→坐→转圈趴下→打盹/蜷睡与翻身仰睡→两段式醒来的循环自然休息，进入稳定深睡时清空一次帧缓存并把缓存预算收紧到 8 MB / 128 项，醒来恢复模式默认预算（实时 32 MB / 4096 项，烘焙 16 MB / 512 项），睡眠期间不关闭 Direct2D 表面、不打断 10 Hz 呼吸与 24 Hz 翻身动画。本机实测深睡阶段私有内存约 16–17 MiB、工作集约 43 MiB，模拟移动唤醒首帧约 4–8 ms、唤醒动画窗口最大帧间隔约 27–47 ms（同机实测门禁为不超过基线 +16.7 ms 且无超过 100 ms 的停顿）。鼠标输入可唤醒小猫（睡眠中轻微移动会完整播放两段式伸懒腰唤醒动画，大幅或快速移动则快速起身），同时每秒检查一次没有原始输入事件的指针移动。托盘提示显示实时 FPS、最近两秒的最长帧间隔或后台烘焙进度。暂停会停止监听并恢复系统指针。
- 程序仅在激光光标模式下临时替换常用系统指针；恢复进程与红点/形状光标资源在首次真正替换系统指针时按需创建，系统指针或红点模式下不常驻。第二个同名进程只等待主进程退出，以便异常时恢复。若两个进程都被强制结束，请在程序所在目录运行 CatCursor.exe --restore，或用 main.cpl 重新应用鼠标指针方案。
- 与旧版共用 %LOCALAPPDATA%\CatCursor\preferences.txt；旧版的前四行格式仍可读取，新版以 sounds=、opacity=、pointer=、baked=、updates=、language=、rate=（auto / 60 / 30）、autoquiet=（1 / 0，缺失默认开启）与紧密跟随（tightfollow、tightsit、tightprone、tightwake、tightrest、tightdizzy、tightboard）追加保存。旧版第四行 fps=30 会迁移为本地烘焙并默认 60 FPS 上限，以保持此前低占用行为；其他旧配置未写 rate= 时默认自动高刷。如需回退，退出新版即可重新使用旧版。

## 十五款动物

黑猫、橘猫、三花猫、金渐层、熊喵喵、耄耋、小狗、巴哥犬、腊肠犬、金毛、金丝熊、灰兔、银渐层、三花德文、蓝灰英长。熊喵喵戴着西瓜皮帽，拍爪时会歪头吐舌；耄耋会在拍爪和坐下时眯眼哈气。银渐层、三花德文（会趴在木板上休息并需要下板）、蓝灰英长新增了尾形、腿部分段、前肢间距、贴地桥接、肢体定义与瞳孔闭合等渲染细节。十五款形象都支持追逐、推球、翻滚、呼噜转圈、睡眠与音量互动；各物种使用独立音效组（猫叫/呼噜，犬吠/喘气，仓鼠吱叫/啃咬，兔子跺脚/咀嚼等）。黑猫、橘猫、银渐层、三花德文、蓝灰英长还使用重做的休息周期与推球四档步态；紧密跟随分组仅对这五只猫可用，其他动物置灰。

![十五款皮肤预览](../Assets/skins-preview.png)

## 隐私与音量互动

音量互动通过 Windows 核心音频接口只监听默认输出设备的主音量与静音状态，不创建录音流，不采集、保存或上传声音及音量历史。动物音效资源内嵌于可执行文件，完全离线播放。更新提醒默认开启，可在设置窗口关闭；开启时仅向 GitHub 请求公开的 Release 重定向信息（User-Agent 为 CatCursor），不携带鼠标、音量、偏好等任何本机数据；关闭更新提醒或 `benchmark` 模式不发起更新检查。

## 渲染方式与本地烘焙

桌面程序默认直接运行 `rig/` 下的 C++ 原生矢量渲染器（Direct2D 软件渲染目标，避免硬件目标的 D3D 设备池占用，取舍与门禁数据见 `docs/adr/0006-software-d2d-render-target.md`），每次需要新帧时按当前动作、方向、帧进度、尺寸与毛色实时计算姿势并光栅化为透明位图，再交给分层窗口显示。渲染结果进入内存 LRU 缓存（实时默认 32 MB / 4096 项；烘焙 16 MB / 512 项；深睡期间收紧为 8 MB / 128 项），相同帧不会重复计算。作为参考，本机默认中号实测 `--benchmark`（实时）约 32% 单核 / 60 FPS、私有内存约 35 MiB；使用真实本地烘焙缓存时 `--benchmark-baked` 约 11% 单核 / 59 FPS、私有内存约 31 MiB；深睡阶段 `--benchmark-sleep` 私有内存约 16–17 MiB、工作集约 43 MiB。

在设置窗口或托盘菜单勾选「使用本地烘焙数据（低 CPU）」后，后台工作线程池（默认 `min(硬件线程数-1, 6)`，本机为 6 个工作线程）各自用独立的 `SpriteSupply` 并行渲染当前动物与尺寸的全部帧，由原子计数动态领帧，并共享带写锁的 `staging` `FrameDiskCache`；全部线程结束后由主线程统一刷盘并原子替换，避免多线程写文件冲突。每帧渲染为无损 PNG（`frame_png.h`，预乘 BGRA 转直通 alpha 后由 WIC 编码）：经典动物 1698 帧（16 个动作分段共 1634 帧，加毛线球正反 64 帧），新休息周期五猫 5192–5554 帧（含经典动作、各自与共享的新休息/推球片段及毛线球）。先写入 `staging` 目录；全部完成后主线程原子替换到 `%LOCALAPPDATA%\CatCursor\frame-cache\<exe 最后写入时间十六进制>\<coat>_<scale×10000>.bin` 与 `ball_<scale×10000>.bin`，并切换为从本地烘焙数据读取（线程安全取舍见 `docs/adr/0007-multithreaded-local-bake.md`）。烘焙期间工作线程优先级低于正常，主程序继续实时渲染兜底，设置窗口底部与托盘提示显示进度；烘焙过程中切换动物/尺寸会取消旧任务并开始烘焙新目标。缓存为只追加记录（记录头 + PNG 字节）；播放模式内存 LRU 为 16 MB / 512 项，未命中时由 WIC 解码本地 PNG（实测 60 FPS 下 CPU 约为实时矢量的五分之一、帧率更高）。程序更新后 exe 时间戳变化会自动换目录并清理旧目录；每次切换目标、烘焙完成或启动时检查已有完整缓存直接复用；每个缓存目录最多保留 8 个文件、总量超过约 160 MB 时删除最旧的旧文件（不删除当前刚完成的目标）。实时模式下切换动物或尺寸会清空旧帧缓存；关闭烘焙模式时会关闭缓存文件句柄并释放 WIC 解码工厂。

默认纯实时模式（不勾选本地烘焙）不读取这些缓存。拖动时毛线球同样由 C++ 程序化绘制（`rig/yarn_draw.h`，与 JS 版 `yarn.js` 像素比对通过）；十五款动物均按上游 JS 骨骼、钩子与动作曲线移植，并用逐帧黄金回归验证。

## 与 Mac 版的区别

Windows 版使用 C++ 原生矢量实时绘制动物，动作方向为行走、奔跑和推球 16 个方向、拍爪 8 个方向，转身、睡醒与动作切换按既有动作曲线过渡；新休息周期仅对黑猫、橘猫、银渐层、三花德文、蓝灰英长启用，未补齐新片段的皮肤自动回退旧流程（见 `docs/adr/0002-rest-behavior-by-skin-capability.md`）。与 JS 版逐帧渲染存在极小的抗锯齿差异（黄金回归平均 MAE 小于 1.5）。拖动时毛线球跟随鼠标，松开后按速度滚动淡出。不同应用的自绘指针及独占全屏显示可能与桌面不同。

## 性能自测

先退出正在运行的猫猫光标，在可写目录中执行 CatCursor.exe --benchmark。程序会模拟约 10 秒的移动、拖动和翻滚，结果写入当前目录的 benchmark.txt。此模式不修改系统指针。结果统计原生动画调度间隔，实际显示帧率还受桌面合成及显示器影响。

在项目根目录运行 `.\tools\measure.ps1` 可依次测试默认实时 60 帧、`--benchmark-baked` 和 `--benchmark-idle`；加 `-Sleep` 会追加约 65 秒的 `--benchmark-sleep` 深睡与唤醒测量。脚本按约 200 毫秒间隔采样，汇总主程序和恢复进程的 CPU、私有提交内存及工作集。测试使用默认中号与黑猫 + 毛线球场景（`--benchmark` 与 `--benchmark-baked` 场景一致，便于对比），不读取用户设置。另可用 `--benchmark-fps30` 测试 30 FPS 上限、`--benchmark-auto` 测试跟随当前显示器刷新率的自动高刷。`--benchmark-30` 仍保留为 `--benchmark-baked` 的兼容别名；两者都读取本地烘焙缓存，若当前 exe 尺寸/DPI 的缓存尚未烘焙，会退回实时渲染而不代表烘焙效果。`--benchmark-sleep` 前 60 秒保持静止，覆盖新休息周期猫约 46 秒进入的深睡，并在 `benchmark.txt` 输出 `sleep_observed`、`sleep_first_s`、`wake_first_frame_ms` 与 `wake_max_gap_ms`；第 60 秒模拟移动唤醒并继续运行约 5 秒，用于验证深睡释放缓存后的唤醒不卡顿。静止测试统计第 9 到 18 秒期间的帧数、`sleep_frames` 与 `rest_observed`，新休息周期下不要求 `sleep_frames` 为 0，但要求观察到休息状态且第 18 秒模拟移动后小猫能恢复跟随。实时渲染首次遇到新帧需要 CPU 光栅化，连续场景会在前几百毫秒预热；本地烘焙一次性生成全部帧（本机 78 尺寸、`scale=0.6825` 实测：黑猫 5192 帧由旧单线程约 25 秒缩短到 6 个工作线程约 10–11 秒，狗/兔 1698 帧约 3.4–4.2 秒，旧单线程约 8 秒，可在设置窗口查看进度），完成后每次启动直接复用。

## 从项目源码构建

需要带有 C++ 桌面开发工具和 Windows SDK 的 Visual Studio 2022；不需要 Node.js 或 npm。在项目根目录执行 `tools\build.cmd`，输出为 `dist\native\CatCursor.exe`。构建直接编译 C++ 源码并链接 Common Controls、Direct2D、WIC、XAudio2、MMDevice API、WinHTTP、Version API 与 DWM API，不再需要预烘焙动画帧。

Node.js 仅在开发期重新转换通用动物资产包或运行一致性/性能门禁时需要：`node spec\tools\convert-assets.cjs --skins all --classic-variants rabbit,dog,pug,dachshund,hamster,panda,maodie,retriever --out spec\generated --name animals --check` 冷重算并逐字节校验，`cmd /c tests\rig\build_ccpack.cmd` 构建独立适配器，随后用 `spec\tools\conformance-runner.cjs` 跑 L0/L1/L2，`spec\tools\check-size-gate.cjs`、`verify-compat-gates.cjs`、`bench-gate.cjs` 分别校验体积、兼容回滚与性能门槛。运行时不需要 Node.js、npm 或预烘焙动画帧。

所有动物渲染路径都通过 `Pet::presentCat()` 这个唯一显示入口完成放置：正常跟随与待机步态族使用 `src/animation_contract.h` 的片段契约与 `src/rig/gait_envelope_gen.h` 的稳定碰撞包络（同时约束跟随目标和显示锚点），其余非互动片段按当前帧轮廓保持指针净空（`placement::kPointerClearanceLogicalPx * dpi + 0.5`，约一个字）与顶部围栏（`area.top + placement::kTopFenceLogicalPx * dpi`），拍爪/翻滚/拖动/推球等互动动作保持原贴近手感；稳定步态切换由 `Pet::presentableGaitSprite()` 做姿态级平滑：从当前姿态向目标帧骨骼姿态插值并实时栅格化为单一清晰矢量轮廓（不走像素交叉淡化，避免双肢/双尾重影与移动拖影），过渡结束后回到正常帧缓存。`tests/native/placement_test.cpp` 会遍历 `coats[]` 中全部皮肤，模拟跟随、屏幕顶部、休息与醒来、平滑移动后停步、包络覆盖与契约完整性，并校验每帧位置与 `presentCat` 调用次数；`tools\build.ps1` 自动编译运行该测试，因此以后新增动物或片段若漏接契约、漏生成包络或放置约束会直接构建失败。新增皮肤或修改步态族几何后运行 `tools\generate-gait-envelopes.cmd` 重新生成包络（见 `docs/adr/0005-contract-driven-animation-and-placement.md`）。

## C++ 原生矢量渲染器

`src/rig/` 提供不依赖 JS 引擎的 C++ 动物资产驱动引擎（`ccpack_core.h`/`ccpack_eval.h`/`ccpack_caps.h`）与绘制后端。运行时的唯一默认资产是内嵌的 `spec/generated/embedded/animals.ccpack.deflate`（RCDATA 900，解压为 `animals.ccpack`），包含 15 款皮肤全部经典/休息/推球片段、45 个 CCIR v1 钩子程序与 7 个可选栅格能力；`src/rig/rig_animals.h` 从包内 `SKINS`/`SPECS` 动态构建皮肤规格，`src/graphics.h`、`src/clips.h`、`src/pet.h` 只保留这一条包驱动路径，旧迁移开关、旧生成头文件、旧导出器与旧指纹清单已删除。开发期转换与回归流程见 [src/rig/PORTING.md](../src/rig/PORTING.md) 与 [spec/SPEC.md](../spec/SPEC.md)。

## 应用内更新器与安装目录（v1.7.0）

- `src/installation.h`：安装目录模型。模块路径、启动文件夹 `CatCursor.lnk`（参数 `--startup`）、安装记录 `%LOCALAPPDATA%\CatCursor\install.txt`（每行 UTF-8 路径）、`ProductName`/`ProductVersion` 读取、临时目录（便携运行）判定与文件夹选择。旧版 HKCU Run 值 `CatCursor` 仅用于提示迁移与关闭自启时清理。
- `src/install_ui.cpp`：`App::startupOn()` 与 `App::toggleStartup()`。开启时选目录（默认 `%LOCALAPPDATA%\Programs`）、必要时复制 exe、写安装记录并创建启动快捷方式；关闭时删除快捷方式与旧 Run 项。
- `src/updater.h/.cpp`：`Dialog` 自绘模态更新窗口（检查、可用、已是最新、网络异常、下载中、下载失败、安装中），后台线程完成 GitHub 发布信息、`checksums.txt`、zip 下载、BCrypt SHA-256 校验、EOCD/中央目录解析 zip 并用内置 `third_party/miniz_tinfl` 解出 `CatCursor.exe`、版本与产品名校验。确认后把当前 exe 复制为 `%TEMP%\CatCursor-update-<pid>-<tick>.exe`，以 `--apply-update <target> <stage> <waitPid>` 启动 helper：等待旧进程退出→旧文件改名 `.bak`→替换→启动新版→3.5 秒存活判定成功，否则回滚并重启旧版。更新成功后向主窗口发 `kUpdateQuitMessage` 退出。`promptOpenedNewer` 在手动打开新版且安装记录指向旧版本时提供「更新原安装位置 / 仅运行这一次」。
- `src/updates.h`：在版本重定向检查基础上增加 `releaseAssetUrl`、`versionLabel`、`jsonStringField` 与 `fetchReleaseNotes`（GitHub API `/releases/tags/<tag>` 的 `body`，失败时静默返回空）。
- 构建需要额外链接 `bcrypt.lib`（SHA-256）、`uuid.lib`（文件夹选择/快捷方式 COM），并在 `tools/build.cmd` 编译 `updater.cpp`、`install_ui.cpp` 与 `third_party/miniz_tinfl.c`。

## v1.8.0：三只新猫、重做休息周期与紧密跟随

- 新增银渐层（silver）、三花德文（devon）、蓝灰英长（longhair）三款皮肤，渲染器补齐 `tailRadius`、`tailShape`、`legSegments`、`frontSeparation`、`floorBridges`、`limbDefinition`、`pupilCloseAt` 等钩子；三花德文带木板（`boardTop=204.5`、`boardRight=130.0`）与上下板动作。
- v1.8 的 50 种新片段（休息周期/推球/紧密跟随等，历史编号 `NewClipKind` 18..67）现全部由转换器打包进 `animals.ccpack` 的 `FRAMES`/`TAILS`/`CLIPS` 池，运行时由包内片段时长与帧形状驱动；`pet.h` 为新流程猫启用新休息状态机、推球四档步态与紧密跟随六子项，其他皮肤按各自包内片段自然跳过不适用动作。
- 紧密跟随的六个子项（坐姿后直接跟随、趴姿后直接跟随、睡醒后跳过伸展和慢追、停步后就近休息、眩晕转圈时继续跟随、三花德文加快下板）默认总开关关闭、前三个子项默认勾选，配置持久化到 `preferences.txt`；在设置窗口中只对五只新流程猫可用，其他动物置灰。
- 来源与许可：三只新猫、重做的休息周期、推球四档步态、紧密跟随与相关上游数据移植自 [ICLiuLi/CatCursor4Win](https://github.com/ICLiuLi/CatCursor4Win)（MIT 许可）。上游提供的是 JS/C++ 实验实现与本项目采用不同的渲染架构，本版按 ADR 0001/0002 将其行为与片段以 C++ 实时矢量方式落地。
