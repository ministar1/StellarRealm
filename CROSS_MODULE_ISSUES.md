# 跨模块问题记录

## Windows 下安装插件和预览发布包时 tar 报错

从 Git Bash 运行 Chord 和发布预览测试时，GNU tar 把归档路径 `C:\…` 的盘符当成远程主机名。现在两处都从归档所在目录调用 tar，传入相对文件名。验证时，在 Git Bash 中确认 `tar --version` 显示 GNU tar，再运行 `npm run test:scripts` 和 `./test.sh --workspace packages/chord`。

## 网页与终端的模型列表和对话上下文不一致

旧 p2 单独读取凭证并通过 Durable 组装请求。现在 p2 页面从当前 sr 会话读取消息、设置和状态，浏览器操作交给同一套交互命令。验证时，在一端通过 `/model` 或 `/resume` 切换模型或会话，另一端应同步显示，下一条输入应写入同一份 sr 历史。

网页更新时曾跳过 `openai` 的 ChatGPT 订阅登录，把公共目录刷新成功显示成「未发现新模型」。同一 `/v1/models` 在 API 密钥下返回 `data[].id`，在订阅登录下返回 `models[].slug`。现在 `model-sync` 也用订阅凭证查询，`direct-models` 读取可展示的模型，网页分别报告各家的结果。验证时，用订阅登录点击「更新模型列表」，对照接口中 `visibility` 为 `list` 的新模型和网页选择器，再用 `sr --list-models` 确认缓存生效。

粘贴图片时，旧网页会把上传副本的路径写进草稿，模型收到的也是这段文字。网页现在暂存附件，发送时通过同一会话的 `prompt` 传入图片内容。验证这条链路时，只粘贴一张图片并发送，同时检查输入框缩略图、模型请求的图片块和重新打开后的会话历史。

## 网页版 codemode 在执行脚本前找不到 src/source.ts

p2 原来用 `--import ./src/source.ts` 预加载源码解析器。启动器切换到项目目录后，Node.js 创建的 Worker 会继承这个参数，转而从项目目录加载同名文件。文件不存在时，连 `return 1 + 1` 都会报 `Script sandbox failed`。现在启动脚本按自身位置导入解析器，遇到旧快捷方式时会去掉这个预加载参数再启动。验证时，分别用 `npm --prefix apps/p2 start -- --project <目录>` 和旧快捷方式打开网页，在没有 `src/source.ts` 的项目里运行上述脚本，再用 `tools.read` 读取项目文件。

## 网页项目列表出现运行时测试目录

单独运行 `agent-session-runtime.test.ts` 时，测试虽然给运行时传了临时 `agentDir`，但预先创建的 `SessionManager.create(cwd)` 仍将会话写入用户配置目录。测试现在为每个用例单独设置 `PI_CODING_AGENT_DIR`，结束时清理会话和工作目录。网页选择器会跳过失效目录和旧测试生成的临时路径。验证时，单独运行该测试文件，检查外层配置目录没有新增会话，再从网页左栏「添加项目」里的「已有会话的项目」恢复一个正常项目的会话。

## 网页切换会话时中止正在执行的任务

原先侧栏使用 `AgentSessionRuntime.switchSession` 替换整个运行时，会先等待当前任务中止。网页现为打开的会话保留独立的运行时和交互状态，切换时只移交前台终端。侧栏从每个运行时的 `ProgramStatusReporter` 获取状态。验证时，在同一项目启动两个任务，再切换到另一个项目启动第三个。让其中一个后台任务请求确认，检查能否从侧栏返回并回答，同时核对三个任务的结果分别写入各自的历史。

## Windows 上缺失的 MCP 命令只显示连接已关闭

Windows 的 `cross-spawn` 可以先启动命令解释器，然后才报告目标命令的 `ENOENT`。stdio 传输层现在将进程错误随关闭事件传给客户端，使等待初始化的请求收到原始错误。在 Windows 上运行 `packages/coding-agent/test/mcp-command.test.ts` 可验证服务器列表中的错误原因。

## 状态框滚动到底时带动聊天记录

`coding-agent` 的全屏状态框与聊天记录各用一个 `ScrollView`。原先 `tui` 在遇到 `overscroll: "contain"` 时退出滚动链，随后仍把剩余滚动量交给主视图。现在状态框会消耗剩余滚动量。验证时，在窄窗口中将聊天记录停在中间，把指针放在状态框内持续向下滚动，聊天首行应保持原位。

## 主 CI 因实时模型目录变化而失败

一次纯文档提交触发构建时，测试和 SDK 示例引用的 4 个模型 ID 已从实时目录移除，导致类型检查和会话测试失败。

主 CI 用 `npm run build:ci` 下载指定快照，校验 SHA-256 后再离线构建。快照版本记录在根目录的 `package.json` 中，独立的 `Check Model Catalog` 工作流继续检查实时目录。更新 CI 快照时，先运行 `npm run build:ci`、`npm run check` 和受影响的 AI 与会话测试。

## 旧 p2 的 WebSocket 客户端收到异常关闭码 1006

客户端发送超过 1 MiB 的帧时，`ws` 会先发起关闭握手，再触发 `error`。旧 p2 在回调里立即调用 `terminate()`，可能丢弃携带 1009 的关闭帧，在 Windows 上复现了这个时序。修复沿用了 Chord 的处理方式，让处于 `CLOSING` 状态的连接完成握手。提交 `055355fc7` 中的 `apps/p2/test/p2/socket-limits.test.ts` 记录了旧 p2 的回归用例。Chord 的对应测试在 `packages/chord/test/node/http/upgrades.test.ts`。
