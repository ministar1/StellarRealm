# StellarRealm

这是基于 [Pi](https://github.com/earendil-works/pi) 独立维护的终端编程助手。你可以从任意项目目录启动它，让它阅读代码、修改文件或运行测试。新会话默认启用 `read`、`bash`、`edit`、`write`、`grep`、`find` 和 `codemode`。

<a id="getting-started"></a>

## 在 Windows 上启动

准备好 Git for Windows、PowerShell 和带 npm 的 Node.js 22.19 或更高版本，首次使用时只需执行一次以下命令。

```powershell
git clone https://github.com/ministar1/StellarRealm.git
Set-Location StellarRealm
npm ci --ignore-scripts
npm run hydrate:model-data
npm install --global --install-links=false --ignore-scripts ./scripts/sr
sr --version
```

在任意终端切换到要处理的项目，输入 `sr` 即可启动。将下面的路径换成你自己的项目目录。

```powershell
Set-Location C:\path\to\your-project
sr
```

首次使用时，输入 `/login` 连接模型提供方，再输入任务。`sr` 链接到这份源码，每次启动都会加载当前代码。移动源码目录后，在新位置重新执行上面的全局安装命令。要移除入口，运行 `npm uninstall -g sr`。详见[入门指南](packages/coding-agent/docs/quickstart.md)和 [Windows 配置](packages/coding-agent/docs/windows.md)。

### 更新此版本

先确认源码目录是从本仓库克隆且工作区干净，再在该目录运行以下命令。

```powershell
git pull --ff-only origin main
npm ci --ignore-scripts
npm run hydrate:model-data
```

此版本关闭了 CLI 自更新。要单独更新扩展或模型目录，运行 `sr update --extensions` 或 `sr update --models`。推送版本标签后，发布工作流会把构建和测试通过的独立可执行文件上传到[本仓库的 GitHub Releases](https://github.com/ministar1/StellarRealm/releases)。

### 直接同步供应商模型

在网页「设置 → 模型与连接」中点击「更新模型列表」，即可同步已配置的供应商。新模型会出现在选择器中，当前会话继续使用原模型。

在终端可以单独查询一家供应商。将 `openai` 换成对应的供应商 ID，也可以使用 `models.json` 中的自定义 ID。

```powershell
sr update --models --direct openai
sr --list-models openai
```

省略 ID 可批量同步已配置的供应商。上面的 `openai` 命令同时支持 ChatGPT 订阅登录和 OpenAI API 密钥。通过 OpenAI Codex 登录时使用 `openai-codex`。直接同步还支持提供模型列表的 OpenAI 兼容接口、Anthropic、Google Gemini、Mistral 和 OpenRouter。其他不支持直接同步的订阅登录仍可使用 `sr update --models`。

同步后在当前会话重新打开 `/model`。结果缓存在 `~/.pi/agent/models-direct.json`，已有目录和手动配置优先。供应商可能只返回模型 ID，缺少的上下文长度、价格等信息可通过 [`models.json` 的 `modelOverrides`](packages/coding-agent/docs/models.md#sync-models-directly) 补充。

### macOS、Linux 和 Nix

macOS 和 Linux 使用与 Windows 相同的 npm 安装和模型准备命令，在目标项目目录调用源码目录中的 `pi-test.sh`。使用 Nix 时，在本地源码目录运行 `nix build .` 或 `nix run .`。离线构建读取 `nix/model-catalog.json` 固定的模型目录版本。

### 网页版桌面快捷方式

在目标项目中运行 `sr --web`，或在已运行的 `sr` 中输入 `/web`，即可从浏览器操作同一个会话。模型、凭证、历史、项目指令和工具确认都由这个 `sr` 进程管理。关闭网页后仍可回到终端继续。

在要使用网页版的电脑上安装依赖并准备好模型数据，然后从仓库根目录运行以下命令。

```sh
npm run setup:web
```

输入 `y` 会在当前用户的桌面创建「StellarRealm 网页版」，按回车跳过。双击快捷方式会在后台启动服务并打开默认浏览器。再次双击会打开已有实例。关闭最后一个网页标签后，桌面启动的服务会自动结束。默认端口是 `8788`，在设置时指定 `PORT` 可把该端口保存到快捷方式。

支持 Windows、macOS、Linux 图形桌面，以及启用 Windows 互操作的 WSL。移动仓库或更换 Node 后，重新运行设置即可更新入口。已选定创建时可直接运行 `npm run setup:web -- --create-shortcut`。源码入口也支持 `npm --prefix apps/p2 start -- --project <项目路径>`。详见[网页版启动与旧数据说明](apps/p2/README.md)。

## 主要包

| 工作区包 | 用途 |
| --- | --- |
| [@earendil-works/pi-coding-agent](packages/coding-agent) | 终端编程助手、CLI 和 SDK |
| [@earendil-works/pi-agent-core](packages/agent) | 执行模型调用、工具调用和状态管理 |
| [@earendil-works/pi-ai](packages/ai) | 多家模型提供方的统一接口 |
| [@earendil-works/pi-tui](packages/tui) | 终端界面与差量渲染 |
| [@earendil-works/pi-durable](packages/durable) | 持久化会话、任务和文档 |
| [@earendil-works/chord](packages/chord) | 跨进程应用运行时，提供契约、存储、插件和客户端 |
| [@earendil-works/pi-telemetry](packages/telemetry) | 遥测接口、参考适配器和一致性测试 |

这些包沿用原有工作区名称。从本仓库使用它们时，按上面的源码步骤安装。上游的 Slack 和聊天自动化项目见 [pi-chat](https://github.com/earendil-works/pi-chat)。

## 使用与定制

- 在网页「设置 → 插件管理」或终端 `/settings` 中，按项目配置[本地浏览器和 PDF 阅读器](packages/coding-agent/docs/visual-preview.md)。两者默认按需加载，也可分别设为始终开启或关闭。浏览器可以填写表单、点击按钮、检查请求并执行断言。PDF 阅读器可以查询页数、尺寸和文字。支持图片输入的模型还可以截取网页、翻阅 PDF、查看多页缩略图和放大局部。
- 在[交互模式](packages/coding-agent/docs/usage.md)中直接处理项目。在脚本中，可用 [CLI](packages/coding-agent/docs/cli.md) 输出文本或 JSON，也可通过 [RPC](packages/coding-agent/docs/rpc.md) 控制会话。
- 用[扩展](packages/coding-agent/docs/extensions.md)添加工具和命令，用 [skill](packages/coding-agent/docs/skills.md) 和[提示词模板](packages/coding-agent/docs/prompt-templates.md)复用工作流程，用[主题](packages/coding-agent/docs/themes.md)调整终端配色。这些内容可以打成 [Pi 包](packages/coding-agent/docs/packages.md)分发。
- 开发自己的应用时，通过 [TypeScript SDK](packages/coding-agent/docs/sdk.md) 创建会话，将 `cwd` 设为用户要打开的项目目录。

## 权限与隔离

Pi 使用启动它的用户和进程权限，可以访问该进程能访问的文件、命令、网络和凭据。处理不受信任的项目或执行无人值守任务时，可用 Gondolin 扩展将工具放进本地 Linux 微型虚拟机，用 Docker 隔离整个进程，或用 OpenShell 配置沙箱策略。详见[容器与沙箱指南](packages/coding-agent/docs/containerization.md)。本项目的私密漏洞报告入口见[安全策略](SECURITY.md#reporting-a-vulnerability)。

## 开发与测试

从仓库根目录执行。开发规则见 [AGENTS.md](AGENTS.md)，提交 PR 的说明见 [CONTRIBUTING.md](CONTRIBUTING.md)。

```sh
npm install --ignore-scripts  # 安装本地开发依赖
npm run build                 # 刷新模型数据并构建各包
npm run build:offline         # 复用已有模型数据构建
npm run check                 # 格式、类型和依赖检查
./test.sh                     # 在隔离环境中运行仓库测试
```

<a id="local-packages"></a>

### 在其他项目使用本地包

运行以下命令，将同一份源码的公开工作区包打包到本地。模型数据已准备好时，可追加 `--offline-model-data`。

```sh
npm run pack:packages -- --out .artifacts/pi-packages
```

以下 PowerShell 示例把本地包接入相邻目录中的 npm 项目。可按需重复传入 `--package`。

```powershell
node scripts/use-local-packages.mjs --manifest .artifacts/pi-packages/manifest.json --consumer ../my-project --package @earendil-works/pi-durable --package @earendil-works/pi-agent-core
Set-Location ../my-project
npm install --ignore-scripts
```

pnpm 项目将 `--consumer` 指向工作区根目录，追加 `--package-manager pnpm`，随后在该目录运行 `pnpm install --ignore-scripts`。脚本将直接依赖指向本地打包文件，并在 npm 的 `package.json` 或 pnpm 的 `pnpm-workspace.yaml` 中固定传递依赖。使用期间请保留产物目录，源码更新后重新打包并更新引用。

### 从发布源码构建独立可执行文件

发布工作流生成带版本号的源码归档和 `SHA256SUMS`。归档包含模型数据和原生预构建文件。以 Linux x64 为例，把版本号替换成下载的版本，再运行构建脚本。

```bash
VERSION="<版本号>"
tar -xzf "pi-${VERSION}-source.tar.gz"
cd "pi-${VERSION}"
./scripts/build-binaries.sh --offline-model-data --platform linux-x64 --out "$PWD/out"
```

脚本会安装构建依赖并打包运行所需的资源。依赖已就绪时可追加 `--skip-install`。

<a id="supply-chain-hardening"></a>

## 依赖与供应链安全

- 从注册表安装的直接依赖固定到精确版本。`.npmrc` 配置了 `save-exact` 和 `min-release-age`，根目录的 `package-lock.json` 记录实际解析结果。
- CI 使用 `npm ci --ignore-scripts` 安装依赖，并定期运行 `npm audit --omit=dev` 和 `npm audit signatures --omit=dev`。
- `npm run check` 检查版本固定、TypeScript 导入兼容性以及 coding-agent 安装锁。安装锁生成脚本要求显式审核含生命周期脚本的依赖。提交钩子通过 `PI_ALLOW_LOCKFILE_CHANGE` 保护锁文件变更。

## 许可证

[MIT 许可证](LICENSE)，保留原项目的版权声明。
