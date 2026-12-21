# 网页与 PDF 视觉检查

在受信任的本地项目中，`sr` 可以调用 `screenshot_web` 查看已运行的开发网页，或用 `preview_pdf` 查看 PDF 的指定页。例如，可以让它“检查仪表盘标题是否遮挡按钮”或“看一下报告第 2 页的表格有没有被截断”。需要选择支持图片输入的模型并启用图片输入。工具在运行 `sr` 的机器上执行，渲染过程不会打开桌面窗口。

## 准备渲染工具

从源码使用 `sr` 时，在 StellarRealm 仓库根目录安装锁定的依赖，再用 Playwright 安装完整的 Chromium 和默认截图所用的 Headless Shell。

```sh
npm ci --ignore-scripts
npx playwright-core install chromium
```

已有可用的 Chromium 时，可以把 `STELLAR_CHROMIUM_PATH` 设为其可执行文件的绝对路径。网页工具会在新的浏览器会话中加载本机地址，默认视口为 1280 × 800。希望检查登录页、展开的菜单等特定状态时，可以准备一条直接展示该状态的本地测试路由。

使用独立可执行版时，Playwright 驱动安装到 Agent 配置目录下的 `tools/visual-preview`。下例使用 Windows PowerShell 和默认配置目录；设置过 `--agent-dir` 时，请替换为对应目录。

```powershell
$previewDir = Join-Path $HOME ".pi/agent/tools/visual-preview"
npm install --prefix $previewDir --ignore-scripts --save-exact playwright-core@1.62.1
node "$previewDir/node_modules/playwright-core/cli.js" install chromium
```

PDF 预览只需要 Poppler。Windows 可执行 `winget install --exact --id oschwartz10612.Poppler`，macOS 可执行 `brew install poppler`，Debian 或 Ubuntu 可安装 `poppler-utils`。安装后在新终端执行 `pdftoppm -v` 检查命令是否可用。

## 让改动自动触发检查

在**实际工作项目**的 `.pi/visual-preview.json` 中列出要检查的目标。下面的配置关联仪表盘的两个源码文件，并单独检查生成后报告的第 2 页。把示例里的路径、端口和选择器换成项目实际使用的值。

```json
{
  "targets": [
    {
      "watch": ["src/Dashboard.tsx", "src/dashboard.css"],
      "url": "http://127.0.0.1:5173/dashboard",
      "ready": "[data-testid='dashboard-ready']"
    },
    { "path": "out/report.pdf", "page": 2 }
  ]
}
```

网页需要已有可访问的本地开发服务。`watch` 使用具体文件路径；`ready` 是可选的 CSS 选择器。对异步页面，请选一个内容加载后才可见的元素。PDF 直接跟踪输出文件，即使用脚本重新生成，也能检测到变更。页码从 1 开始。

扩展在任务开始时记录文件状态，改动后把预览图交给下一次模型请求。若渲染失败，或截图期间文件又有改动，扩展会在任务收尾时重试。每批改动最多触发两次收尾预览，已送达的网页还可额外核对一次。若文件持续变化或渲染仍然失败，模型会收到原因，可以主动复查。工具调用被拒绝时，该目标在本次任务中停止自动检查。

网页首次送达后，扩展会在收尾时重新打开一次页面。即使源码没有再改，开发服务也可能刚刚完成编译。如果画面有变化，模型会收到更新后的截图。画面相同则跳过重复图片。若开发服务在编译期间持续提供旧页面，建议将实际构建产物加入 `watch`，或让 `ready` 只在当前构建就绪后出现。PDF 直接从文件渲染，一次成功预览即可。没有配置文件时，模型仍可主动调用预览工具。

已经安装过同名预览扩展的用户，可以在 `sr config` 中停用旧扩展、启用内置的 `visual-preview`，然后重新载入会话。旧配置文件可继续使用。
