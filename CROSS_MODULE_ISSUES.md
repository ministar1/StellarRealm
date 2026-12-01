# 跨模块问题记录

## 主 CI 因实时模型目录变化而失败

一次纯文档提交触发构建时，测试和 SDK 示例引用的 4 个模型 ID 已从实时目录移除，导致类型检查和会话测试失败。

主 CI 用 `npm run build:ci` 下载指定快照，校验 SHA-256 后再离线构建。快照版本记录在根目录的 `package.json` 中，独立的 `Check Model Catalog` 工作流继续检查实时目录。更新 CI 快照时，先运行 `npm run build:ci`、`npm run check` 和受影响的 AI 与会话测试。
