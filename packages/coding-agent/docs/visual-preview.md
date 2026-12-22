# 本地浏览器测试与 PDF 预览

在受信任的本地项目里，直接告诉 `sr` 要验证的页面和行为，例如“打开 http://127.0.0.1:5173 ，添加一条待办，确认列表多了一条，再看看按钮有没有被遮住”。请先确保开发服务已经运行。模型可以通过 `browser` 连续操作同一页面。只有网页截图和 `preview_pdf` 需要支持并启用图片输入。

内置的 [web-testing](skills/web-testing/SKILL.md) 和 [pdf-review](skills/pdf-review/SKILL.md) 提供验证步骤。模型可按任务读取，也可以用 `/skill:web-testing` 或 `/skill:pdf-review` 加上任务说明显式调用。使用 `--no-skills` 可以关闭自动发现，预览工具仍可直接使用。

## 测试本地网页

每个 `sr` 会话使用独立的无头 Chromium，桌面视口为 1280 × 800。浏览器只允许主页面访问本机 HTTP 或 HTTPS 地址（`localhost`、`127.0.0.1`、`[::1]`）。网页仍可加载外部资源和调用接口。点击和提交表单会实际执行，请使用测试数据。工具参数、页面内容、日志和截图可能进入模型上下文，请避免使用真实凭据。

以下是一次测试中模型依次提交给 `browser` 的参数。导航会返回页面地址、标题和带元素引用的可访问性快照。示例中 `e3` 对应“添加”按钮，实际引用以当前快照为准。

```jsonl
{"action":"open","url":"http://127.0.0.1:5173","ready":"#new-task"}
{"action":"checkpoint"}
{"action":"fill","selector":"#new-task","value":"整理报告"}
{"action":"click","ref":"e3"}
{"action":"assert","selector":".task","check":"count","expected":1}
{"action":"assert","check":"noConsoleErrors","scope":"checkpoint"}
{"action":"screenshot","selector":".task"}
{"action":"close"}
```

| 操作 | 行为 |
| --- | --- |
| `open`、`goto` | `open` 从全新会话打开 `url`，`goto` 在当前页导航并保留浏览器状态。可用 `ready` 指定等待可见的 CSS 选择器。 |
| `back`、`forward`、`reload` | 后退、前进、刷新，均支持 `ready`。 |
| `snapshot`、`inspect` | 获取整页或局部结构，或检查指定元素的尺寸、滚动范围和计算样式。页面更新后重新获取快照。 |
| `click`、`hover`、`fill`、`select` | 使用 `ref` 或 CSS `selector` 定位单个元素。填写或选择时用 `value` 传入文本或选项值。 |
| `press`、`scroll` | `key` 表示按键或组合键。滚动可指定 `deltaX`、`deltaY`，只指定元素则将它滚动到可见区域。 |
| `wait`、`assert` | 等待指定元素可见，或验证 `check`。默认等待 5 秒，`timeoutMs` 最多 20000。 |
| `console`、`network` | 各保留最近 32 条控制台消息及异常、网络响应及失败记录。网络摘要省略查询参数、请求头和正文。 |
| `checkpoint`、`clear` | 标记检查起点。`clear` 还会清空最近的日志和请求记录，保留会话累计错误数。 |
| `screenshot` | 默认截取当前视口。可指定单个元素或 `clip` 区域（`x`、`y`、`width`、`height`）。传入 `url` 时在隔离页面截图，不改变交互页面。支持 `ready`。 |
| `close` | 释放当前浏览器。空闲 5 分钟、会话退出或扩展重载时也会释放。 |

`assert` 的 `check` 可检查元素的 `visible`、`hidden`、`enabled`、`checked`（默认期望为真）、`text`、`value`（期望字符串）和 `count`（期望非负整数）。页面级检查包括 `url`、`title`（完整字符串）和 `noConsoleErrors`。断言不符时返回失败状态、期望值和最后读到的实际值。在 `codemode` 中按顺序 `await tools.browser(...)`，断言失败会抛出带 JSON 结果的错误，未捕获时脚本停止。

`console`、`network` 和 `noConsoleErrors` 共用 `scope`。默认 `session` 从 `open` 开始累计，`navigation` 只看最近一次主页面导航以来的记录，`checkpoint` 只看检查点之后的记录。`noConsoleErrors` 立即检查已有错误。异步操作后先等待结果出现再检查。复测时可以在操作前设置检查点，避免修复前的错误干扰本次判断。

## 查看 PDF

`preview_pdf` 将当前项目中的 PDF 指定页渲染为图片。页码从 1 开始，默认为第 1 页。例如，可以让 `sr` 检查报告第二页的表格。

```json
{"path":"out/report.pdf","page":2}
```

## 迁移旧配置

`screenshot_web` 已合并至 `browser`。以前的 `url`、`ready` 参数可直接加上 `"action":"screenshot"`。请在工具允许列表、扩展和脚本中显式改用 `browser`。旧的 `--exclude-tools screenshot_web` 仍会禁用内置浏览器。希望继续禁用时可改为 `--exclude-tools browser`。

`sr` 不再读取 `.pi/visual-preview.json`。文件修改和任务收尾不会自动截图或渲染 PDF。旧文件可自行移除。需要复查时，请在任务或项目指导文件中说明要检查的页面、操作和预期结果。

## 准备渲染工具

从源码使用 `sr` 时，在 StellarRealm 仓库根目录安装锁定的依赖，再用 Playwright 安装完整的 Chromium 和默认截图所用的 Headless Shell。

```sh
npm ci --ignore-scripts
npx playwright-core install chromium
```

已有可用的 Chromium 时，可以把 `STELLAR_CHROMIUM_PATH` 设为其可执行文件的绝对路径。

使用独立可执行版时，Playwright 驱动安装到 Agent 配置目录下的 `tools/visual-preview`。下例使用 Windows PowerShell 和默认配置目录；设置过 `--agent-dir` 时，请替换为对应目录。

```powershell
$previewDir = Join-Path $HOME ".pi/agent/tools/visual-preview"
npm install --prefix $previewDir --ignore-scripts --save-exact playwright-core@1.62.1
node "$previewDir/node_modules/playwright-core/cli.js" install chromium
```

PDF 预览只需要 Poppler。Windows 可执行 `winget install --exact --id oschwartz10612.Poppler`，macOS 可执行 `brew install poppler`，Debian 或 Ubuntu 可安装 `poppler-utils`。安装后在新终端执行 `pdftoppm -v` 检查命令是否可用。
