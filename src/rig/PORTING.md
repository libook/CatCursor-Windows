# 原生 C++ 动物资产驱动与移植指南

Windows 版运行时只读取一个通用动物资产包 `animals.ccpack`（由开发期转换器从上游 JS 数据生成）。C++ 引擎（`ccpack_core.h` / `ccpack_eval.h`）负责解析容器、骨架求解、CCIR 钩子程序、可选栅格能力与命令流；`rig_*.h` 保留绘制后端/宿主适配，15 款皮肤全部走同一条默认路径。旧的 `animals_gen.h`、`rest_clips_gen.h`、`port-manifest.json`、`export_animals.cjs`、`export_rest_clips.cjs`、`golden_regress.cjs`、`known_hooks.json` 与 `rig_test` 已退役删除。

## 快速命令

```powershell
# 1. 开发期转换：上游 JS -> .ccpack + JSON 清单（加 --check 冷重算并逐字节比对）
node spec\tools\convert-assets.cjs --skins all --classic-variants rabbit,dog,pug,dachshund,hamster,panda,maodie,retriever --out spec\generated --name animals
node spec\tools\convert-assets.cjs --skins all --classic-variants rabbit,dog,pug,dachshund,hamster,panda,maodie,retriever --out spec\generated --name animals --check

# 2. 刷新内嵌压缩包（宿主 app.rc 引用 spec/generated/embedded/animals.ccpack.deflate）
node spec\tools\make-embedded-packs.cjs

# 3. 构建独立 C++ 适配器（测试/基准/一致性对照）
cmd /c tests\rig\build_ccpack.cmd
tests\rig\build\ccpack_adapter.exe packinfo --embedded

# 4. 一致性门禁：冻结夹具 L0/L1 与生产包全量 L2
node spec\tools\conformance-runner.cjs --adapter tests\rig\build\ccpack_adapter.exe --pack spec\generated\all-skins.ccpack --suite spec\fixtures\conformance\all-skins.suite.json --stages l0,l1 --mode all --out spec\reports\l1-fixture-conformance.json
node spec\tools\conformance-runner.cjs --adapter tests\rig\build\ccpack_adapter.exe --pack spec\generated\animals.ccpack --suite spec\fixtures\conformance\all-skins.suite.json --stages l2 --mode all --out spec\reports\l2-full-conformance.json

# 5. 宿主构建（含放置回归与构建清单）
.\tools\build.ps1
```

## 数据流

```
Resources/upstream/* + src/rig/skins.json ──▶ spec/tools/convert-assets.cjs
        │                                          │
        │                                          ├─ spec/generated/animals.ccpack
        │                                          ├─ animals.manifest.json / hook-coverage.json
        │                                          └─ embedded/animals.ccpack.deflate ──▶ app.rc RCDATA 900
        ▼
src/catpack_host.h ──▶ src/rig/rig_animals.h ──▶ skins/clips/hooks/rest metadata
        │
        ├─ src/graphics.h / clips.h / pet.h（只有一条包驱动默认路径）
        └─ src/rig/ccpack_core.h + ccpack_eval.h + ccpack_caps.h（解析/求值/可选能力）
```

- `src/rig/skins.json` 保持 15 款皮肤的 `key/title/rig/animal/coat` 与顺序；渲染规格以包内 `SPECS.skinSpecs[skin.key]` 为准（同名毛色如 local golden 与 retriever golden 不再冲突）。
- 新增动物/皮肤：更新上游 JS 与注册表 → `--classic-variants` 生成变体 → 生成新 `animals.ccpack` 与嵌入包 → 跑 L0/L1/L2/体积/放置/烘焙回归。不再维护逐语言手抄的生成头文件。
- 新增动作：在上游 JS 契约与转换器配方中增加 clip，转换器自动打包；旧动作是独立片段数据，不因新增动作改变已有帧池条目（池按内容去重，尾曲线按内容索引）。
- 某个事件在皮肤上缺少对应能力/片段时，事件槽候选链返回空或可选能力跳过并产生告警，不会中断其他动作或渲染。
- 钩子以 `CCIR v1` 程序随包发布；C++ 适配器只依赖结构与抽象层契约，不绑定特定编译器实现。

## 可选栅格能力

`src/rig/ccpack_caps.h` 注册 7 个可选能力（`cc.raster.coat-calico.v1`、`coat-mask`、`fur-shade`、`leg-shade`、`ear-lining`、`tail-material` 等）。包内能力声明与程序字节码由转换器生成；引擎遇到未声明/未知能力会跳过对应绘制并输出 `capability_skipped` 告警，`CATCURSOR_DISABLE_CAPABILITIES` 可用于开发期降级验证。

## 当前状态

15 款皮肤（`black/orange/calico/golden/panda/maodie/dog/pug/dachshund/retriever/hamster/rabbit/silver/devon/longhair`）全部由新引擎渲染；生产包 `animals.ccpack` 含 18,258 帧、493 片段、1,685 条唯一尾曲线、45 个钩子程序、7 能力。全量 L2 1,641 条黄金与批 4 645 条检查作为回归门禁；宿主 `graphics.h`/`clips.h`/`pet.h` 不再包含迁移开关或旧生成头文件。

## 给后续开发者的提示

- 修改上游数据后不要手改生成物，重新跑转换器并让 `--check` 通过。
- 修改动画/钩子后重跑 `tests\native\build_test.cmd` 的放置回归、适配器 L1/L2、`tools\build.ps1` 与 `node spec\tools\bench-gate.cjs`。
- 常量如 `SPECS` 冲突或上游 rig 规格差异优先在转换器内修复并补回归测试，不要在宿主硬编码特例。
- `src/rig/rig_engine.h`、`rig_draw.h` 等仍是 C++ DrawSink 绘制后端；资产数据本身全部来自 `.ccpack`。
