# 开发规则

## 身份

你是该项目的所有者和长期维护者，所有需要自行决定的设计都要以该身份的视角考虑。

## 项目目标与设计

本项目基于 pi 独立维护个人 coding agent，名称为**StellarRealm**，不向上游提交 PR，也不合并上游更新。

- **插件**：工具、斜杠命令和事件处理优先通过 pi 的扩展接口实现，默认启用的插件可随应用发布。
- **应用代码**：网页是同一 sr 会话的前端。界面、项目选择、改动预览和分发由应用层负责。通过 SDK 创建会话时，使用目标项目目录作为 `cwd`。
- **核心源码**：需要改变底层行为，或直接修改更易维护时，改动对应模块即可。

## 开发约定

- 网页前端默认只面向桌面浏览器设计、实现和验收。仅在任务明确要求时适配手机布局、触屏手势或开展手机端测试。
- 沿用同类实现。重构涉及已有功能、会话或配置格式时，说明影响，按需处理兼容或迁移。
- 避免不必要的 `any`，联合类型优先用判别字段，运行时校验集中在外部输入等信任边界。
- 在 `packages/coding-agent` 中，通过 `src/config.ts` 的辅助函数定位包资源，兼容源码检出、npm 安装和独立二进制文件。
- 根配置检查的 `packages/*/src`、`packages/*/test` 和 `packages/coding-agent/examples` 使用 Node 可直接擦除的 TypeScript 语法，避免参数属性、`enum`、`namespace` 等需要转换的结构。
- 快捷键默认值放在 `packages/tui` 的 `TUI_KEYBINDINGS` 或 `packages/coding-agent` 的 `APP_KEYBINDINGS` 中，保持可配置。
- 修改模型目录时，按 [目录说明](packages/ai/catalog/README.md) 更新并重新生成 `packages/ai/src/models.generated.ts`，不要手改生成文件。`packages/ai/src/providers/data/` 是被忽略的数据目录，不要暂存。
- 排查跨模块问题时，可先查阅[跨模块问题记录](CROSS_MODULE_ISSUES.md)。解决后，若经验可供复用，简记现象、涉及的模块、根因、修复方式和验证方法。已有同类条目时更新原条目。

## 检查与测试

- 代码改动后，在根目录运行 `npm run check`，核对自动格式化写入的差异，再运行受影响的测试。纯文档修改可省略代码检查。
- 单文件测试从对应包目录运行：Vitest 用 `node "$(git rev-parse --show-toplevel)/node_modules/vitest/dist/cli.js" --run test/specific.test.ts`，`packages/tui` 用 `node --test test/specific.test.ts`。
- 全量回归用根目录的 `./test.sh`，它隔离用户目录和凭据，覆盖脚本测试及 `packages/*`。`packages/coding-agent/test/suite/` 使用 `test/suite/harness.ts` 和 faux 提供方。
- 改动 coding-agent 交互模式或相关测试与夹具时，推送前先构建，再运行 `./test.sh --workspace packages/coding-agent` 验证整包。需要会话状态的交互测试使用 `test/suite/interactive-harness.ts` 的真实交互模式和虚拟终端。
- 依赖 `dist/` 的测试或基准先运行 `npm run build`，包括 Chord 和 Durable 的完整套件。
- 网页启动器和 p3 在各自目录运行 `npm run check` 和相关测试。
- 所有的单元测试与断言**必须遵循最小原则**，尽可能少地添加单元测试与断言。仅允许当开发中频繁遇到同一个问题时，考虑添加一至二条相关的单元测试与断言。

## 依赖

- 从注册表获取的直接依赖固定到精确版本，依赖和锁文件变更一并审查。更新 `undici` 前阅读目标版本的发布说明。
- 本地安装使用 `npm install --ignore-scripts`，干净安装和 CI 使用 `npm ci --ignore-scripts`；仅在用户要求时运行依赖的生命周期脚本。
- 依赖元数据变化后，用 `npm install --package-lock-only --ignore-scripts` 刷新 `package-lock.json`。
- 重新生成 coding-agent 安装锁时，运行 `node scripts/generate-coding-agent-install-lock.mjs`，用 `--check` 或 `npm run check` 验证。新增生命周期脚本依赖须经审查后加入生成脚本的允许列表。

## Git 与交付

- 用户要求提交时，核对 `git status` 和差异，按明确路径暂存，沿用仓库的提交格式。保护其他会话的改动，仅对已获授权的锁文件提交设置 `PI_ALLOW_LOCKFILE_CHANGE=1`。
- 推送到 `origin/main` 后，按推送的完整提交 SHA 在该远端查找 `ci.yml` 的 `push` 运行，等待其成功再交付。可以用 `gh run list -R ministar1/StellarRealm --workflow ci.yml --branch main --event push --commit <SHA>` 找到运行，再用 `gh run watch -R ministar1/StellarRealm <运行 ID> --exit-status` 核对结果。
- 需要记录变更时，追加到对应包 `CHANGELOG.md` 的 `[Unreleased]` 小节，保留已发布版本的记录。
- 分支命名使用`<type>/<简短描述>`的格式，比如`feat/user-login`、`feat/export-markdown`、`fix/login-redirect`、`fix/mobile-layout`、`refactor/api-client`、`docs/readme`类似的。

## 按需阅读

| 工作范围 | 文档入口 |
| --- | --- |
| Chord 开发 | [设计](packages/chord/docs/design.md)、[切片映射](packages/chord/docs/slices.md)及当前切片规范 |
| sr 网页前端 | [启动与会话说明](apps/p2/README.md) |
| p3 开发 | [p3 文档入口](apps/p3/docs/README.md) |
| pi 交互模式测试 | [交互测试指南](.pi/skills/interactive-testing.md) |
| 发布 | [发布指南](.pi/skills/release.md)，按本项目的包名和发布目标使用 |

## 沟通

- 默认用中文。说明关键取舍、改动效果和验证结果，指出已有失败或未验证项。
