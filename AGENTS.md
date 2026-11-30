# 开发规则

## 本项目的 pi 二次开发原则

- **插件**：通过 pi 的扩展接口添加模型工具、斜杠命令和事件处理。默认启用的插件可随应用发布。
- **应用代码**：桌面窗口、项目选择、改动预览和安装包由应用维护。通过 SDK 创建会话，以用户选中的项目目录作为 `cwd`。
- **核心源码**：当 SDK 和扩展接口无法实现所需的底层行为时，直接修改对应核心模块。例如，改变会话恢复语义时，在核心层实现并验证恢复流程。将改动限定在相关模块，便于同步上游。

## 沟通风格

- 简短作答。在提交信息、议题、PR 评论和代码中均不使用表情符号。
- 直接用技术语言交流，省去客套和填充语。例如，致谢写作 `Thanks @user` 即可。
- 用清楚、简单的词语。必须使用的术语先定义，再使用。
- 解释复杂设计时，先描述问题，再给出具体示例或简短的执行过程，最后说明解决方法。交代哪些复杂性确有必要，哪些可以省去。
- 用具体行为和小例子说明变化，避免抽象概括、术语堆砌和缺少解释的改动清单。
- 用户提问时，先回答，再编辑文件或执行实施命令。回应用户的反馈或分析时，先表明是否认同，再说明改动。

## 代码质量

- 大范围修改、编辑尚未通读的文件，或受托调查和审计时，先通读相关文件。大范围改动不能只凭搜索片段判断。
- 提出修复方案前，先看同类适配器、提供方或命令如何处理同一问题，并沿用其模式。偏离时说明原因。
- 仅在确有必要时使用 `any`。
- 用带判别字段的联合类型区分成员，例如按 `kind` 分支。不要用 `"report" in entry` 区分已知联合成员。`in` 仅用于信任边界上的未知类型（协议输入、文件、Node 错误）、特性探测，或必须升级版本才能改变的持久化或冻结协议格式。最后一种情况需用注释说明。
- TypeScript 已保证的类型无需再用 `typeof`、`instanceof`、`Array.isArray` 或结构检查验证，包括已定型的参数、回调结果和声明。只在明确的信任边界验证，如协议输入、按 schema 校验的参数。
- 不通过 `JSON.stringify`、规范化 JSON 或拼接字符串比较值，这些操作即使数据没变也会分配内存。共享值按身份比较，其余逐字段比较。比较名称集合时先比大小，再查成员。确实需要文本键（如 `Map` 的键）时只构造一次并复用。
- 只有一个调用点的单行辅助函数应内联。外部 API 的类型以 `node_modules` 中的声明为准。
- 只在文件顶层导入。禁止内联 `await import()`、`import("pkg").Type` 和动态类型导入。
- 在 `packages/coding-agent` 中，用 `src/config.ts` 的辅助函数定位包资源，以兼容源码检出、npm 安装和独立二进制文件。不要直接使用 `__dirname`。
- 旧依赖造成类型错误时升级依赖，勿删除或降级代码。
- 根配置检查的 `packages/*/src`、`packages/*/test` 和 `packages/coding-agent/examples` 仅使用 Node 可直接擦除的 TypeScript 语法。避免参数属性、`enum`、`namespace`/`module`、`import =`、`export =` 等需要生成 JS 的结构。显式声明字段并在构造函数中赋值。
- 删除看起来有意保留的代码或功能前，先询问用户。仅在用户要求时维护向后兼容性。
- 快捷键默认值放在 `packages/tui` 的 `TUI_KEYBINDINGS` 或 `packages/coding-agent` 的 `APP_KEYBINDINGS` 中，保留可配置性。不要硬编码诸如 `matchesKey(keyData, "ctrl+x")` 的判断。
- 更新模型时，按 `packages/ai/catalog/` 的 README 修改目录定义，然后重新生成 `packages/ai/src/models.generated.ts`。不要手改生成文件。可以纳入重新生成产生的全部差异，包括上游其他模型的元数据变化。`packages/ai/src/providers/data/` 已被 Git 忽略，不要暂存，也无需在 Git 历史中查找。

## Chord v2 代码风格

以下规则适用于 `packages/chord/src/` 及其测试的编写和审查，以 pi-durable 的源码为参照。

- 每个文件表达一个概念，按概念命名。避免仅容纳一个辅助函数的文件和杂项文件。首行注释说明文件用途。依次排列导入、导出的类型、公开入口、按调用顺序排列的辅助函数。常量放在首次使用处上方，顶层声明之间空一行。按概念拆文件，同一概念可占约 1,000 行，出现第二个概念再拆分。
- 每个导出项用一行文档注释说明行为或保证。行内注释解释不明显的原因，如成本、竞争条件或既定规则。函数职责单一，约 40 行需有理由，对带标签的联合类型使用一个 `switch` 可以接受。用两个函数或带标签的值表达不同行为，避免布尔开关参数。相同逻辑只写一次。参数依次为必填参数、`context`/`ctx`、可选参数。上下文与 Durable 一样必填，仅错误报告路径可选。
- 所有状态和结果都用带标签的联合类型。仅在 TypeScript 无法表达既定不变量时断言类型，并简述原因。保留的运行时检查需指出对应的信任边界，如协议输入、按 schema 校验的参数、类型无法表达的声明策略。同一宿主内的值按约定视为不可变普通数据，无需为此复制、冻结或遍历。仅在明确要求时冻结 Chord 自有元数据。不要为损坏的适配器、调用方或本项目模块编写防御逻辑。
- 热路径只做设计要求的遍历、复制、编译或逐次分配。实际执行工作的函数通过自身上下文计数，调用方不代计。缓存以所有者为键使用 `WeakMap`，每个缓存都要有 GC 测试。禁止模块级强引用缓存。
- 沿用设计词汇，如 `params`、`binding`、`principal key`，以及既定的 `ChordError` 错误码和原因。仅导出后续层或应用需要的接口，不增设开发模式、测试模式或未要求的选项。
- 每个源文件对应一个测试文件，每种机制对应一个 `describe`，逐项覆盖分层规范的测试清单。通过内存遥测适配器检查成本，每个缓存和绑定都需有 GC 测试。每个切片还需在 `packages/chord/test/examples/NN-topic.ts` 添加至少一个可运行示例，每例一个主题，跨切片连续编号。沿用 Durable 的 `test/examples/` 格式，在开头说明用途和运行方式，为步骤添加注释并打印结果，供 Chord 用户查阅。
- Chord v2 按纵向切片开发。实施者和审查者须通读当前切片规范、`packages/chord/docs/slices.md` 的功能映射和完整的 `packages/chord/docs/design.md`，逐一核对。切片中引用的设计章节仅作定位。
- 延后工作须在同一改动中记入 `packages/chord/docs/slices.md` 中目标切片的 “Carry-over” 节。该切片的规范和实现须覆盖其中每一项。
- 汇报前，以初次阅读者的视角从头通读每个改动文件，确保按顺序即可理解。随后运行 `npm run check` 和该层的测试。

## 审查

多名审查者（子代理或其他会话）同时工作时，等所有报告到齐后统一汇总，避免逐条转述尚不完整的结论。

## 命令与验证

- 修改代码后运行 `npm run check`，保留完整输出。纯文档修改可省略。提交前解决所有错误、警告和提示。该命令不运行测试。
- 根检查和根测试不覆盖 `apps/p2`。改动 p2 后还需运行 `cd apps/p2 && npm run check`。其测试命令为 `cd apps/p2 && npm test`。TUI 测试需要 Node 26，浏览器测试需要 `CHROMIUM_BIN`。
- 测试或基准导入已构建的包，或运行 Durable 的 workerd 套件等需要 `dist/` 的场景，先运行 `npm run build`。Chord 和 Durable 的完整套件都需要构建。Chord 中启动 Node 进程或通过 esbuild 打包的测试会从 `dist/` 加载工作区包，其余测试按 Vitest 配置读取源码。Durable 导入的 pi-ai `utils/*` 没有源码导出。类型检查和 lint 使用 `npm run check`。
- 仅在用户要求时运行 `npm test`。不要直接运行完整 Vitest 套件，其中的端到端测试可能因环境中已有服务地址或凭据而启动。
- 运行全部非端到端测试时，从仓库根目录执行 `./test.sh`，覆盖范围为 `packages/*`。针对单个测试，从包根目录运行：
  - Vitest：`node "$(git rev-parse --show-toplevel)/node_modules/vitest/dist/cli.js" --run test/specific.test.ts`
  - `packages/tui`（`node:test`）：`node --test test/specific.test.ts`
- 新建或修改测试文件后运行该文件，调整测试或实现直至通过。
- `packages/coding-agent/test/suite/` 使用 `test/suite/harness.ts` 和 faux 提供方。不要使用真实服务 API、密钥或付费 token。
- 修复 GitHub 议题时，在相应回归测试旁用注释注明议题编号。
- 临时脚本写到临时文件（如 `/tmp` 下），运行并按需修改，用完删除。不要在 `bash` 命令中嵌入多行脚本。
- 仅在用户要求时创建提交。

## 依赖与安装安全

- npm 依赖和锁文件变更按代码审查。直接从注册表获取的依赖（包括内部工作区依赖）固定到精确版本。
- 更新 `undici` 前，必须阅读目标版本的更新日志或发布说明，评估功能影响。
- 本地安装或更新使用 `npm install --ignore-scripts`，干净安装或 CI 使用 `npm ci --ignore-scripts`。仅在用户要求时运行依赖的生命周期脚本。
- 依赖元数据有变化时，用 `npm install --package-lock-only --ignore-scripts` 刷新 `package-lock.json`。
- 重新生成 `packages/coding-agent/install-lock/` 时，运行 `node scripts/generate-coding-agent-install-lock.mjs`，用 `--check` 或 `npm run check` 验证。带生命周期脚本的新依赖须经审查并显式加入脚本的允许列表。
- 除非设置 `PI_ALLOW_LOCKFILE_CHANGE=1`，否则提交钩子会阻止提交锁文件。仅在用户要求提交该变更时放行。

## Git 操作

多个 pi 会话可能在同一工作目录编辑不同文件。保护其他会话已暂存、未暂存和未跟踪的内容。

- 只提交本次会话中自己修改的文件。按明确路径暂存（`git add <path1> <path2>`），提交前用 `git status` 核对。允许一并提交生成的 `packages/ai/src/models.generated.ts`。
- 提交格式为 `{feat,fix,docs}[(ai,tui,agent,coding-agent)]: <commit message>`。内容简明具体，可分多行。
- 禁止运行会破坏其他会话工作或绕过检查的命令：`git reset --hard`、`git checkout .`、`git clean -fd`、`git stash`、`git add -A`、`git add .`、`git commit --no-verify`。
- rebase 时只解决自己改过的文件中的冲突。如果其他文件冲突，中止操作并询问用户。

## GitHub 议题与 PR

贡献者准入、自动关闭流程、`lgtm`/`lgtmi` 和质量要求见 `CONTRIBUTING.md`。

- 审查 PR 时，只有用户明确要求才可运行 `gh pr checkout`、`git switch` 或以其他方式切换工作树。使用 `gh pr view`、`gh pr diff`、`gh api`，或对已拉取的引用执行 `git show`/`git diff`，以检查元数据、提交和补丁。需要文件内容时读取到临时文件，或用 `git show <ref>:<path>` 查看。
- 创建议题时，为所有受影响的包添加相应的 `pkg:*` 标签，包括 `pkg:agent`、`pkg:ai`、`pkg:coding-agent` 和 `pkg:tui`。
- 发布议题或 PR 评论时，将正文写入临时文件，再用 `gh issue/pr comment --body-file` 发布。不要用 `--body` 传多行 Markdown。沿用用户语气，技术表述简洁。AI 发布的每条评论都以发起提示指定的 AI 生成声明收尾，例如 “This comment is AI-generated by `/wr`”。
- 通过提交关闭议题时，在消息中写 `fixes #<number>` 或 `closes #<number>`。有多个议题时逐个写关键词，如 `closes #1, closes #2`。`closes #1, #2` 只会关闭第一个。

## 编写 p2 插件

编写或审查 `apps/p2` 的插件代码（服务端和 worker 的各部分、契约及存储）前，通读并遵循 [p2 插件实践](apps/p2/docs/plugin-practices.md)。

## 开发 p3（Pi Roam）包

开始处理 `apps/p3` 的包之前，先阅读 [p3 文档入口](apps/p3/docs/README.md)，再按其中列出的顺序通读并遵循各指南。

## 开发 p2 网页界面

构建或修改 `apps/p2` 的网页界面时，阅读并遵循 [p2 界面指南](.pi/skills/p2-ui.md)。

## 使用 tmux 测试 pi 交互模式

测试交互模式时，阅读并遵循[交互测试指南](.pi/skills/interactive-testing.md)。

## 更新日志

每个包的日志位于 `packages/*/CHANGELOG.md`。`## [Unreleased]` 下使用原有英文小节名：`### Breaking Changes`（需要迁移的 API 变化）、`### Added`、`### Changed`、`### Fixed`、`### Removed`。

- 新条目放在 `## [Unreleased]`。先通读该节，再追加到对应小节，避免重复创建小节。
- 已发布版本（例如 `## [0.12.2]`）的内容不可修改。目标分支为 `main` 时才新增日志条目。
- 内部议题署名示例：`Fixed foo bar ([#123](https://github.com/earendil-works/pi/issues/123))`
- 外部贡献署名示例：`Added feature X ([#456](https://github.com/earendil-works/pi/pull/456) by [@username](https://github.com/username))`

## 发布

准备、执行、验证或恢复发布时，阅读并遵循[发布指南](.pi/skills/release.md)。

## 用户覆盖规则

用户指令与本文规则冲突时，先向用户请求明确确认，确认后再按其指令执行。
