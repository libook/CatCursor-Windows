# CatCursor · Native Windows Edition (CatCursor-Windows)

> [!IMPORTANT]
> This project is no longer maintained. Future updates and maintenance continue at [snowmanwa/CatCursor-Windows-rust](https://github.com/snowmanwa/CatCursor-Windows-rust).

**English** · [简体中文](README.md)

Windows 10 2004+ / 11 x64 · C++ / Win32 native · MIT · ~3 MB package

A lightweight Windows desktop cursor companion: fifteen cats and small animals live in the system tray, follow your mouse, paw at the pointer on click, roll on scroll, push a yarn ball while you drag, and react to the system volume.

[Download latest](https://github.com/libook/CatCursor-Windows/releases/latest) · [Usage](#usage) · [Performance and footprint](#performance-and-footprint) · [Build from source](#build-from-source)

![Fifteen skins: Black Cat, Orange Cat, Calico Cat, Golden Shaded Cat, Panda Cat, Maodie, Brown Dog, Pug, Dachshund, Golden Retriever, Golden Hamster, Gray Rabbit, Silver Shaded Cat, Devon Rex Calico and Blue-Gray British Longhair](Assets/skins-preview.png)

## Contents

- [Project lineage](#project-lineage)
- [Download and install](#download-and-install)
- [Usage](#usage)
- [Performance and footprint](#performance-and-footprint)
- [Features](#features)
- [Settings, privacy and FAQ](#settings-privacy-and-faq)
- [Build from source](#build-from-source)
- [Repository layout](#repository-layout)
- [License and credits](#license-and-credits)

## Project lineage

CatCursor started as the [SpaceX-Vision/CatCursor](https://github.com/SpaceX-Vision/CatCursor) macOS project, which early on also shipped Windows code; the original author later announced that the Windows edition would no longer be maintained and kept only the macOS edition. The Windows edition has since been maintained independently by the community:

- **This repository, CatCursor-Windows**: an independent native Windows implementation (C++ / Win32) that contains only Windows code.
- **[ICLiuLi/CatCursor4Win](https://github.com/ICLiuLi/CatCursor4Win)**: another independently maintained Windows implementation. v1.8.0's three new cats (Silver Shaded Cat, Devon Rex Calico, Blue-Gray British Longhair), reworked rest cycle, four yarn-push gaits and Closely Follow are ported from it.
- **[snowmanwa/CatCursor-Windows-rust](https://github.com/snowmanwa/CatCursor-Windows-rust)**: a downstream Rust port derived from this project; maintenance and updates continue there now that this project is discontinued.

## Download and install

1. Download `CatCursor-Windows-x64.zip` from [Releases](https://github.com/libook/CatCursor-Windows/releases/latest) (about 3.07 MB in the current version, with all 15 animals built in).
2. Exit any older CatCursor instance, unzip the archive and double-click `CatCursor.exe` (about 4.1 MB); no installer is needed.
3. Requires Windows 10 2004 or newer / Windows 11, x64.

The executable is not code-signed, so Windows may show a security prompt. You can verify the archive in PowerShell with `Get-FileHash .\CatCursor-Windows-x64.zip -Algorithm SHA256` against the SHA-256 on the Release page.

## Usage

| What you do | How the animal reacts |
| --- | --- |
| Move the mouse | Follows the pointer and runs when it falls far behind |
| Left, right or middle click | Paws at the pointer (silent) |
| Scroll the wheel, or two-finger scroll on a precision touchpad | Rolls (silent) |
| Hold and drag the left button | Pushes the yarn ball; after release the ball rolls, fades out and is silent |
| Gently shake / quickly shake left-right | Purr spin (with a purr or pant loop) / faster spin (silent); a cooldown avoids accidental triggers |
| Leave the pointer still | Classic animals fall asleep after about 8 seconds; Black Cat, Orange Cat, Silver Shaded Cat, Devon Rex Calico and Blue-Gray British Longhair run the full rest cycle: sit → lie down → doze → curled sleep or roll to the back → two-stage waking |
| Raise / lower the system volume | Peeks and makes a sound (different calls for up and down); muting stops the sound |
| Double-click the tray icon | Pause / resume |

Right-click the tray icon to open **Settings…**, where you can switch UI language, animal, size, opacity, pointer mode, frame rate limit, sounds, local baking, fullscreen auto-quiet, Closely Follow, launch at login, updates and more. See [docs/windows-native.md](docs/windows-native.md) for implementation details (Chinese).

## Performance and footprint

Within the CatCursor family, these performance and footprint optimizations were first implemented by this project; the downstream Rust port followed the same approach.

Measured on the reference machine (Intel Ultra 7 258V / Windows 11 / 96 DPI, default medium size, Black Cat + yarn ball):

| Scenario | Single-core CPU | Frame rate | Private memory |
| --- | ---: | ---: | ---: |
| Default real-time vector rendering | ~32% | 60 FPS | ~35 MB |
| Local baked frames (low CPU) | ~11% | 59 FPS | ~31 MB |
| Deep sleep (five rest-cycle cats) | — | low-rate breathing and rolling | ~16–17 MB (working set ~43 MB) |

- **Real-time vector rendering, no pre-baked frames**: C++ / Win32 + Direct2D computes and draws every frame live; the package needs no bitmap frames or JS engine. All 15 animals — 18,258 frames, 493 clips and 45 hooks — compress into an embedded asset pack of about 413 KB (568 KB raw).
- **Direct2D software render target**: avoids the D3D device pool that the hardware target brings along (~28 MB private memory in a probe); private memory drops from ~75.7 MB to ~35 MB and the frame rate rises from ~35 to ~60 FPS.
- **Local baking (low CPU, optional)**: bakes all frames of the current animal and size into lossless PNG caches in the background, then plays from those caches; single-core usage drops from ~32% to ~11%; up to 8 cache files (~160 MB) are kept, and caches are invalidated and rebuilt after a program update.
- **Multithreaded baking**: up to 6 worker threads claim frames dynamically and the main thread flushes and atomically swaps the cache; Black Cat's 5,192 frames go from ~25 s to 10–11 s, and the dog's 1,698 frames from ~8.3 s to 3.4–3.6 s. A deterministic per-frame canvas keeps repeated bakes byte-identical.
- **Deep-sleep memory reclamation**: classic animals stop drawing and release their Direct2D surfaces once asleep; the five rest-cycle cats clear the frame cache once on entering deep sleep and tighten the budget to 8 MB / 128 entries, restoring it on wake. Deep-sleep private memory drops from ~37.9 MB to ~16–17 MB; wake-up first frame takes ~4–8 ms and the largest frame gap across the wake animation is ~27–47 ms.
- **Lazy init and release**: the XAudio2 sound engine, the pointer-recovery process and cursor resources are created only on first actual use and released when the feature is turned off.
- **Smallest package**: all 15 animals built in, about 3 MB for the whole package (the v1.9.1 zip is 3.07 MB); pre-rendered implementations are tens to a hundred times larger (for example, CatCursor4Win is about 112 MB for the lite build and about 378 MB for the full build).
- **Three frame-rate tiers**: Auto High Refresh (follows the refresh rate of the monitor the animal is on, capped at 120 Hz) / 60 FPS (Low CPU) / 30 FPS (Battery Saver); resting states use lower rates and settled sleep stops drawing.

See [docs/windows-native.md](docs/windows-native.md#渲染方式与本地烘焙) for cache format, budgets and measurement details (Chinese).

## Features

### Animals and motion

- **15 animated animals**: Black Cat, Orange Cat, Calico Cat, Golden Shaded Cat, Panda Cat, Maodie, Brown Dog, Pug, Dachshund, Golden Retriever, Golden Hamster, Gray Rabbit, Silver Shaded Cat, Devon Rex Calico and Blue-Gray British Longhair, in small, medium and large sizes. All are ported from the JS rig's skeleton, motion curves and coat hooks and verified by frame-by-frame golden regression tests.
- **Reworked rest cycle**: Black Cat, Orange Cat, Silver Shaded Cat, Devon Rex Calico and Blue-Gray British Longhair naturally enter the rest flow after stopping — stop-and-tail-sway, sitting head tilt and tail sweep, turn-and-lie-down, ear flicks, dozing, curled sleep and roll-to-back, and two-stage waking (stretch / rear up); they can also get up and follow directly from sitting, prone or chin-rest.
- **Four yarn-push gaits**: while dragging, the animal switches between push in place, slow push, walk push and run push by pointer speed, with a last-step finish; the other ten classic animals keep their original pacing.
- **Closely Follow**: off by default, with six configurable sub-options (follow directly after sitting, follow directly after prone, skip stretch/slow chase after waking, rest nearby after stopping, keep following during dizzy spins, Devon Rex boarding faster), effective only for the five cats on the new rest cycle.
- **Gentle and fast shakes**: a gentle left-right shake triggers a purr spin; a fast shake triggers a faster spin, with a cooldown to avoid accidental triggers.
- **Clears the pointer and title bar**: resting and walking keep roughly one character of clearance from the pointer; the animal and yarn ball avoid title-bar buttons at the top of the screen.

### Pointer and system integration

- **Three pointer modes**: Laser Cursor, System Pointer, and System Pointer + Laser Dot.
- **Context-shaped laser pointer**: an I-beam beam for text selection, resize arrows for window borders, move arrows, crosshair for precision selection, forbidden ring for unavailable actions, and a minimalist fish for links (mouth tip at the real click point); arrows, busy and help cursors keep the laser dot.
- **Drag with the real pointer**: keeps the actual system cursor shape while dragging; the yarn ball sits behind the pointer, follows the Pet and Yarn Opacity setting and flips its tail automatically. The laser dot stays opaque.
- **Two-finger touchpad roll**: reads Windows Precision Touchpad contact reports directly, so rolling works in Chrome, Firefox, WorkBuddy and similar apps.
- **Elevated-window support**: restart as administrator from the tray menu to receive mouse input over Task Manager and other elevated windows.
- **Lock screen and sleep recovery**: restores the pointer and layered windows after unlocking or waking from sleep, and reasserts topmost state if the system clears it.
- **Auto-quiet in fullscreen and games (on by default)**: when an exclusive or borderless fullscreen window is in the foreground (including fullscreen video and browser F11 fullscreen; normal maximized windows and windowed games do not trigger it), the app hides the animal, yarn ball and laser dot, restores the system pointer and pauses listening, sounds, volume interaction and background baking; everything resumes when fullscreen ends. It can be disabled in Settings or the tray menu and is independent of manual Pause. Detection uses local window geometry, `SHQueryUserNotificationState` and DWM only; no data is collected or uploaded.
- **Tray tooltip**: hover over the tray icon to see live FPS and the longest frame interval over the last two seconds; with local baking enabled, background bake progress is shown as well.

### Sound and interface

- **Animal sounds and volume interaction**: parity with the macOS edition — raising or lowering the system volume makes the animal peek and make one sound (different calls), a gentle shake spins with a purr or pant loop, and muting stops the sound; clicking, scrolling, dragging and fast shakes animate silently. Embedded WAV data plays locally through XAudio2 and can be turned off at any time.
- **Chinese and English UI**: the Settings window, tray menu, animal names and hint texts support Simplified Chinese and English. Simplified Chinese is the default; switch instantly from the top of Settings and the choice is saved automatically.
- **Native Settings window**: adjust language, animal, size, Pet and Yarn Opacity (10%–100%), pointer mode, frame rate limit, adaptive pointer shapes, animal sounds, local baked frames, auto-quiet in fullscreen/games, Closely Follow, launch at login, update notifications and pause/resume in one place; changes apply instantly and are saved automatically, and the current version is shown at the bottom-right corner.
- **Launch silently at login (install directory)**: off by default. On first enable you choose an install directory (default `%LOCALAPPDATA%\Programs`); the app copies itself there and creates a `CatCursor.lnk` shortcut with `--startup` in the Startup folder. If an old registry Run entry is found, the app offers migration and removes it.
- **Update notifications and in-app update**: on by default; on startup and every 24 hours the app checks this repository's latest published GitHub Release (draft/prerelease versions are ignored), and a newer version offers **Update Now** or **Remind Me Later**. The update window shows the current version, latest version and release notes; **Download and Update** downloads `CatCursor-Windows-x64.zip`, verifies SHA-256 against `checksums.txt`, checks the exe version and product name, then closes the old instance, replaces it in place and restarts; if the new version fails to start, the `.bak` copy restores the old one; when already up to date you can still re-download. Running portably from an archive or temp folder asks where to save first; both the tray and Settings provide **Check for Updates…**.

### Cross-stack animal asset specification

- **Cross-stack animal asset specification v1.0**: defines a stack-agnostic `.ccpack` asset container, manifest format, `CCIR` v1 hook bytecode, adapter protocol and L0/L1/L2 conformance tests. All 15 skins are driven by the embedded `animals.ccpack`; the converter, validator and test suites live under `spec/`, and handoff notes for Rust M2 and Mac/JS M3 are included. See [spec/README.md](spec/README.md).

## Settings, privacy and FAQ

**Privacy**

- Mouse position, clicks and scrolling are used locally only to display animations; no pointer trajectories are saved and no data is uploaded.
- The only network activity is update checking: by default the app requests this repository's public GitHub Releases version information on startup and every 24 hours (GitHub API for release notes; package and `checksums.txt` download with SHA-256 verification when you click update). No mouse events, volume data or preferences are sent; turning off **Update Notifications** stops all automatic checks.
- Volume interaction only reads the default output device's volume, mute state and change notifications through Windows Core Audio; it creates no recording stream and never captures, stores or uploads audio or volume history.
- The diagnostic log at `%LOCALAPPDATA%\CatCursor\catcursor.log` records only lifecycle events such as start, exit, lock/unlock, wake, frame rate, display refresh rate and entering/leaving fullscreen quiet; mouse positions are never logged.
- Common system cursors are replaced temporarily only in Laser Cursor mode and restored on exit; the system pointer scheme is not modified.

**FAQ**

- **System pointer not restored after force-killing the app?** In Laser Cursor mode a recovery process with the same name restores the system cursors if the main process exits or crashes. If both processes are force-killed, run `CatCursor.exe --restore` from the app folder or re-apply the pointer scheme in Mouse Properties.
- **Some windows still show the system pointer?** Apps with custom-drawn cursors or exclusive full-screen apps may show the original pointer.
- **Windows warns that the app is unsigned?** The executable is not code-signed, so SmartScreen may show a security prompt; verify the SHA-256 on the Release page before choosing to run it.
- **How is it different from the macOS edition?** The Windows edition draws in real time with a native C++ vector renderer, so there are tiny anti-aliasing differences from the JS frame renderer (golden regression average MAE below 1.5); while dragging, the yarn ball follows the pointer and rolls out by speed after release. See [docs/windows-native.md](docs/windows-native.md#与-mac-版的区别) (Chinese).

<details>
<summary>Settings file and preference keys</summary>

Settings are stored in `%LOCALAPPDATA%\CatCursor\preferences.txt`; the first four lines remain compatible with older versions, and appended keys store `sounds=`, `opacity=`, `pointer=`, `baked=`, `updates=`, `language=`, `rate=` (`auto|60|30`), `autoquiet=` (`1|0`, defaulting to on when absent) and Closely Follow (`tightfollow`, `tightsit`, `tightprone`, `tightwake`, `tightrest`, `tightdizzy`, `tightboard`). The install record is stored in `install.txt` in the same directory; an old `fps=30` setting is migrated to local baking with a 60 FPS cap.

</details>

## Build from source

Requires Windows 10/11 x64 and Visual Studio 2022 or newer with **Desktop development with C++** and the Windows SDK. Building and running need no Node.js, npm or third-party packages (the updater unpacks archives with the bundled [miniz](src/third_party/miniz-LICENSE.txt) `tinfl` single-file decoder, MIT). From the repository root in PowerShell:

```powershell
.\tools\build.ps1
```

The script compiles the C++ sources under `src/` into `dist\native\CatCursor.exe`, builds and runs the placement regression test (loops over all animals in `coats[]` and checks pointer clearance in follow, top-fence, rest and wake frames), then packages `dist\CatCursor-Windows-x64.zip` (with `CatCursor.exe`, `LICENSE`, `NOTICE.md`, `README.md` and `README.en.md`) and prints its SHA-256. If you only change C++ code, run `tools\build.cmd` directly.

See [docs/windows-native.md](docs/windows-native.md) for the full verification commands and performance checks (`tools\measure.ps1`, the `--benchmark` modes).

<details>
<summary>Build and release automation (GitHub Actions)</summary>

- Pushing a `v*` tag runs `.github/workflows/release.yml`, which calls `tools\build.ps1`, verifies the tag matches the `ProductVersion` of `CatCursor.exe`, uploads `CatCursor-Windows-x64.zip`, `CatCursor.exe` and `checksums.txt`, and creates a GitHub Release whose notes come from `docs/releases/<tag>.md` (falling back to auto-generated notes when missing).
- You can also run `workflow_dispatch` manually from the Actions page to build and upload the artifact only, without creating a Release.
- Before publishing a new version, update `FILEVERSION` in `src/app.rc`, add `docs/releases/<tag>.md` and commit both; push the commit to `main`, wait for the Spec Gates workflow to pass, then push the tag.

</details>

## Repository layout

- `src/`: native Windows C++/Win32 sources and resources, including `main.cpp`, real-time renderer bridge `graphics.h`, clip metadata `clips.h`, local bake cache `frame_cache.h`, PNG codec `frame_png.h` and update checker `updates.h`.
- `src/rig/`: C++ animal-asset driver engine (`ccpack_core.h`/`ccpack_eval.h`) and the 15 skin paint backends; the desktop app loads only the embedded `animals.ccpack`; see [PORTING.md](src/rig/PORTING.md) and [spec/SPEC.md](spec/SPEC.md).
- `tools/`: build and packaging script `build.ps1`, performance test `measure.ps1`, build manifest writer `write-build-manifest.cjs`, and `rig/` skin registry/placement envelope tools.
- `tests/rig/`: standalone C++ conformance adapter `ccpack_adapter.cpp` and build script `build_ccpack.cmd`; `tests/preview/calico.html` is the calico color check page.
- `Resources/`: `Sounds/` contains the embedded sound WAVs; `upstream/` holds upstream cat and animal rig/animation scripts (`cat.js`, `calico.js`, `golden.js`, `yarn.js`, `animals.js`, plus `cat_models.cjs`, `silver_rest.cjs`, `breed_rest.cjs` and others used by the new rest cycle) as conversion input and pixel truth.
- `spec/`: cross-stack animal asset specification v1.0 (`SPEC.md`, `DELIVERABLES.md`, `handoff/` Rust M2 and Mac/JS M3 handoff packs), converter, fixtures, tests, reports and gates; see [spec/README.md](spec/README.md); the only runtime asset is `spec/generated/animals.ccpack` plus JSON manifests.
- `Assets/`: application icon and the 15-skin preview image.

## License and credits

MIT License — see [LICENSE](LICENSE). Copyright (c) 2026 CatCursor contributors. Upstream attribution, derived test truth notice and release-package asset boundary are in [NOTICE.md](NOTICE.md).

- Based on the Windows implementation of [SpaceX-Vision/CatCursor](https://github.com/SpaceX-Vision/CatCursor), including Windows-related changes from community PRs #13, #14, #20 and #23. The Golden Retriever model (`Resources/upstream/animals.js`) and animal sound assets (`Resources/Sounds/`) come from upstream v1.3.0 under the MIT License.
- The three new cats (Silver Shaded Cat, Devon Rex Calico, Blue-Gray British Longhair), reworked rest cycle, four yarn-push gaits, Closely Follow behavior and related upstream scripts/data in v1.8.0 are ported from [ICLiuLi/CatCursor4Win](https://github.com/ICLiuLi/CatCursor4Win) under the MIT License.
- The updater unpacks archives with the [miniz](https://github.com/richgel999/miniz) `tinfl` single-file decoder (MIT License, see `src/third_party/miniz-LICENSE.txt`).
- [snowmanwa/CatCursor-Windows-rust](https://github.com/snowmanwa/CatCursor-Windows-rust) is a downstream Rust port derived from this project.

This project is no longer maintained; please report issues in [snowmanwa/CatCursor-Windows-rust](https://github.com/snowmanwa/CatCursor-Windows-rust).
