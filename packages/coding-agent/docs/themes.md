# sr 终端主题

sr 自带两套主题。默认的 `system` 跟随终端配色，`inkstone`（墨砚）为深色终端提供固定的纸墨配色。主题也用于导出会话 HTML。

<a id="selecting-a-theme"></a>
<a id="choose-a-theme"></a>

## 预览与保存

输入 `/settings`，打开 **Theme**，用方向键移到 `inkstone` 即可预览。按 **Enter** 保存，按 **Esc** 恢复进入菜单时的配色。确认后，sr 会将 `"theme": "inkstone"` 写入用户设置，下次启动继续使用。项目单独配置了 `theme` 时，以项目设置为准。参见[设置说明](settings.md#terminal-and-display)。

要随终端明暗切换，选 **automatic**，分别设置 **Light theme** 和 **Dark theme**，最后选 **Apply**。例如，以下设置会在浅色终端跟随系统，在深色终端使用墨砚。

```json
{
  "theme": "system/inkstone"
}
```

sr 优先根据终端报告的背景和前景判断明暗。终端没有报告背景时，依次采用明暗通知、`COLORFGBG` 环境变量和深色回退。自动模式在终端报告外观变化时切换。

旧配置中的 `dark` 对应 `inkstone`，`light` 对应 `system`。自动组合的两端分别处理。如果用户或扩展包提供了同名主题，仍会使用该主题。只想试用一次时，可以运行 `sr --use-theme inkstone` 或 `sr --use-theme system/inkstone`。参见[命令行选项](cli.md#resources)。

<a id="inkstone"></a>

## 墨砚的配色

墨砚借鉴了 Flexoki 用暖纸色和墨色平衡长段文字的做法。sr 的终端画布沿用终端自身的背景，设计时使用的底色是 `#171b1c`，也用于 HTML 导出的页面背景。用户消息铺一层青灰，工具结果铺一层很淡的绿或红，让面板内的代码仍然清晰。[Flexoki 作者的配色说明](https://stephango.com/flexoki)

语法高亮借鉴了 Alabaster 作者对阅读代码的观察。变量、关键字、运算符都用暖白，让函数、字符串和数字便于查找。注释使用比正文稍暗的灰色，保留阅读所需的明度。[Alabaster 作者谈语法高亮](https://tonsky.me/blog/syntax-highlighting/)

| 色板变量 | 颜色 | 在 sr 中的用途 |
| --- | --- | --- |
| `paper` | `#e6dfcf` 暖白 | 正文、变量、工具标题 |
| `ash` | `#a0aaa8` 砚灰 | 注释、次要提示 |
| `teal` | `#84cec5` 青瓷 | 当前选项、链接、函数和类型 |
| `jade` | `#a5c58b` 玉绿 | 字符串、成功状态、差异中的新增行 |
| `amber` | `#e5bc7c` 琥珀 | 数字、Markdown 标题、警告 |
| `coral` | `#ec998b` 珊瑚 | 错误、差异中的删除行 |

<a id="create-a-custom-theme"></a>

## 如何调色

1. 把仓库里的 [inkstone.json](../src/modes/interactive/theme/inkstone.json) 复制到 `~/.pi/agent/themes/my-ink.json`。使用独立可执行文件时，原件在可执行文件旁的 `theme/inkstone.json`，npm 包中的原件在 `dist/modes/interactive/theme/inkstone.json`。如果通过 `--agent-dir` 指定了配置目录，请使用该目录下的 `themes/`。
2. 把副本的 `name` 改成 `my-ink`。在 `vars` 中改共享色可以一起调整多个位置。例如，把 `teal` 从 `#84cec5` 改为 `#91bdd3`，光标、链接和函数名就会一起变为灰蓝。只想改变函数名时，把 `colors.syntaxFunction` 的值改成 `"#91bdd3"` 即可。
3. 微调明暗时，先在实际终端背景上看 `text`、`muted` 和 `syntaxComment`，再在 `toolSuccessBg`、`toolErrorBg` 上看差异文字。搜索命中要一起检查 `searchMatchText` 和 `searchMatchBg`。普通字号文字可用 **4.5∶1** 作为前景和背景对比度的下限。[W3C 文字对比度说明](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)
4. 在 `/settings → Theme` 选择 `my-ink`。文件名与主题名相同时，编辑并保存这个正在使用的用户主题就能看到效果。项目或扩展包里的主题改好后，用 `/reload` 重新加载。无效文件会在启动或重新加载时给出诊断。

<a id="understand-the-theme-file"></a>
<a id="find-the-color-to-change"></a>

## 主题文件与颜色字段

`name` 和 `colors` 是必填字段。主题名应唯一，`system` 是保留名，`/` 用于组合浅色和深色主题。`appearance` 可以声明为 `"dark"` 或 `"light"`，省略时由颜色推断。`vars` 用来命名和复用色值，`colors` 将它们分配给界面元素，`export` 可以单独设置 HTML 背景。可选的 `$schema` 提供编辑器补全与校验。自定义变量放在 `vars` 中，顶层、`colors` 和 `export` 只接受已定义的字段。完整字段见[主题 JSON Schema](https://pi.dev/schemas/theme.schema.json)。

| 想调整的部分 | 对应字段 |
| --- | --- |
| 焦点、边框、文字和状态 | `accent`、`border*`、`text`、`muted`、`dim`、`success`、`error`、`warning` |
| 选中行、搜索、滚动条 | `selectedBg`、`searchMatch*`、`scrollbar*` |
| 用户消息、自定义消息、思考文字 | `userMessage*`、`customMessage*`、`thinkingText` |
| 工具面板、标题和输出 | `toolPendingBg`、`toolSuccessBg`、`toolErrorBg`、`toolTitle`、`toolOutput` |
| Markdown、代码、差异 | `md*`、`syntax*`、`toolDiff*` |
| 思考等级与 shell 模式的边框 | `thinkingOff` 至 `thinkingMax`、`bashMode` |
| HTML 页面、卡片与信息面板 | `export.pageBg`、`export.cardBg`、`export.infoBg` |

颜色接受十六进制 RGB（`"#0af"`、`"#00aaff"`）、OKLCH（`"oklch(62% 0.1 200)"`）、OKHSL（`"okhsl(250 60% 55%)"`）、ANSI 256 色索引（整数 `0` 至 `255`）、变量名或空字符串。OKLCH 的三个量依次为感知明度、色度和色相，OKHSL 依次为色相、饱和度和明度。变量可引用其他变量，循环引用或缺失引用会使主题失效。

空字符串使用终端的默认前景或背景。HTML 导出等需要具体色值的场景使用终端报告的值，若缺失则按主题明暗估算。sr 在真彩色终端使用 RGB，在 256 色终端取近似色。OKLCH 会映射到 sRGB 色域，HTML 导出的 OKHSL 会转成十六进制。详见[终端颜色能力](terminal-setup.md#override-detected-capabilities)。

部分颜色可以省略。`scrollbarTrack`、`scrollbarThumb` 分别跟随 `muted`、`text`，`searchMatchBg`、`searchMatchText` 分别跟随 `selectedBg`、`text`，`thinkingMax` 跟随 `thinkingXhigh`。省略 `export` 配色时，HTML 背景从 `userMessageBg` 推导。

<a id="use-your-terminals-colors"></a>

## 默认主题如何跟随终端

`system` 会查询终端的默认前景、背景和 16 个 ANSI 色，从中选取状态和链接的色相，再调整明度。终端报告了背景时，正文在背景和各面板上至少有 4.5∶1 的对比度。如果终端只报告背景，sr 使用自己的色相。终端完全没有响应时，sr 交给终端渲染默认色和 ANSI 索引色，次要文字使用淡化样式，面板背景透明。

启动时最多等待颜色响应 100 毫秒再显示页首。较慢的 SSH 连接仍可在稍后返回颜色。终端报告明暗切换时会重新查询并生成主题。

<a id="load-a-theme-from-a-project-or-package"></a>

## 从项目或扩展包加载

项目主题放在 `.pi/themes/` 中，授予项目信任后生效。也可以通过 `themes` 设置添加文件或目录，或将主题随 Pi 包分发。加载的资源有重名时会给出冲突提示。详见[项目信任](security.md#understand-project-trust)、[资源设置](settings.md#resources)和[扩展包](packages.md)。
