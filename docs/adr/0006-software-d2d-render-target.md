# 原生矢量光栅化使用 D2D 软件渲染目标

`RigRenderer` 每个输出帧都把矢量命令光栅化到一块 DIB 并立刻读回像素做裁切、轮廓扫描与分层窗口显示；在 `ID2D1DCRenderTarget` 上保持默认硬件类型只会额外创建 D3D/GPU 设备池（探针约 +28 MB 私有内存，释放后仍残留进程级池），并不加速这条回读路径。因此渲染目标固定使用 `D2D1_RENDER_TARGET_TYPE_SOFTWARE`，不提供硬件/软件切换设置。

## 门禁数据（2026-12-30，本机 Windows 11，黑猫 / 中号 / 96 DPI，隔离临时配置）

| 场景（`tools\measure.ps1`） | 版本 | 单核 CPU | FPS | 私有内存均值 | 工作集均值 |
|---|---|---:|---:|---:|---:|
| `--benchmark` | 硬件目标（`main` bd5ee05） | 43.32% | 34.90 | 75.74 MiB | 105.13 MiB |
| `--benchmark` | 软件目标 | 35.47% | 59.20 | 34.42 MiB | 61.62 MiB |
| `--benchmark-baked`（无缓存，回退实时） | 硬件目标 | 46.34% | 35.14 | 75.16 MiB | 104.52 MiB |
| `--benchmark-baked`（无缓存，回退实时） | 软件目标 | 37.69% | 59.40 | 30.94 MiB | 58.12 MiB |
| `--benchmark-idle` | 硬件目标 | 13.83% | 21.95 | 73.46 MiB | 102.77 MiB |
| `--benchmark-idle` | 软件目标 | 5.05% | 24.53 | 26.25 MiB | 53.25 MiB |

- CPU 门禁（实时 `--benchmark` 相对基线上升不超过 20%）与帧率门禁全部通过：CPU 反而下降约 18%，FPS 从约 35 提升到约 59。
- 像素门禁：15 款皮肤 full golden 全部通过（`avgMAE` 0.684–1.014、`avgPSNR` 35.82–39.38 dB、单样最差 MAE 最高 2.040，均在既有阈值 `avgMAE<=1.5 / avgPSNR>=34 / worstMAE<=3` 内）；`tests\native\placement_test.exe` 全部 15 款皮肤通过。

## Consequences

- 实时录制与烘焙 worker 共用同一个 `RigRenderer`，两者都受益于更低的固定内存与更快的回读；不再依赖显卡驱动或 D3D 设备池。
- 如果未来渲染路径改为把纹理留在 GPU 上直接合成（不再回读 DIB），需要重新评估硬件目标；届时可用 `--benchmark` 的 CPU/FPS 与本 ADR 数据对比。