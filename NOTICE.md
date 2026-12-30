# Notices and attribution

CatCursor Windows 原生版及其规范、工具与派生验收真值遵循 MIT 许可证（见根 `LICENSE` 与 `spec/LICENSE`）。

## 上游项目与素材

- 原项目与 Windows 实现来源：[SpaceX-Vision/CatCursor](https://github.com/SpaceX-Vision/CatCursor)（MIT）。
- v1.8.0 的三只新猫（银渐层、三花德文、蓝灰英长）、重做的休息周期、推球四档步态、紧密跟随及相关上游脚本与数据来自 [ICLiuLi/CatCursor4Win](https://github.com/ICLiuLi/CatCursor4Win)（MIT）。
- 金毛模型（上游 `animals.js`）与动物音效素材来自上游 v1.3.0（MIT）。
- 更新包解压使用 [miniz](https://github.com/richgel999/miniz) 的 `tinfl`（MIT，见 `src/third_party/miniz-LICENSE.txt`）。

## 规范与派生真值

- `spec/` 下的规范正文、schema、参考转换器、validator、conformance runner、夹具生成脚本为原创/派生工具代码，采用 MIT 许可。
- L1 向量、L2 黄金帧与能力矩阵由上游 JS 真值渲染或从转换器数据派生；其来源与上游许可继续适用上述署名。完整 15 款资产包、生成物与黄金帧不得脱离上游许可单独再分发，且不进入发行 zip。
- 发行 zip 仅包含程序可执行文件、`LICENSE`、`NOTICE.md` 与 README；运行所需的单一 `animals.ccpack` 以内嵌资源形式打包在 exe 内，不单独分发资产包或测试黄金帧。
