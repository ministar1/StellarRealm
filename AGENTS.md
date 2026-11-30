# 开发规则

## 项目目标与设计

本项目基于 pi 开发个人使用的 coding agent，以本项目的实际需求为目标。

- 在本项目中，以所有者和长期维护者的视角自主作出设计判断，选择符合实际需求、实现简洁且易于维护的方案。
- **插件**：工具、斜杠命令和事件处理优先通过 pi 的扩展接口实现，默认启用的插件可随应用发布。
- **应用代码**：界面、项目选择、改动预览和分发由应用层负责。通过 SDK 创建会话时，使用目标项目目录作为 `cwd`。
- **核心源码**：需要改变底层行为，或核心实现更清晰、维护成本更低时，可以直接修改对应模块。保持改动聚焦，并考虑同步上游的成本。
- 用户当前明确的要求优先于本文；需求有歧义或相互矛盾时再澄清。

## 开发约定

- 按任务范围阅读相关代码，参考同类实现和所在模块的风格。大范围重构或审计时通读相关模块。
- 避免不必要的 `any`，优先用判别字段表达联合类型。运行时校验集中在外部输入等信任边界。
- 正常重构可自行调整内部实现和调用方；涉及仍在使用的功能、会话或配置格式时，说明影响，按实际需要处理兼容或迁移。
- 在 `packages/coding-agent` 中，通过 `src/config.ts` 的辅助函数定位包资源，兼容源码检出、npm 安装和独立二进制文件。
- 根配置检查的 `packages/*/src`、`packages/*/test` 和 `packages/coding-agent/examples` 使用 Node 可直接擦除的 TypeScript 语法，避免参数属性、`enum`、`namespace` 等需要转换的结构。
- 快捷键默认值放在 `packages/tui` 的 `TUI_KEYBINDINGS` 或 `packages/coding-agent` 的 `APP_KEYBINDINGS` 中，保持可配置。
- 修改模型目录时，按 [目录说明](packages/ai/catalog/README.md) 更新并重新生成 `packages/ai/src/models.generated.ts`，不要手改生成文件。`packages/ai/src/providers/data/` 是被忽略的数据目录，不要暂存。

## 检查与测试

- 代码改动后运行适用的检查和相关测试；纯文档修改可省略代码检查。修复本次改动引入的问题，如实说明已有失败和未完成的验证。
- 仓库根目录运行 `npm run check`。它包含格式、类型和依赖一致性检查，会自动格式化并写入文件；运行后检查差异。该命令不代替测试。
- 默认运行受影响的本地测试。需要对 `packages/*` 做全量回归时，从根目录运行 `./test.sh`；它隔离用户目录和环境后调用 `npm test`，覆盖脚本测试和 `packages/*`。不要直接运行继承真实凭据的完整套件。
- 单文件测试在对应包目录运行：

  ```bash
  # 使用 Vitest 的包
  node "$(git rev-parse --show-toplevel)/node_modules/vitest/dist/cli.js" --run test/specific.test.ts

  # packages/tui
  node --test test/specific.test.ts
  ```

- 测试或基准依赖 `dist/` 时，先运行 `npm run build`；Chord 和 Durable 的完整测试套件需要构建。
- `packages/coding-agent/test/suite/` 使用 `test/suite/harness.ts` 和 faux 提供方，不使用真实服务 API、密钥或付费 token。
- 根目录的类型检查和测试不覆盖 `apps/p2`、`apps/p3`；在各应用目录运行其 `npm run check` 和相关测试。p2 的 TUI 测试需要 Node 26，浏览器测试需要 `CHROMIUM_BIN`；p3 的环境要求见其文档。

## 依赖

- 从注册表获取的直接依赖固定到精确版本，依赖和锁文件变更一并审查。更新 `undici` 前阅读目标版本的发布说明。
- 本地安装使用 `npm install --ignore-scripts`，干净安装和 CI 使用 `npm ci --ignore-scripts`；仅在用户要求时运行依赖的生命周期脚本。
- 依赖元数据变化后，用 `npm install --package-lock-only --ignore-scripts` 刷新 `package-lock.json`。
- 重新生成 coding-agent 安装锁时，运行 `node scripts/generate-coding-agent-install-lock.mjs`，用 `--check` 或 `npm run check` 验证。新增生命周期脚本依赖须经审查后加入生成脚本的允许列表。

## Git 与交付

- 保护其他会话已暂存、未暂存和未跟踪的内容。按明确路径暂存，提交前核对 `git status` 和差异；不使用丢弃他人工作或绕过检查的命令。
- 仅在用户要求时创建提交，提交信息沿用仓库格式，内容简明具体。提交钩子要求放行锁文件时，仅为已获授权的锁文件提交设置 `PI_ALLOW_LOCKFILE_CHANGE=1`。
- 审查 PR 优先使用 `gh pr view`、`gh pr diff`、`git show` 或 `git diff`，避免切换正在使用的工作树。用 `gh` 发布多行正文时使用 `--body-file`。
- 需要记录变更时，追加到对应包 `CHANGELOG.md` 的 `[Unreleased]` 下，沿用现有小节；不改已发布版本。议题和 PR 链接指向本次实际使用的仓库。

## 按需阅读

仅在涉及对应模块或任务时阅读以下文档；需要的细节按文档入口继续查阅。

| 工作范围 | 文档入口 |
| --- | --- |
| Chord 开发 | [设计](packages/chord/docs/design.md)、[切片映射](packages/chord/docs/slices.md)及当前切片规范 |
| p2 插件 | [插件实践](apps/p2/docs/plugin-practices.md) |
| p2 网页界面 | [界面指南](.pi/skills/p2-ui.md) |
| p3 开发 | [p3 文档入口](apps/p3/docs/README.md) |
| pi 交互模式测试 | [交互测试指南](.pi/skills/interactive-testing.md) |
| 发布 | [发布指南](.pi/skills/release.md)，按本项目的包名和发布目标使用 |
| 向上游贡献 | [贡献指南](CONTRIBUTING.md)；其中的贡献者准入和上游流程仅在此场景适用 |

## 沟通

- 默认用中文，简洁直接。复杂设计说明问题、方案和关键取舍，必要时用小例子解释。
- 汇报改动原因、实际效果和验证结果。多名审查者并行工作时，汇总完整报告后给出结论。

