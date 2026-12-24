const categories = {
	"会话与消息": ["steering-mode", "follow-up-mode", "double-escape-action", "tree-filter-mode", "share-destination"],
	"模型与连接": ["model-thinking", "autocompact", "cache-warming-mode", "transport", "http-idle-timeout"],
	"插件管理": ["plugin-browser", "plugin-pdf"],
	图片: ["show-images", "image-width-cells", "auto-resize-images", "block-images"],
	"外观与编辑": [
		"theme", "hide-thinking", "mermaid-rendering", "editor-padding", "output-padding", "autocomplete-max-visible",
	],
	"终端与全屏": [
		"tui-mode", "fullscreen-exit-output", "fullscreen-scrollbar", "fullscreen-copy-on-select",
		"fullscreen-wheel-scroll-lines", "show-hardware-cursor", "clear-on-shrink", "terminal-progress",
	],
	"项目与命令": ["default-project-trust", "skill-commands"],
	"启动与通知": ["quiet-startup", "collapse-changelog", "warnings", "notices"],
};

export function groupSettings(choices) {
	const remaining = new Map(choices.map((item) => [item.value, item]));
	const pages = [];
	for (const [title, ids] of Object.entries(categories)) {
		const items = [];
		for (const id of ids) {
			const item = remaining.get(id);
			if (item) {
				items.push(item);
				remaining.delete(id);
			}
		}
		if (items.length) pages.push({ title, items });
	}
	if (remaining.size) pages.push({ title: "其他设置", items: [...remaining.values()] });
	return pages;
}

// Keys are SettingsList choice IDs. Labels and current values come from the live session.
export const settingGuides = {
	"steering-mode": {
		detail: "引导消息用于调整正在执行的任务。队列里有多条引导时，逐条发送会让助手先处理一条，再接收下一条。全部发送会让助手在下一次接收输入时一起看到这些消息。",
		example: "助手正在改页面时，你依次补充「只改首页」和「保留现有配色」。选择「全部」，助手可以同时考虑这两个要求。",
	},
	"follow-up-mode": {
		detail: "后续消息会排在当前任务之后。逐条发送会等上一条得到回复后再送出下一条，全部发送会把等待中的消息一起交给助手。",
		example: "当前任务结束后，你想先让助手「运行测试」，再「解释测试结果」。选择「逐条发送」，第二条会等第一条处理完再送出。",
	},
	"tree-filter-mode": {
		detail: "这个选项决定打开 /tree 时先显示哪些会话节点。可以用提问或标签定位分支，完整记录仍保存在会话中。",
		example: "选择「仅用户消息」，再打开 /tree，就可以从自己提过的问题中找到要返回的位置。",
	},
	"double-escape-action": {
		detail: "终端输入框为空时，连续按两次 Esc 可以打开会话树或从一条历史消息创建分支。也可以关闭这个快捷操作。",
		example: "选「会话树」后，清空终端输入框并连按两次 Esc，就能浏览当前会话的其他分支。",
	},
	"share-destination": {
		detail: "运行 /share 时，StellarRealm 用这里选择的服务上传会话。自动模式优先使用已登录的 Radius，否则使用 GitHub Gist。",
		example: "如果希望用 GitHub 保存分享记录，可以选择 GitHub Gist，然后在要分享的会话里运行 /share。",
	},
	"model-thinking": {
		detail: "可以为每个模型单独保存默认推理强度。可选级别取决于模型，清除该模型的设置后会重新使用全局默认值。",
		example: "全局使用「中」时，可以只为一个支持「高」的模型选择「高」。下次使用这个模型时会采用它自己的默认值。",
	},
	autocompact: {
		detail: "长对话快占满模型的上下文时，StellarRealm 会把较早的对话整理成摘要，并保留最近的消息，让模型能继续处理当前任务。",
		example: "排查问题时已经读过许多日志。开启自动压缩后，助手可以参考早期排查摘要和最新日志继续分析。",
	},
	"cache-warming-mode": {
		detail: "对支持提示词缓存的模型，StellarRealm 会估算保持缓存的收益，并在合适时发送预热请求。可选择只在任务运行时预热，或在两次任务之间也预热。预热请求可能计费。",
		example: "你在长会话中经常停下来审阅改动。选择「空闲时」，审阅期间仍有机会保持缓存，继续提问时可复用之前的上下文。",
	},
	transport: {
		detail: "服务商可能支持用 HTTP 持续推送回复片段（SSE），也可能支持 WebSocket 连接。这里指定模型请求优先使用的传输方式。",
		example: "如果网络代理会断开 WebSocket，而服务商也支持 SSE，可以切到「服务器推送（SSE）」后重新提问。",
	},
	"http-idle-timeout": {
		detail: "发送请求后，等待响应头或下一段数据都有一个最长空闲时间。收到新数据后会重新计时，因此整次回复可以持续得更久。",
		example: "设为 5 分钟时，只要模型每分钟都有新数据，一次持续 10 分钟的回复也可以正常完成。",
	},
	"plugin-browser": {
		detail: "默认使用「自动」，需要验证本地网页时才加载浏览器工具，并在当前会话分支保留。「始终开启」从首轮就提供工具。「关闭」会移除工具和内置网页验证 skill。浏览器仅在受信任的项目中可用。",
		example: "自动模式下，可以直接让助手验证表单提交结果，也可以用 /skill:web-testing 指定要验证的操作。",
	},
	"plugin-pdf": {
		detail: "默认使用「自动」，需要提取文字或查看 PDF 页面时才加载阅读器，并在当前会话分支保留。「始终开启」从首轮就提供工具。「关闭」会移除工具和内置 PDF 审阅技能。阅读器仅在受信任的项目中可用。",
		example: "生成报告后，可以让助手检查第 3 页的表格是否超出页边距，也可以用 /skill:pdf-review 直接开始审阅。",
	},
	"show-images": {
		detail: "控制会话记录中是否展示图片。支持内嵌图片的终端也能直接显示工具返回的图像。发送给模型的图片由「屏蔽图片」单独控制。",
		example: "想让助手分析截图，同时让会话记录更紧凑，可以关闭「显示图片」并保持「屏蔽图片」关闭。",
	},
	"image-width-cells": {
		detail: "在支持图片的终端中，这个数值限制工具结果里图片预览的宽度。单位是终端字符格，一个半角字母通常占一格。终端可用空间较小时，预览会随之缩小。",
		example: "查看宽幅截图时，把宽度从 60 调到 80，预览最多可占 80 个字符格。发送给模型的图片分辨率由「自动缩放图片」控制。",
	},
	"auto-resize-images": {
		detail: "发送附件或用 read 读取图片时，会按原图比例把大图缩到宽、高各不超过 2000 像素。编码后仍然过大的图片可能继续缩小，磁盘上的原文件会保留原尺寸。",
		example: "读取一张 4000 × 2400 像素的截图时，会先缩到 2000 × 1200 像素，再将处理后的图片交给模型。",
	},
	"block-images": {
		detail: "开启后，发给模型的用户消息和工具结果会用文字占位提示替换图片内容。随图输入的文字仍会发送。",
		example: "发送截图并附上「错误码 E42」时，开启屏蔽后模型可以根据这段文字回答，图中其他内容对它不可见。",
	},
	"skill-commands": {
		detail: "skill 用 SKILL.md 保存一套可复用的工作说明。开启后，已加载的 skill 会以 /skill:名称 出现在终端的命令补全中。手动输入完整命令也能调用已加载的 skill。",
		example: "如果项目装有 pdf-tools，输入「/skill:pdf-tools 提取 report.pdf 的表格」，助手就会载入这个 skill 的说明来处理文件。",
	},
	"default-project-trust": {
		detail: "打开一个没有保存信任选择的项目时，这里决定默认是否询问。信任决定会影响项目里的扩展、skill 和其他本地资源能否加载。",
		example: "设为「询问」后，首次打开新下载的仓库时，可以先查看项目里的 .pi 目录，再决定是否信任。",
	},
	"hide-thinking": {
		detail: "隐藏模型返回的思考内容，让对话更便于阅读。模型使用的推理强度可在「各模型的默认推理强度」中调整。",
		example: "阅读较长的排查记录时，打开这个选项，会话里仍能看到助手给出的结论和操作结果。",
	},
	"mermaid-rendering": {
		detail: "在终端里，Mermaid 代码块可以绘制成字符图。可选择流式输出时就绘制，或等回复完成后再绘制完整图表。",
		example: "让助手用 Mermaid 画出登录流程。选择「仅完成后」，就会在回复结束时看到用字符连起来的流程节点。",
	},
	theme: {
		detail: "选择终端界面的配色。支持外观检测的终端还可以在自动模式下，分别指定浅色和深色主题。",
		example: "白天用浅色终端、晚上切到深色时，可以在自动模式里为两种外观各选一个主题。",
	},
	"editor-padding": {
		detail: "设置终端输入框两侧留出的字符格数，数值越大，每行能输入的可见字符就越少。",
		example: "设为 1，编辑多行提示词时，文字和输入框左右边缘之间就各留一个字符格。",
	},
	"output-padding": {
		detail: "设置终端的消息、工具结果和命令输出两侧的留白。可以和输入框的内边距分开调整。",
		example: "在较窄的终端里设为 0，长日志每行就能多显示一些字符。",
	},
	"autocomplete-max-visible": {
		detail: "限制终端补全菜单一次显示多少条候选。可以继续滚动或输入更多字符，从其余匹配项中选择。",
		example: "设为 5，输入文件名前缀时，菜单最多同时显示五条匹配结果。",
	},
	"tui-mode": {
		detail: "常规模式把输出写入终端自己的滚动记录。全屏模式由 StellarRealm 管理可见区域，可以使用全屏滚动条和选中复制等设置。",
		example: "如果习惯用终端自带的查找功能回看输出，可以选「常规」并在终端滚动记录中搜索。",
	},
	"fullscreen-exit-output": {
		detail: "终端退出全屏模式后，可以把会话记录打印到普通终端，或仅打印恢复该会话的提示。",
		example: "一次调试留下了很长的输出。选「恢复会话提示」，退出时终端只显示重新进入会话的方法。",
	},
	"fullscreen-wheel-scroll-lines": {
		detail: "决定在全屏终端里滚动一次鼠标滚轮时移动多少行。自动模式会在终端未自行加速时，根据滚动速度调整距离。",
		example: "逐行检查日志时，设为 1，每次滚动一格就能细看相邻行。",
	},
	"fullscreen-scrollbar": {
		detail: "设置全屏终端的滚动条何时显示。滚动条可以帮你判断目前看到的内容在整段记录中的位置。",
		example: "回看长日志时选择「始终显示」，翻页时就可以跟踪当前位置。",
	},
	"fullscreen-copy-on-select": {
		detail: "开启后，在全屏终端里用鼠标选好一段文字就会复制到剪贴板。关闭后，可以使用复制快捷键确认要复制的选区。",
		example: "经常把报错贴到编辑器时，开启此项，拖选报错文字后就可以直接粘贴。",
	},
	"show-hardware-cursor": {
		detail: "让终端自身的光标跟随输入位置，使用终端配置的光标外观。关闭时由 StellarRealm 绘制光标。",
		example: "如果终端配置了醒目的竖线光标，可以开启此项，在编辑提示词时沿用这个外观。",
	},
	"clear-on-shrink": {
		detail: "终端里的内容变短时，清除之前占用的多余行。频繁清屏可能让部分终端出现闪烁。",
		example: "收起一段很长的工具输出后，如果下方还留有旧文字，可以开启此项再试一次。",
	},
	"terminal-progress": {
		detail: "向支持 OSC 9;4 的终端发送进度指示，让终端可以在标签栏等位置显示任务正在运行。",
		example: "在支持此功能的终端里启动任务，切到另一个标签页后，也能从原标签上的指示看到任务状态。",
	},
	"quiet-startup": {
		detail: "控制启动时终端里显示多少信息。可以保留完整启动信息，也可以只保留页首，或省略这些启动输出。",
		example: "如果只想确认当前运行的是 StellarRealm，可以选「仅页首」，让终端腾出更多空间给对话。",
	},
	"collapse-changelog": {
		detail: "在已启用启动更新通知时，把更新日志折叠为精简提示。需要阅读完整内容时可以运行 /changelog。",
		example: "更新后先开始工作，看到一行版本提示即可。想了解改了什么时再输入 /changelog。",
	},
	warnings: {
		detail: "打开后可以分别控制特定情况的警告，例如使用 Anthropic 订阅登录时可能产生的额外用量。",
		example: "希望知道一次请求是否可能使用付费额度时，可以在这里开启「Anthropic 额外用量」。",
	},
	notices: {
		detail: "选择启动时或会话记录中显示哪些通知，包括更新、缓存和上下文压缩费用。各类通知可以单独开关。",
		example: "如果只关心压缩的开销，可以开启「压缩费用」，同时关闭「缓存未命中」通知。",
	},
	cacheMisses: {
		detail: "当服务商对先前缓存过的大段提示重新计费时显示提示，便于判断一次请求为何比之前更贵。",
		example: "一段长会话闲置后再继续，如果服务商的缓存已过期，可以从这条提示了解重新计费的原因。",
	},
	cacheWarming: {
		detail: "在会话记录里显示预热请求的费用。要调整何时发出预热请求，请打开「模型与连接」里的「缓存预热」。",
		example: "开启这条通知后，长会话触发预热时，可以直接在记录里看到这次预热的开销。",
	},
	compactionCosts: {
		detail: "压缩上下文或生成分支摘要会调用模型。开启这条通知后，会话记录里会显示这类调用的费用。",
		example: "长会话自动生成摘要后，可以从紧随其后的通知查看这次压缩的费用。",
	},
	reasoningDrops: {
		detail: "某些服务商在恢复请求等情况下会移除先前的推理内容。开启后，会话记录里会提示何时发生了这种情况。",
		example: "一次请求中断并重试后，如果服务商舍弃了先前的推理内容，你会在记录里看到提示。",
	},
};
