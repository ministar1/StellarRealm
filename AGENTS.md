# StellarRealm 开发规则

StellarRealm 是基于 pi 独立维护的个人 coding agent。不向上游提交 PR，也不合并上游更新。以长期维护者的视角决策，默认用中文说明关键取舍、改动效果、验证结果和未验证项。

## 设计与实现

- 工具、斜杠命令和事件处理优先使用 pi 扩展接口。默认插件可随应用发布。改变底层行为或直接修改更易维护时，改对应核心模块。
- 网页与终端共用同一 sr 会话。界面、项目选择、改动预览和分发由应用层负责。SDK 会话的 `cwd` 必须是目标项目目录。
- 网页默认只面向桌面浏览器设计、实现和验收。仅按明确要求适配或测试手机和触屏。
- 沿用同类实现。涉及现有功能、会话或配置格式的重构要说明影响，按需处理兼容或迁移。
- 避免不必要的 `any`，联合类型优先用判别字段，运行时校验集中在信任边界。根配置检查的 `packages/*/src`、`packages/*/test` 和 `packages/coding-agent/examples` 使用 Node 可直接擦除的 TypeScript 语法。
- coding-agent 的包资源通过 `src/config.ts` 定位，兼容源码检出、npm 安装和独立二进制。快捷键默认值放在 tui 的 `TUI_KEYBINDINGS` 或 coding-agent 的 `APP_KEYBINDINGS` 中。
- 修改模型目录时按[目录说明](packages/ai/catalog/README.md)重新生成 `packages/ai/src/models.generated.ts`，不要手改生成文件。不要暂存 `packages/ai/src/providers/data/`。

## 验证

- 代码改动后，在根目录运行 `npm run check`，核对自动格式化的差异，再运行受影响的测试。纯文档修改可省略代码检查。
- 单文件测试在对应包目录运行。Vitest 用 `node "$(git rev-parse --show-toplevel)/node_modules/vitest/dist/cli.js" --run test/specific.test.ts`，tui 用 `node --test test/specific.test.ts`。
- 依赖 `dist/` 的测试或基准先运行 `npm run build`，包括 Chord 和 Durable 的完整套件。根目录 `./test.sh` 隔离用户目录和凭据，覆盖脚本测试及 `packages/*`。
- 改动 coding-agent 交互模式或相关测试与夹具时，推送前先构建，再运行 `./test.sh --workspace packages/coding-agent`。会话测试用 `test/suite/harness.ts` 和 faux，需要真实交互状态时用 `test/suite/interactive-harness.ts` 和虚拟终端。
- 根检查已包含 `apps/p2` 启动器检查。网页改动还需验证受影响的桌面操作和会话行为。
- 单元测试与断言遵循最小原则。仅在开发中反复遇到同类问题时，考虑新增一至两条相关测试与断言。

## 依赖

- 注册表直接依赖固定精确版本，依赖和锁文件一并审查。更新 `undici` 前阅读目标版本发布说明。
- 本地安装用 `npm install --ignore-scripts`，干净安装和 CI 用 `npm ci --ignore-scripts`。仅在用户要求时运行依赖的生命周期脚本。
- 依赖元数据变化后，用 `npm install --package-lock-only --ignore-scripts` 刷新根锁。coding-agent 安装锁用 `node scripts/generate-coding-agent-install-lock.mjs` 生成，追加 `--check` 或运行根检查验证。新增生命周期脚本依赖须经审查后加入生成脚本允许列表。

## Git 与交付

- 分支名用 `<type>/<简短描述>`，如 `fix/login-redirect`。需要记录变更时追加到对应包 `CHANGELOG.md` 的 `[Unreleased]`，保留已发布记录。
- 用户要求提交时，核对状态与差异，按明确路径暂存，沿用仓库提交格式，保护其他会话的改动。仅对已获授权的锁文件提交设置 `PI_ALLOW_LOCKFILE_CHANGE=1`。
- 推送到 `origin/main` 后，按完整提交 SHA 核对该远端 `ci.yml` 的 `push` 运行，等待成功再交付。命令见 [GitHub 工作指南](.pi/skills/github-work.md)。

## 按需阅读

按任务查相关章节和源码，优先参考最接近的示例。涉及接口契约、生命周期或兼容性时，沿文档链接核对相关约定。历史决策、旧切片和规划仅作背景。HTML 教程有同目录 `book.md` 时优先读 Markdown。

| 任务 | 入口 |
| --- | --- |
| coding-agent 概览 | [使用与开发入口](packages/coding-agent/README.md)、[运行机制](packages/coding-agent/docs/how-pi-works.md) |
| 扩展开发 | [扩展接口](packages/coding-agent/docs/extensions.md)、[扩展示例](packages/coding-agent/examples/extensions/) |
| SDK 与会话管理 | [SDK 指南](packages/coding-agent/docs/sdk.md)、[SDK 示例](packages/coding-agent/examples/sdk/) |
| 自定义工作流 | [Skills](packages/coding-agent/docs/skills.md)、[提示词模板](packages/coding-agent/docs/prompt-templates.md)、[Pi 包](packages/coding-agent/docs/packages.md) |
| 终端界面 | [TUI 组件](packages/coding-agent/docs/tui.md)、[主题](packages/coding-agent/docs/themes.md)、[快捷键](packages/coding-agent/docs/keybindings.md) |
| 模型与供应商配置 | [模型配置](packages/coding-agent/docs/models.md)、[自定义供应商](packages/coding-agent/docs/custom-provider.md)、[环境变量](packages/coding-agent/docs/environment-variables.md) |
| 工具集成与脚本 | [MCP](packages/coding-agent/docs/mcp.md)、[Codemode 脚本、分类器与图像模型](packages/coding-agent/docs/codemode.md) |
| sr 桌面网页 | [启动与会话](apps/p2/README.md) |
| Chord | [功能映射](packages/chord/docs/slices.md#feature-map) → [设计对应章节](packages/chord/docs/design.md)及相关模块 README |
| 新增供应商 | [接入指南](.pi/skills/add-llm-provider.md) |
| 交互测试与发布 | [交互冒烟测试](.pi/skills/interactive-testing.md)、[发布指南](.pi/skills/release.md) |
| 跨模块排错 | [问题记录](CROSS_MODULE_ISSUES.md)。有复用价值时简记现象、模块、根因、修复和验证，同类问题更新原条目。 |
