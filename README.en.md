# CatCursor · Native Windows Edition (CatCursor-Windows)

**English** · [简体中文](README.md)

A lightweight Windows desktop cursor companion: fifteen cats and small animals live in the system tray, follow your mouse, paw at the pointer on click, roll on scroll, push a yarn ball while you drag, and react to the system volume.

This is an independent Windows-native edition that contains only Windows code. It continues the Windows implementation from the upstream [SpaceX-Vision/CatCursor](https://github.com/SpaceX-Vision/CatCursor) project and is distributed under the [MIT License](LICENSE).

![Fifteen skins: Black Cat, Orange Cat, Calico Cat, Golden Shaded Cat, Panda Cat, Maodie, Brown Dog, Pug, Dachshund, Golden Retriever, Golden Hamster, Gray Rabbit, Silver Shaded Cat, Devon Rex Calico and Blue-Gray British Longhair](Assets/skins-preview.png)

## Contents

- [Features](#features)
- [Download and install](#download-and-install)
- [Usage](#usage)
- [How it works and privacy](#how-it-works-and-privacy)
- [Build from source](#build-from-source)
- [Repository layout](#repository-layout)
- [License](#license)

## Features

- **Native and lightweight**: C++ and Win32; only the layered windows for the animal, yarn ball and laser dot are updated. No WebView2, .NET or Node.js runtime is required. Animal animation is computed by the built-in C++ Direct2D vector renderer; the package ships no pre-baked animation frames, bitmap assets or JS engine.
- **Fifteen animated animals**: Black Cat, Orange Cat, Calico Cat, Golden Shaded Cat, Panda Cat, Maodie, Brown Dog, Pug, Dachshund, Golden Retriever, Golden Hamster, Gray Rabbit, Silver Shaded Cat, Devon Rex Calico and Blue-Gray British Longhair, in small, medium and large sizes. The Golden Retriever model comes from upstream `animals.js`; the other animals keep local detailing. All of them are ported hook-by-hook from the JS rig, animation curves and coat hooks and verified with frame-by-frame golden regression tests. The three new cats add tail radius/shape, leg segments, front-leg separation, floor bridges, limb definition and pupil-close rendering details.
- **Reworked rest cycle and yarn-push gaits**: Black Cat, Orange Cat, Silver Shaded Cat, Devon Rex Calico and Blue-Gray British Longhair use the new rest state machine — stop-and-tail-sway, sitting head tilt and tail sweep, turn-and-lie-down, ear flicks, dozing, curled sleep and roll-to-back, two-stage waking (stretch/rear up), and direct follow-up from sit, prone or chin-rest; yarn pushing has four gaits (push in place, slow push, walk push and run push) with a last-step finish. The other ten classic animals keep their original rest and push pacing.
- **Auto-quiet in fullscreen and games**: enabled by default. When an exclusive or borderless fullscreen window owns the foreground (including fullscreen video and browser F11 fullscreen), the app hides the animal, yarn ball and laser dot, restores the system pointer and pauses pointer/touchpad listening, sounds, volume interaction and background baking; everything resumes when leaving fullscreen. Normal maximized windows and windowed games do not trigger it. It can be disabled in Settings or the tray menu and is independent of manual Pause, so pausing during fullscreen keeps the app hidden until fullscreen ends. Detection uses local foreground-window geometry, `SHQueryUserNotificationState` and DWM only; no data is collected or uploaded.
- **Local baking mode (low CPU)**: real-time C++ vector rendering is the default, with rendered frames kept in an in-memory LRU cache. When **Use Local Baked Frames (Low CPU)** is enabled in Settings or the tray menu, the app bakes all frames of the current animal and size (including the yarn ball) on this PC in the background as lossless PNGs under `%LOCALAPPDATA%\CatCursor\frame-cache\`: 1,698 frames for classic animals and 5,192–5,554 frames for the five rest-cycle cats, then plays those local frames directly. On the reference machine with the default medium size, real-time rendering used about 32% of one core at 60 FPS; baked playback used about 11% of one core at 59 FPS, reducing private memory from about 35 MiB to 31 MiB (results vary by machine and size; native vector rasterization now uses a D2D software render target, which already removes most of the fixed baseline, while local baking mainly reduces CPU). Bake progress is shown at the bottom of the Settings window and in the tray tooltip; the app remains usable while baking (unfinished frames fall back to real-time rendering). Baked animal/size combinations are reused after switching or restarting; at most 8 cache files (about 160 MB) are kept and the oldest caches are removed when the limit is exceeded or the exe is updated.
- **Frame rate limit**: the tray menu and Settings window offer **Auto High Refresh (Recommended)**, **60 FPS (Low CPU)** and **30 FPS (Battery Saver)**. Auto follows the current refresh rate of the monitor the animal is on (capped at 120 Hz; falls back to 60 Hz if the query fails or the high-resolution timer is unavailable). Resting states such as sit, lie down and sleep keep their lower rates, and settled classic sleep stops drawing; the five rest-cycle cats cycle naturally through sit, prone, dozing/sleep and rolling over after stopping. The frame rate setting is independent of **Use Local Baked Frames (Low CPU)**: changing it neither clears the cache nor triggers re-baking.
- **Animal sounds and volume interaction**: parity with the macOS edition — changing the system volume makes the animal peek and make one sound (different sounds for volume up/down), a gentle shake spins with a purr or pant loop, and muting stops the sound. Clicking, scrolling, dragging and fast shakes animate silently. Sounds use embedded WAV data and local XAudio2 playback and can be turned off in the tray menu or Settings; the XAudio2 engine and source voices are initialized on first playback and released when sounds are turned off, then re-initialized on the first playback after enabling again.
- **Three pointer modes**: Laser Cursor (context-shaped I-beam, resize arrows, move arrows, crosshair, forbidden ring, small fish, etc.), System Pointer, and System Pointer + Laser Dot; switchable in Settings.
- **Chinese and English UI**: the Settings window, tray menu, dropdown options, animal names and hint texts support Simplified Chinese and English. Simplified Chinese is the default; switch instantly from the Language dropdown at the top of Settings and the choice is saved automatically.
- **Update notifications and in-app update**: enabled by default. On startup and every 24 hours, the app checks this repository's latest published GitHub Release (draft/prerelease versions are ignored). When a newer version is found, a prompt offers **Update Now** or **Remind Me Later** (re-check after 24 hours). The update window shows the current version, latest version and release notes (notes are omitted silently if unavailable); **Download and Update** downloads `CatCursor-Windows-x64.zip`, verifies SHA-256 against the Release `checksums.txt` and checks the exe version and product name, then closes the old instance, replaces it in place and restarts. If the new version fails to start, the `.bak` copy restores the old one; when already up to date you can still re-download. When running portably from an archive or temp folder, you choose where to save first; when opening a newer exe manually with a remembered install, you can update that install or run just this once. Both the tray and Settings provide **Check for Updates…**. Turn off **Update Notifications** in Settings to stop automatic checks; no local data is uploaded.
- **Native Settings window**: right-click the tray icon and choose **Settings…** to adjust language, animal, size, Pet and Yarn Opacity (10%–100%), pointer mode, frame rate limit, adaptive pointer shapes, animal sounds, local baked frames, auto-quiet in fullscreen/games, closely follow, launch at login, update notifications, check for updates and pause/resume. Changes apply instantly and are saved automatically. The current version (read from the exe version resource, e.g. `v1.9.0`) is shown at the bottom-right corner of the window.
- **Closely follow**: the Settings window provides a **Closely Follow** group with six sub-options: follow directly after sitting, follow directly after prone, skip stretch/slow chase after waking, rest nearby after stopping, keep following during dizzy spins and Devon Rex boarding faster. The master switch is off by default; the first three sub-options are checked by default. It applies only to animals supporting the new rest cycle, and is greyed out for other animals. When enabled, moving speed increases after a quick start and some slow endings are skipped; all choices persist in `preferences.txt`.
- **Context-shaped laser pointer**: an I-beam beam for text selection, resize arrows for window borders, move arrows, crosshair for precision selection, forbidden ring for unavailable actions, and a minimalist fish for links (mouth tip at the real click point); arrows, busy and help cursors keep the laser dot.
- **Gentle and fast shakes**: a gentle left-right shake triggers a purr spin; a fast shake triggers a faster spin, with a cooldown to avoid accidental triggers.
- **Clears the pointer and title bar**: resting and walking keep roughly one character of clearance from the pointer; the animal and yarn ball avoid title-bar buttons at the top of the screen.
- **Drag with the real pointer**: keep the actual system cursor shape while dragging; the yarn ball sits behind the pointer, follows the Pet and Yarn Opacity setting and flips its tail automatically. The laser dot stays opaque.
- **Two-finger touchpad roll**: reads Windows Precision Touchpad contact reports directly, so rolling works in Chrome, Firefox, WorkBuddy and similar apps.
- **Elevated-window support**: restart as administrator from the tray menu to receive mouse input over Task Manager and other elevated windows.
- **Lock screen and sleep recovery**: restores the pointer and layered windows after unlocking or waking from sleep, and reasserts topmost state if the system clears it.
- **Low-usage sleep and status**: classic animals stay in a sleeping pose after about 8 seconds without activity; the five rest-cycle cats naturally cycle through sitting, lying down, dozing/sleeping and rolling over after stopping. Once settled, classic animals stop drawing and release bitmap caches and Direct2D surfaces; the five rest-cycle cats clear the frame cache once and tighten the cache budget to 8 MB / 128 entries when they enter settled deep sleep, restoring the mode defaults on wake (32 MB / 4,096 entries in real-time mode, 16 MB / 512 entries in baked mode) without stopping the breathing/turning animation or closing Direct2D surfaces. Measured during deep sleep, private memory is about 15–16 MiB and working set about 43 MiB; a simulated pointer move wakes the cat with about 4–8 ms to the first frame and a maximum frame gap of about 27–47 ms across the wake animation. Moving the pointer or scrolling on a touchpad wakes the animal, a slight pointer move during sleep plays the full two-stage stretch-and-wake animation, while a large or fast move gets up quickly. The tray tooltip shows live FPS and the longest frame interval over the last two seconds, or background bake progress when local baking is enabled.
- **Launch at login (install directory)**: **Launch Silently at Login** (off by default) in the tray menu or Settings. On first enable you choose an install directory (default `%LOCALAPPDATA%\Programs`); the app copies itself there and creates a `CatCursor.lnk` shortcut in the Startup folder with `--startup`. The install record lives in `%LOCALAPPDATA%\CatCursor\install.txt`. Running from a temp folder or archive does not move an existing remembered install. If an old registry Run entry is found, the app offers migration and removes it.

## Download and install

1. Download `CatCursor-Windows-x64.zip` from [Releases](https://github.com/libook/CatCursor-Windows/releases/latest) (the package is under 4 MB).
2. Exit any older CatCursor instance, unzip the archive and run `CatCursor.exe`; no installer is needed.
3. Requires Windows 10 2004 or newer / Windows 11, x64.

The executable is not code-signed, so Windows may show a security prompt. You can verify the archive in PowerShell with `Get-FileHash .\CatCursor-Windows-x64.zip -Algorithm SHA256` against the SHA-256 on the Release page.

## Usage

- Right-click the tray icon: open **Settings…**, switch UI language, switch among the 15 animals in the **Animal** submenu, choose small/medium/large size and Pet and Yarn Opacity, choose Auto High Refresh (Recommended) / 60 FPS (Low CPU) / 30 FPS (Battery Saver) in the **Frame Rate Limit** submenu, toggle **Adaptive Pointer Shapes**, **Animal Sounds**, **Use Local Baked Frames (Low CPU)**, **Auto-Quiet in Fullscreen/Games**, **Closely Follow**, **Launch Silently at Login**, **Update Notifications**, **Check for Updates…**, **Restart as Administrator**, pause/resume or exit. Below **Check for Updates…**, the current version is shown in grey text (e.g. **Current version v1.9.0**).
- Double-click the tray icon: pause or resume.
- Left/right/middle click: the animal paws at the pointer (silent).
- Scroll the wheel or two-finger scroll on a precision touchpad: the animal rolls (silent).
- Hold and drag the left button: the animal pushes the yarn ball; after release the ball rolls, fades out and is silent.
- Shake the pointer quickly or gently left-right: the animal spins; a gentle shake plays the purr/pant loop, a fast shake is silent.
- Change the system volume: the animal peeks and makes a sound based on volume direction; muting stops the sound.
- The app temporarily replaces common system cursors only in **Laser Cursor** mode; the recovery process and cursor resources are created lazily on the first actual cursor replacement and do not stay resident in System Pointer or Laser Dot modes. A second process with the same name restores the system cursors if the main process exits or crashes. If both processes are force-killed, run `CatCursor.exe --restore` from the app folder or re-apply the pointer scheme in Mouse Properties.
- Settings are stored in `%LOCALAPPDATA%\CatCursor\preferences.txt`; the first four lines remain compatible with older versions, and appended keys store sounds, opacity, pointer mode, baked mode, update notifications, language, the frame rate limit (`rate=auto|60|30`), auto-quiet in fullscreen (`autoquiet=1|0`, defaulting to on when absent) and closely follow (`tightfollow`, `tightsit`, `tightprone`, `tightwake`, `tightrest`, `tightdizzy`, `tightboard`). The install record is stored in `install.txt` in the same directory. The diagnostic log at `%LOCALAPPDATA%\CatCursor\catcursor.log` records only lifecycle events such as start, exit, lock/unlock, wake, frame rate, display refresh rate and entering/leaving fullscreen quiet; mouse positions are never logged.
- With **Auto-Quiet in Fullscreen/Games** enabled (the default), an exclusive or borderless fullscreen foreground window — including fullscreen video and browser F11 fullscreen — makes the app enter fullscreen quiet: the animal, yarn ball and laser dot are hidden, the system pointer is restored, and listening, sounds and background baking stop until fullscreen ends. Normal maximized windows and windowed games do not trigger it. The feature can be turned off in Settings or the tray menu while fullscreen is active to leave quiet immediately; manual Pause/Resume and auto-quiet are independent.
- With **Use Local Baked Frames (Low CPU)** enabled, the app bakes all frames of the current animal and size in the background (1,698 for classic animals: 1,634 across the 16 classic motion segments plus 64 for the yarn ball in both directions; 5,192–5,554 for the five rest-cycle cats, including classic and new rest/push clips and the yarn ball) into `%LOCALAPPDATA%\CatCursor\frame-cache\<exe timestamp>\<coat>_<scale×10000>.bin` and `ball_<scale×10000>.bin`. Until baking finishes, new frames fall back to real-time rendering; once complete, the app switches to local baked frames and releases the vector renderer surface. In real-time mode, switching animal or size clears the old frame cache; in baked mode switching targets cancels the old job and re-bakes, and the same combination is reused on the next launch. At most 8 files and about 160 MB are kept; the oldest non-current files are deleted, and program updates invalidate old caches through the exe timestamp. Turning baked mode off closes the cache file handles and releases the WIC decoder factory.
- Switch to **System Pointer** or **System Pointer and Laser Dot** to restore the system pointer immediately.

## How it works and privacy

The Windows edition uses Win32 layered windows and a C++ Direct2D native vector renderer (a D2D software render target, avoiding the hardware target's D3D device pool) by default, drawing the animal and yarn ball in real time from the current pose, motion progress and coat without embedded pre-baked bitmaps. With **Use Local Baked Frames (Low CPU)** enabled, it bakes the current animal and size into lossless PNG frames on the local PC and decodes those frames at runtime, greatly reducing CPU usage. Layered windows let pointer events pass through. **Update Notifications** is on by default and can be disabled in Settings; while enabled, the app requests the public GitHub Releases version redirect on startup and every 24 hours (no mouse events, volume data or preferences are sent). When disabled, it makes no update-check requests at all. Apart from that, the app runs offline and processes mouse events locally only; it does not save or upload pointer trajectories and does not modify the system pointer scheme (except temporarily replacing common cursors in Laser Cursor mode and restoring them on exit). Apps with custom-drawn cursors or exclusive full-screen apps may show the original pointer.

Animal sounds are embedded 44.1 kHz mono PCM WAV data played locally through XAudio2. Volume interaction reads only the default output device's volume, mute state and change notifications through Windows Core Audio; it creates no recording stream and never captures, stores or uploads audio, playback content or volume history.

## Build from source

Requires Windows 10/11 x64 and Visual Studio 2022 or newer with **Desktop development with C++** and the Windows SDK. Node.js, npm and third-party packages are not required. From the repository root in PowerShell:

```powershell
.\tools\build.ps1
```

The build script:

1. Compiles `main.cpp` in `src/` with MSVC (C++ animal models, motion curves, coat hooks and Direct2D renderer are built in), links the resource file and Common Controls, Direct2D, WIC, XAudio2, MMDevice API, WinHTTP, Version API and DWM API, and produces `dist\native\CatCursor.exe` (version resource from `src\app.rc`).
2. Builds and runs the placement regression test (`tests\native\placement_test.cpp`), which loops over every animal in `coats[]` and checks pointer clearance and the top fence in follow, rest and wake frames, so future animals cannot omit placement constraints.
3. Packages `dist\CatCursor-Windows-x64.zip` (containing `CatCursor.exe`, `LICENSE`, `NOTICE.md`, `README.md` and `README.en.md`) and prints its SHA-256.

If you only change C++ code, run `tools\build.cmd` directly; no pre-generation step is needed.

Verification and performance checks:

```powershell
# Placement regression: loops over all skins and verifies pointer clearance/top fence (build.ps1 runs this automatically)
.\tests\native\build_test.cmd; .\tests\native\build\placement_test.exe

# Cold asset-pack check: recompute conversion and compare byte-for-byte with spec\generated\animals.ccpack/manifests
node spec\tools\convert-assets.cjs --skins all --classic-variants rabbit,dog,pug,dachshund,hamster,panda,maodie,retriever --out spec\generated --name animals --check

# Size budget gate (raw/DEFLATE pack sizes and the 3.8 MB release zip hard cap)
node spec\tools\check-size-gate.cjs

# Compatibility, unknown-capability skip and paired rollback verification
node spec\tools\verify-compat-gates.cjs

# Spec v1.0 deliverables/license/hash/release-package audit (full run also cold-checks the converter)
node spec\tools\audit-v1.cjs

# Measure real-time rendering, local baked playback and idle sleep in turn (-Sleep appends ~65s deep-sleep and wake timing)
.\tools\measure.ps1
.\tools\measure.ps1 -Sleep
```

You can also run `CatCursor.exe --benchmark`, `--benchmark-baked`, `--benchmark-idle` or `--benchmark-sleep`; results are written to `benchmark.txt` in the current directory and these modes never modify system pointers. `--benchmark-sleep` stays still for 60 seconds to cover deep sleep entered by the rest-cycle cats around 46 seconds, simulates a pointer-move wake at 60 seconds and keeps running for about 5 seconds, and additionally reports `sleep_observed`, `sleep_first_s`, `wake_first_frame_ms` (trigger to first frame displayed) and `wake_max_gap_ms` (largest frame gap during the wake window). `--benchmark-baked` reads caches produced by local baking; if the cache for the current exe/size does not exist it falls back to real-time rendering, so run the app once and finish local baking before measuring. See [docs/windows-native.md](docs/windows-native.md) for more implementation details.

### GitHub Actions build and release

The repository includes `.github/workflows/release.yml`, which uses a GitHub-hosted `windows-latest` runner:

- Pushing a `v*` tag (for example `v1.6.0`) runs `tools\build.ps1`, verifies that the tag matches the `ProductVersion` of `CatCursor.exe`, uploads `CatCursor-Windows-x64.zip`, `CatCursor.exe` and `checksums.txt` as artifacts, and creates a GitHub Release whose notes come from `docs/releases/<tag>.md` (falling back to GitHub's automatically generated notes when that file is missing).
- Running the `workflow_dispatch` workflow manually builds and uploads the Actions artifact only; it does not create a Release.
- Before publishing a new version, update `FILEVERSION` in `src/app.rc` to the new version, add the release notes at `docs/releases/<tag>.md` and commit both. Push the commit to `main` and wait for the Spec Gates workflow to pass on that commit before pushing the tag (`release.yml` first verifies that the tagged commit is in `main`'s history and fails otherwise):

```powershell
git tag v1.6.0
git push origin v1.6.0
```

## Repository layout

- `src/`: native Windows C++/Win32 sources and resources, including `main.cpp`, real-time renderer bridge `graphics.h`, clip metadata `clips.h`, local bake cache `frame_cache.h`, PNG codec `frame_png.h` and update checker `updates.h`.
- `src/rig/`: C++ animal-asset driver engine (`ccpack_core.h`/`ccpack_eval.h`) and the 15 skin paint backends; the desktop app loads only the embedded `animals.ccpack`; see [PORTING.md](src/rig/PORTING.md) and [spec/SPEC.md](spec/SPEC.md).
- `tools/`: build and packaging script `build.ps1`, performance test `measure.ps1`, build manifest writer `write-build-manifest.cjs`, and `rig/` skin registry/placement envelope tools.
- `tests/rig/`: standalone C++ conformance adapter `ccpack_adapter.cpp` and build script `build_ccpack.cmd`; `tests/preview/calico.html` is the calico color check page.
- `Resources/`: `Sounds/` contains the embedded sound WAVs; `upstream/` holds upstream cat and animal rig/animation scripts (`cat.js`, `calico.js`, `golden.js`, `yarn.js`, `animals.js`, plus `cat_models.cjs`, `silver_rest.cjs`, `breed_rest.cjs` used by the new rest cycle) used as conversion input and pixel truth.
- `spec/`: cross-stack animal asset specification v1.0 (`SPEC.md`, `DELIVERABLES.md`, `handoff/` Rust M2 and Mac/JS M3 handoff packs), converter, fixtures, tests, reports and gates; see [spec/README.md](spec/README.md); the only runtime asset is `spec/generated/animals.ccpack` plus JSON manifests.
- `Assets/`: application icon and the 15-skin preview image.

## License

MIT License — see [LICENSE](LICENSE). Copyright (c) 2026 CatCursor contributors. Upstream attribution, derived test truth notice and release-package asset boundary are in [NOTICE.md](NOTICE.md).

Based on the Windows implementation of [SpaceX-Vision/CatCursor](https://github.com/SpaceX-Vision/CatCursor), including Windows-related changes from community PRs #13, #14, #20 and #23. The Golden Retriever model (`Resources/upstream/animals.js`) and animal sound assets (`Resources/Sounds/`) come from upstream v1.3.0 under the MIT License. The three new cats (Silver Shaded Cat, Devon Rex Calico, Blue-Gray British Longhair), reworked rest cycle, four yarn-push gaits, closely-follow behavior and related upstream scripts/data in v1.8.0 are ported from [ICLiuLi/CatCursor4Win](https://github.com/ICLiuLi/CatCursor4Win) under the MIT License. The original project and those contributions are likewise MIT-licensed. This independent Windows repository is maintained separately; please report issues here.
