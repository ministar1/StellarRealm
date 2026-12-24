# 本地浏览器测试与 PDF 预览

在网页「设置 → 插件管理」或终端 `/settings` 中，可以为当前项目分别配置本地浏览器（`browser`）和 PDF 阅读器（`pdf`）。两者仅在受信任的本地项目中可用。

| 模式 | 配置值 | 模型什么时候能看到工具 |
| --- | --- | --- |
| 自动（默认） | `"auto"` | 两个插件共用 `tool_search`，各自提供一条简短提示。搜索后，下一次请求带上对应工具的完整声明、使用规则和内置技能索引。当前会话分支会保留已加载的工具。 |
| 始终开启 | `true` | 从第一次请求起就提供该工具。 |
| 关闭 | `false` | 移除该工具及其搜索和 `codemode` 调用入口。 |

例如，审阅报告时，模型调用 `tool_search` 并传入 `{"query":"pdf","limit":1}`，只加载 PDF 阅读器。测试网页时可用 `{"query":"browser","limit":1}` 单独加载浏览器。

已有的布尔配置继续生效。自动模式下，用 `--tools` 或 `defaultTools` 显式选择某个工具时会直接加载它。若排除了 `tool_search`，或 SDK 没有注册搜索扩展，自动模式的工具会直接加载。关闭插件或明确排除对应工具始终优先。

`sr` 按工作目录的完整路径识别项目。开关保存在个人配置目录的 `settings.json` 的 `projectPlugins` 中，目标仓库不会新增文件。同一个 `sr` 进程里，该项目的所有会话从下一次请求起使用新设置。关闭后，模型上下文会移除对应的工具声明、使用规则、内置 skill 和 `codemode` 调用入口。已有对话和工具调用记录会保留。

在受信任的本地项目里，直接告诉 `sr` 要验证的页面和行为，例如“打开 http://127.0.0.1:5173 ，添加一条待办，确认列表多了一条，再看看按钮有没有被遮住”。请先确保开发服务已经运行。模型可以通过 `browser` 连续操作同一页面。只有网页截图和 PDF 图像需要支持并启用图片输入。纯文本模型也可以查询 PDF 页数、尺寸和提取文字。

内置的 [web-testing](skills/web-testing/SKILL.md) 和 [pdf-review](skills/pdf-review/SKILL.md) 提供验证步骤。模型可按任务读取。自动模式下，命令补全保留 `/skill:web-testing` 和 `/skill:pdf-review`，显式调用内置技能会直接加载对应工具，省去一次搜索。关闭插件后，对应的内置技能从命令补全中移除，无需 `/reload`。用户或项目提供的同名技能不受影响。使用 `--no-skills` 可以关闭技能发现，预览工具仍可使用。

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

单元素断言遇到多个匹配项时，会等待页面过渡结束后再检查。若超时仍匹配多个元素，结果包含定位参数、匹配数量 `count` 和 `actual: null`。要检查一组元素的数量，请使用 `check: "count"`。点击、填写等操作仍要求目标唯一。

`console`、`network` 和 `noConsoleErrors` 共用 `scope`。默认 `session` 从 `open` 开始累计，`navigation` 只看最近一次主页面导航以来的记录，`checkpoint` 只看检查点之后的记录。`noConsoleErrors` 立即检查已有错误。异步操作后先等待结果出现再检查。复测时可以在操作前设置检查点，避免修复前的错误干扰本次判断。

## 查看 PDF

`pdf` 只读取当前项目内的文件。与 `browser` 一样，每次调用都需要指定 `action`。只看一页时可以直接调用 `pdf` 并传入 `{"action":"render","path":"out/report.pdf","page":2}`。页码按文件中的实际顺序从 1 计数。

例如，先查看报告的缩略图，再放大第 2 页的表格，核对跨页内容。每行是一次工具调用。

```jsonl
{"action":"open","path":"out/report.pdf"}
{"action":"overview","count":6}
{"action":"goto","page":2}
{"action":"crop","clip":{"x":120,"y":320,"width":700,"height":400},"scale":2}
{"action":"zoom","scale":3}
{"action":"next","scale":1}
{"action":"text"}
{"action":"close"}
```

| 操作 | 行为 |
| --- | --- |
| `open`、`info` | `open` 需要 `path`，从指定页或第 1 页开始，恢复 1× 整页视图。`info` 可查询当前视图。两者都返回页码、总页数、旋转角度、可见页面宽高（点）、1× 像素尺寸、倍率和选区。 |
| `render`、`goto` | 渲染整页并清除选区。`render` 可省略 `page`，`goto` 必须指定 `page`。 |
| `next`、`previous` | 在同一文档内前进或后退一页，沿用当前倍率或指定新 `scale`，返回整页图片。越界会提示错误并保留原位置。 |
| `zoom` | 使用 `scale` 重新渲染当前选区或整页，范围为 0.25–4。1× 时长边为 1600 像素。 |
| `crop` | 从 PDF 原文档高分辨率渲染 `clip` 指定的区域，默认 2×。以旋转后可见页面的左上角为原点，`x`、`y`、`width`、`height` 均使用 1× 像素。 |
| `overview` | 从指定页开始，按行生成带页码的缩略图总览。`count` 为 1–12，默认 9，遇到末页提前结束。当前位置为总览首张。 |
| `text` | 提取单页文字层，尽量保留布局。长页可按提示将 `nextOffset` 作为下一次的 `offset` 续读。扫描件和空白页可能无文字，不执行 OCR。 |
| `close` | 清除文档、阅读位置、倍率、选区和缓存。退出会话、重新加载扩展也会清除这些状态。 |

同一会话内，省略 `path` 可复用上次成功查看的文档。重复传入相同文件也会沿用页码和倍率。切换文件或调用 `open` 可以重新开始。翻页或查看总览会清除选区，在同页查询 `info` 或提取 `text` 会保留选区。要回到 1× 整页视图，使用 `{"action":"render","scale":1}`。

在 `codemode` 中，除 `close` 外的成功调用都返回 `page`、`pageCount`、`scale`、`clip` 和页面尺寸。没有选区时 `clip` 为 `null`。`overview` 还返回实际生成的缩略图数量 `count`。

工具在读取前后核对项目路径和文件版本，只缓存当前文档最多 32 页的元数据。如果后台编译在读取途中更新了文件，工具会丢弃本次结果并完整重试一次。重试期间文件再次变化时，工具会报错并保留上次成功的阅读位置。

文件重新生成后，工具会重新查询页面信息并清除旧选区。如果原位置超过新页数，省略 `page` 时会将位置调至新的末页。显式指定越界页码仍会报错。

整页图受模型图片尺寸限制，检查小字时优先用 `crop`。先用 `info` 获取 `baseWidth` 和 `baseHeight`，按此尺寸选取区域。单次渲染区域最多 16,777,216 像素，若局部放大后要翻页，可同时传入较小的 `scale`。

## 迁移旧配置

内置 PDF 工具已从 `preview_pdf` 更名为 `pdf`。请在脚本、扩展和提示词中使用新名称，并给原来只传 `path` 和 `page` 的调用加上 `"action":"render"`。旧会话的启用和禁用选择、`--tools` 和 `--exclude-tools` 中的旧名称仍会生效。更新配置时建议统一写成 `pdf`。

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

PDF 阅读使用 Poppler。Windows 可执行 `winget install --exact --id oschwartz10612.Poppler`，macOS 可执行 `brew install poppler`，Debian 或 Ubuntu 可安装 `poppler-utils`。安装后在新终端分别执行 `pdfinfo -v`、`pdftoppm -v` 和 `pdftotext -v`，检查元数据、图像渲染和文字提取工具是否可用。
