import { groupSettings, settingGuides } from "./web-settings.js";

const byId = (id) => document.getElementById(id);
const app = byId("app");
const editor = byId("draft");
const sheet = byId("sheet");
const sheetBody = byId("sheet-body");
const settingGuide = byId("setting-guide");
const scroller = byId("scroller");
const tokenKey = "sr-web-token";
let token = location.hash.slice(1) || localStorage.getItem(tokenKey);
history.replaceState(null, "", location.pathname);
let state;
let version;
let historyKey;
let messages = [];
let sheetMode = "";
let dialogId;
let lastNotice;
let noticeTimer;
let localEdits = 0;
let editQueue = Promise.resolve();
let draftTimer;
let draftTask;
let acknowledged = -1;
let uploadQueue = Promise.resolve();
let sending = false;

function el(tag, className, text) {
	const node = document.createElement(tag);
	if (className) node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}
function button(label, fn, css = "row-button") {
	const node = el("button", css, label);
	node.type = "button";
	node.addEventListener("click", () => run(fn));
	return node;
}
function run(fn) {
	Promise.resolve()
		.then(fn)
		.catch((error) => notify(error.message));
}
function notify(text) {
	if (!text) return;
	const toast = byId("toast");
	toast.textContent = text;
	toast.hidden = false;
	clearTimeout(noticeTimer);
	noticeTimer = setTimeout(
		() => {
			toast.hidden = true;
		},
		text.length > 240 ? 30000 : 6500,
	);
}
byId("toast").onclick = () => {
	byId("toast").hidden = true;
};

const glyphs = {
	refresh: "M20 7v5h-5M4 17v-5h5M6 8a7 7 0 0 1 12-1l2 4M4 13l2 4a7 7 0 0 0 12-1",
	plus: "M12 5v14M5 12h14",
	close: "M6 6l12 12M18 6 6 18",
	send: "M12 19V5M5 12l7-7 7 7",
	sidebar: "M3 5h18v14H3zM9 5v14",
	stop: "M6 6h12v12H6z",
	folder: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
	list: "M4 6h2m3 0h11M4 12h2m3 0h11M4 18h2m3 0h11",
	archive: "M3 4h18v5H3zM5 9v11h14V9M9 13h6",
	theme: "M20.5 14A8.5 8.5 0 0 1 10 3.5 8.5 8.5 0 1 0 20.5 14z",
	search: "M18 18l4 4m-4-11a7 7 0 1 1-14 0 7 7 0 0 1 14 0z",
	command: "M8 8H5a3 3 0 1 1 3-3v14a3 3 0 1 1-3-3h14a3 3 0 1 1-3 3V5a3 3 0 1 1 3 3H8z",
	more: "M4 12h1m6 0h1m6 0h1",
	settings:
		"M10 3h4l.6 2.4 2 .9 2.2-.7 2 3.4-1.7 1.7v2.6l1.7 1.7-2 3.4-2.2-.7-2 .9L14 21h-4l-.6-2.4-2-.9-2.2.7-2-3.4 1.7-1.7v-2.6L3.2 9l2-3.4 2.2.7 2-.9zM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
};
for (const node of document.querySelectorAll("[data-icon]")) {
	const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
	svg.setAttribute("viewBox", "0 0 24 24");
	svg.setAttribute("aria-hidden", "true");
	const path = document.createElementNS(svg.namespaceURI, "path");
	path.setAttribute("d", glyphs[node.dataset.icon]);
	svg.append(path);
	node.prepend(svg);
}

function headers() {
	return { Authorization: "Bearer " + token };
}
async function action(type, extra = {}, session = state?.id ?? null, target = state?.dialog?.id) {
	const res = await fetch("/action", {
		method: "POST",
		headers: { ...headers(), "Content-Type": "application/json" },
		body: JSON.stringify({ type, session, dialog: target, ...extra }),
	});
	if (!res.ok) {
		const detail = await res.text();
		throw new Error(
			detail || (res.status === 409 ? "会话已切换，请重试" : res.status === 413 ? "附件过大" : "操作失败"),
		);
	}
	if (res.status === 200) return res.json();
}
function enqueue(fn) {
	localEdits++;
	const result = editQueue.then(fn);
	editQueue = result
		.catch(() => {})
		.finally(() => {
			localEdits--;
		});
	return result;
}
function flushDraft() {
	clearTimeout(draftTimer);
	if (!draftTask) return editQueue;
	const task = draftTask;
	draftTask = undefined;
	const sent = enqueue(async () => {
		await action("draft", { value: task.text }, task.id, undefined);
		acknowledged = Math.max(acknowledged, task.version);
	});
	sent.catch((error) => notify(error.message));
	return sent;
}
function sizeEditor() {
	editor.style.height = "auto";
	editor.style.height = Math.min(editor.scrollHeight, 195) + "px";
	byId("send").disabled = sending || (!editor.value.trim() && !state?.attachments?.length) || !state?.id || Boolean(state.dialog);
}
editor.addEventListener("input", () => {
	sizeEditor();
	draftTask = { id: state.id, text: editor.value, version };
	clearTimeout(draftTimer);
	draftTimer = setTimeout(flushDraft, 70);
});
editor.addEventListener("blur", flushDraft);
const nearBottom = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 55;
const dock = byId("dock");
const panels = byId("session-panels");
const statusHandle = byId("status-drawer").querySelector(".edge-handle");
const drawerLayout = new ResizeObserver(() => {
	const height = dock.offsetHeight + "px";
	scroller.style.paddingBottom = height;
	const drawerLeft = panels.getBoundingClientRect().left - statusHandle.offsetWidth;
	const overlapsComposer = byId("composer").getBoundingClientRect().right > drawerLeft;
	panels.style.setProperty("--dock-clearance", overlapsComposer ? height : "0px");
});
drawerLayout.observe(dock);
drawerLayout.observe(statusHandle);

function layoutSheet(mode, title, settings = false, submenu = false) {
	sheetMode = mode;
	sheet.dataset.kind = mode;
	sheetBody.onkeydown = null;
	byId("sheet-title").textContent = title;
	byId("settings-back").hidden = !submenu;
	byId("close").hidden = submenu;
	sheet.classList.toggle("settings-window", settings);
	sheetBody.replaceChildren();
	if (!sheet.open) sheet.showModal();
}
function closeLocal() {
	settingGuide.close();
	if (sheet.open) sheet.close();
	sheetMode = "";
	dialogId = undefined;
}
function closeSheet() {
	if (state?.dialog) return action("keys", { value: ["\x1b"] });
	closeLocal();
	editor.focus();
}
byId("close").onclick = () => run(closeSheet);
byId("settings-back").onclick = () => run(closeSheet);
sheet.addEventListener("cancel", (event) => {
	event.preventDefault();
	run(closeSheet);
});
sheet.addEventListener("click", (event) => {
	if (event.target !== sheet) return;
	const r = sheet.getBoundingClientRect();
	if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom)
		run(closeSheet);
});

function navKeys(event, container, activateFirst = false) {
	if (event.isComposing) return;
	const rows = [...container.querySelectorAll("button:not(:disabled)")].filter((item) => !item.hidden);
	const i = rows.indexOf(document.activeElement);
	if (rows.length && ["ArrowDown", "ArrowUp"].includes(event.key)) {
		event.preventDefault();
		rows[(i + (event.key === "ArrowUp" ? -1 : 1) + rows.length) % rows.length].focus();
	} else if (event.key === "Enter" && i < 0 && activateFirst && rows.length) {
		event.preventDefault();
		rows[0].click();
	}
}
function searchList(container, rows, placeholder, emptyText) {
	const search = el("input", "input");
	search.type = "search";
	search.placeholder = placeholder;
	search.setAttribute("aria-label", placeholder);
	const list = el("div", "list");
	const draw = () => {
		const q = search.value.toLocaleLowerCase().trim();
		list.replaceChildren(
			...rows
				.filter((row) => !q || (row.label + " " + (row.description || "")).toLocaleLowerCase().includes(q))
				.map((row) => {
					const item = button("", row.run);
					if (row.depth !== undefined) item.style.setProperty("--tree-depth", row.depth);
					if (row.branch) {
						const connector = el("i", "tree-connector", row.branch);
						connector.setAttribute("aria-hidden", "true");
						item.append(connector);
					}
					if (row.currentNode) item.setAttribute("aria-current", "step");
					if (row.selected) item.dataset.selected = "";
					item.append(el("span", "", row.label));
					if (row.help) {
						const line = el("div", "setting-option");
						line.append(item, settingHelp(row.label, row.help));
						return line;
					}
					if (row.description) item.append(el("small", "muted", row.description));
					return item;
				}),
		);
		if (emptyText && !list.childElementCount) list.append(el("p", "muted", emptyText));
	};
	search.oninput = draw;
	container.append(search, list);
	container.onkeydown = (event) => navKeys(event, list, true);
	draw();
	search.focus();
}

async function sendEditorAction(type, value, id, attachments) {
	const result = await action(type, { value, attachments }, id);
	if (!result?.sessionInfo || state.id !== id || state.dialog) return;
	const sections = result.sessionInfo;
	layoutSheet("info", sections[0].title);
	for (const [index, section] of sections.entries()) {
		if (index > 0) sheetBody.append(el("h3", "", section.title));
		const fields = el("dl", "info-fields");
		for (const [label, value] of section.rows) fields.append(el("dt", "", label), el("dd", "", value));
		sheetBody.append(fields);
	}
	byId("close").focus();
}

async function command(value) {
	const id = state?.id;
	if (!id) return;
	await flushDraft();
	if (state.id !== id) return;
	closeLocal();
	return sendEditorAction("command", value, id);
}
async function commandMenu() {
	const options = await action("complete", { value: "/" });
	if (state.dialog || !options) return;
	layoutSheet("commands", "命令菜单");
	searchList(
		sheetBody,
		options.map((item) => ({
			label: item.text.trim(),
			description: item.description,
			run: () => command(item.text.trim()),
		})),
		"查找命令",
	);
}
async function projects() {
	const id = state.id;
	const sessions = await action("projects");
	if (id !== state.id || state.dialog) return;
	layoutSheet("projects", "选择项目");
	const paths = new Set([state.cwd, ...sessions.map((item) => item.cwd)]);
	for (const cwd of paths)
		sheetBody.append(
			button(cwd, () => {
				layoutSheet("projects", cwd);
				for (const item of sessions.filter((s) => s.cwd === cwd))
					sheetBody.append(
						button(item.name, async () => {
							closeLocal();
							if (item.file !== state.file) await action("resume", { value: item.file }, id);
						}),
					);
				sheetBody.append(
					button(
						"在此目录新建会话",
						async () => {
							closeLocal();
							await action("project", { value: cwd }, id);
						},
						"button",
					),
				);
			}),
		);
	sheetBody.append(button("选择工作目录", () => directory(), "button"));
}
async function directory(start) {
	const id = state.id;
	const data = await action("browse", { value: start ?? state.cwd });
	if (state.id !== id || state.dialog) return;
	layoutSheet("directory", "选择工作目录");
	const form = el("form", "directory-path");
	const input = el("input", "input");
	input.value = data.cwd;
	input.setAttribute("aria-label", "工作目录");
	const open = el("button", "button", "打开");
	form.append(input, open);
	form.onsubmit = (event) => {
		event.preventDefault();
		run(() => directory(input.value));
	};
	const rows = el("div", "directory-list");
	if (data.parent !== data.cwd) rows.append(button("↑ 上级目录", () => directory(data.parent)));
	for (const item of data.directories) rows.append(button(item.name, () => directory(item.path)));
	sheetBody.append(
		form,
		rows,
		button(
			"在此目录新建会话",
			async () => {
				closeLocal();
				if (data.cwd !== state.cwd || messages.length) await action("project", { value: data.cwd }, id);
				editor.focus();
			},
			"button directory-confirm",
		),
	);
}
function optionsMenu() {
	layoutSheet("options", "会话选项");
	for (const [label, cmd] of [
		["会话信息", "/session"],
		["会话树", "/tree"],
		["从消息创建分支", "/fork"],
		["设置", "/settings"],
	])
		sheetBody.append(button(label, () => command(cmd)));
}

let changesRequest = 0;
async function changes(file) {
	const id = state.id;
	const request = ++changesRequest;
	const panel = byId("changes-panel");
	panel.hidden = false;
	byId("session-panels").hidden = true;
	const body = byId("changes");
	body.textContent = "正在读取…";
	try {
		const result = file ? await action("diff", { value: file }) : await action("changes");
		if (request !== changesRequest || id !== state.id) return;
		body.replaceChildren();
		if (file) {
			body.append(button("‹ " + file, () => changes(), "workspace-row"));
			for (const part of result) {
				body.append(el("h3", "label", part.label));
				const patch = el("pre", "patch");
				for (const line of part.text.split("\n"))
					patch.append(
						el("span", "diff-line " + (line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : ""), line + "\n"),
					);
				body.append(patch);
			}
		} else if (!result.length) body.textContent = "没有改动";
		else
			for (const item of result)
				body.append(button(item.status.trim() + "  " + item.path, () => changes(item.path), "workspace-row"));
	} catch (error) {
		if (request === changesRequest)
			body.textContent = /not a git repository/i.test(error.message) ? "当前目录不是 Git 仓库" : error.message;
	}
}
function closeChanges() {
	changesRequest++;
	byId("changes-panel").hidden = true;
	byId("session-panels").hidden = !state?.id;
}
byId("close-changes").onclick = closeChanges;
byId("refresh-changes").onclick = () => run(() => changes());

let nextHelpId = 0;
function settingHelp(label, description, id) {
	const wrap = el("span", "setting-help-wrap");
	const trigger = el("button", "setting-help", "?");
	trigger.type = "button";
	trigger.setAttribute("aria-label", label + "的说明");
	const tip = el("span", "setting-tip");
	tip.id = "setting-help-" + ++nextHelpId;
	tip.popover = "auto";
	const summary = el("span", "", description);
	summary.id = tip.id + "-summary";
	tip.append(summary);
	trigger.popoverTargetElement = tip;
	trigger.setAttribute("aria-describedby", summary.id);
	if (id && Object.hasOwn(settingGuides, id)) {
		const more = button("查看详细说明", () => {
			tip.hidePopover();
			trigger.focus({ preventScroll: true });
			byId("guide-title").textContent = label;
			byId("guide-detail").textContent = settingGuides[id].detail;
			byId("guide-example").textContent = settingGuides[id].example;
			settingGuide.showModal();
		}, "button setting-more");
		more.setAttribute("aria-haspopup", "dialog");
		more.setAttribute("aria-controls", settingGuide.id);
		tip.setAttribute("role", "dialog");
		tip.setAttribute("aria-label", label + "的简要说明");
		tip.append(more);
	} else {
		tip.setAttribute("role", "tooltip");
	}
	if (id) trigger.dataset.focusKey = "help-" + id;
	tip.addEventListener("beforetoggle", (event) => {
		if (event.newState !== "open") return;
		const rect = trigger.getBoundingClientRect();
		tip.style.left = Math.min(rect.right + 10, Math.max(8, window.innerWidth - 320)) + "px";
		tip.style.top = Math.max(8, Math.min(rect.top, window.innerHeight - 180)) + "px";
	});
	wrap.append(trigger, tip);
	return wrap;
}

function settingControl(item, choose, target) {
	if (typeof item.checked !== "boolean") {
		const control = button(item.current || item.label, () => choose(item.value), "button");
		control.setAttribute("aria-label", item.current ? item.label + "，" + item.current : item.label);
		return control;
	}
	const input = el("input", "setting-switch");
	input.type = "checkbox";
	input.setAttribute("role", "switch");
	input.setAttribute("aria-label", item.label);
	input.checked = item.checked;
	input.onclick = (event) => {
		if (input.ariaDisabled === "true") event.preventDefault();
	};
	input.onchange = () =>
		run(async () => {
			input.ariaDisabled = "true";
			try {
				await action("toggle", { value: item.value, checked: input.checked }, state.id, target);
			} catch (error) {
				input.checked = item.checked;
				throw error;
			} finally {
				input.ariaDisabled = null;
			}
		});
	return input;
}

function settingRow(item, choose, target) {
	const row = el("div", "setting-row");
	const name = el("div", "setting-name");
	name.append(el("span", "", item.label));
	if (item.description) name.append(settingHelp(item.label, item.description, item.value));
	const control = settingControl(item, choose, target);
	control.dataset.focusKey = "control-" + item.value;
	row.append(name, control);
	return row;
}

function paintSettings(dialog, choose) {
	if (dialog.settingsParent) {
		sheetBody.append(...dialog.choices.map((item) => settingRow(item, choose, dialog.id)));
		return;
	}
	const pages = groupSettings(dialog.choices);
	const nav = el("nav", "settings-nav");
	nav.setAttribute("aria-label", "设置分类");
	const pane = el("section", "settings-pane");
	const head = el("header", "settings-page-head");
	const title = el("h2");
	title.id = "settings-page-title";
	pane.setAttribute("aria-labelledby", title.id);
	const body = el("div", "settings-page-body");
	head.append(title);
	pane.append(head, body);
	function showPage(page) {
		sheet.dataset.settingsPage = page.title;
		for (const link of nav.children) {
			link.setAttribute("aria-current", link.textContent === page.title ? "page" : "false");
		}
		title.textContent = page.title;
		body.replaceChildren(...page.items.map((item) => settingRow(item, choose, dialog.id)));
		body.scrollTop = 0;
	}
	for (const page of pages) {
		const link = button(page.title, () => showPage(page), "settings-nav-item");
		link.dataset.focusKey = "page-" + page.title;
		nav.append(link);
	}
	sheetBody.append(nav, pane);
	if (pages.length) showPage(pages.find((page) => page.title === sheet.dataset.settingsPage) ?? pages[0]);
}

let choicesSignature;
function paintDialog(dialog) {
	if (!dialog) {
		if (sheetMode === "session") closeLocal();
		return;
	}
	const sig = JSON.stringify([dialog.choices, dialog.text]);
	if (sheetMode === "session" && dialogId === dialog.id && choicesSignature === sig) return;
	const sameDialog = dialogId === dialog.id;
	if (!sameDialog) settingGuide.close();
	const previous = sameDialog ? sheetBody.querySelector("input[type=search]")?.value : "";
	const scroll = sameDialog ? (sheetBody.querySelector(".settings-page-body") ?? sheetBody).scrollTop : 0;
	const focusKey = sameDialog && sheetBody.contains(document.activeElement) && document.activeElement.dataset.focusKey;
	const settings = dialog.kind === "settings";
	const messagePicker = dialog.kind === "tree" || dialog.kind === "fork";
	const titles = {
		settings: "设置",
		model: "选择模型",
		thinking: "思考强度",
		sessions: "切换会话",
		tree: "会话树",
		fork: "从消息创建分支",
	};
	layoutSheet(
		"session",
		dialog.settingsParent || titles[dialog.kind] || "StellarRealm",
		settings && dialog.settingsList && !dialog.settingsParent,
		Boolean(dialog.settingsParent),
	);
	sheet.dataset.kind = dialog.kind;
	dialogId = dialog.id;
	choicesSignature = sig;
	const choose = (value) => action("choose", { value }, state.id, dialog.id);
	if (settings && dialog.settingsList) {
		paintSettings(dialog, choose);
		(sheetBody.querySelector(".settings-page-body") ?? sheetBody).scrollTop = scroll;
		if (focusKey) {
			sheetBody.querySelector(`[data-focus-key="${CSS.escape(focusKey)}"]`)?.focus({ preventScroll: true });
		}
		return;
	}
	if (dialog.text) sheetBody.append(el("pre", "prompt-text", dialog.text));
	if (messagePicker && !dialog.choices.length) {
		const empty = dialog.kind === "fork" ? "没有可用于创建分支的用户消息。" : "当前没有可显示的会话节点。";
		sheetBody.append(el("p", "muted", empty));
		byId("close").focus();
		return;
	}
	if (dialog.kind === "fork") {
		sheetBody.append(el("p", "muted small", "选择的消息会放入新会话的输入框，此前的对话将一同保留。"));
	}
	if (dialog.choices?.length) {
		searchList(
			sheetBody,
			dialog.choices.map((item) => ({
				...item,
				description: item.currentNode ? "当前位置" : item.current || item.description,
				help: settings && item.description,
				run: () => choose(item.value),
			})),
			messagePicker ? "查找消息" : "查找选项",
			messagePicker ? "没有匹配的记录" : undefined,
		);
		if (previous) {
			const input = sheetBody.querySelector("input");
			input.value = previous;
			input.dispatchEvent(new Event("input"));
		} else if (messagePicker) {
			sheetBody.querySelector("button[data-selected]")?.focus();
		}
	}
	if (!dialog.choices?.length || dialog.kind === "prompt") {
		const keys = el("div", "prompt-actions");
		for (const [label, key] of [
			["↑", "\x1b[A"],
			["↓", "\x1b[B"],
			["确认", "\r"],
			["返回", "\x1b"],
		])
			keys.append(button(label, () => action("keys", { value: [key] }), "button"));
		const input = el("input", "input");
		input.setAttribute("aria-label", "输入");
		input.autocomplete = "off";
		if (dialog.text && /密码|密钥|令牌|口令/i.test(dialog.text)) input.type = "password";
		input.oninput = () => {
			if (input.value && !composing) {
				const text = input.value;
				input.value = "";
				run(() => action("keys", { value: ["\x1b[200~" + text + "\x1b[201~"] }));
			}
		};
		sheetBody.append(input, keys);
		if (!dialog.choices?.length) input.focus();
	}
}
let composing = false;
document.addEventListener("compositionstart", () => {
	composing = true;
});
document.addEventListener("compositionend", (event) => {
	composing = false;
	if (sheet.contains(event.target)) event.target.dispatchEvent(new Event("input"));
});
sheet.addEventListener("keydown", (event) => {
	if (sheetMode !== "session" || !state?.dialog || state.dialog.choices?.length || event.isComposing) return;
	if (!sheetBody.querySelector(".prompt-actions")) return;
	const key = {
		ArrowUp: "\x1b[A",
		ArrowDown: "\x1b[B",
		ArrowRight: "\x1b[C",
		ArrowLeft: "\x1b[D",
		Enter: "\r",
		Backspace: "\x7f",
		Tab: "\t",
	}[event.key];
	if (!key || event.target.tagName === "BUTTON") return;
	event.preventDefault();
	run(() => action("keys", { value: [key] }));
});

// Only formatted text enters the DOM. Provider HTML and URLs never become executable page content.
const markdownTags = new Set(
	"p br hr strong em del blockquote pre code ul ol li h1 h2 h3 h4 h5 h6 table thead tbody tr th td a".split(" "),
);
function markdown(text) {
	const out = el("div", "md");
	const template = document.createElement("template");
	template.innerHTML = marked.parse(text, { breaks: true, renderer: new marked.Renderer() });
	const copy = (node, parent) => {
		if (node.nodeType === Node.TEXT_NODE) {
			parent.append(node.textContent);
			return;
		}
		const tag = node.localName;
		if (!tag) return;
		if (tag === "img") {
			parent.append(node.getAttribute("alt") || "");
			return;
		}
		if (!markdownTags.has(tag)) {
			parent.append(node.outerHTML);
			return;
		}
		const child = el(tag);
		if (tag === "a") {
			const url = node.getAttribute("href")?.trim();
			if (url && /^(https?:\/\/|mailto:)/i.test(url)) {
				child.href = url;
				child.target = "_blank";
				child.rel = "noreferrer noopener";
			}
		}
		for (const item of node.childNodes) copy(item, child);
		parent.append(child);
	};
	for (const node of template.content.childNodes) copy(node, out);
	return out;
}
function renderMessage(message) {
	const row = el("div", message.role === "user" ? "user row" : "assistant row");
	const body = message.role === "user" ? el("div", "bubble") : el("div", "assistant");
	let content = body;
	if (message.title) {
		const details = el("details", "tool-output");
		details.append(el("summary", "", message.title));
		content = el("div");
		details.append(content);
		body.append(details);
	}
	for (const block of message.blocks) {
		if (block.type === "image" && /^image\/(?:png|jpeg|gif|webp|avif|bmp)$/i.test(block.mimeType)) {
			const img = el("img", "preview-image");
			img.alt = message.role === "user" ? "附件" : "预览";
			img.loading = "lazy";
			img.src = "data:" + block.mimeType + ";base64," + block.data;
			content.append(img);
		} else if (block.type === "text") {
			content.append(message.role === "user" ? el("span", "", block.text) : markdown(block.text));
		} else if (block.type === "code") content.append(el("pre", "", block.text));
		else if (block.type === "thinking" || block.type === "tool") {
			const details = el("details", "tool-output");
			details.append(el("summary", "", block.name || "思考"), el("pre", "", block.text));
			content.append(details);
		}
	}
	row.append(body);
	return row;
}
const transcript = byId("messages");
let drawn = [];
let streamingNode;
let streamingSignature;
let progressNode;
let progressSignature;
function paintTranscript() {
	const live = state.streaming;
	const empty = !messages.length && !live;
	const atBottom = nearBottom() || byId("hero").hidden === false;
	byId("hero").hidden = !empty;
	transcript.hidden = empty;
	scroller.classList.toggle("transcript", !empty);
	byId("main").classList.toggle("new-session-view", empty);
	byId("options").hidden = empty;
	let start = 0;
	while (start < messages.length && start < drawn.length && drawn[start] === messages[start]) start++;
	if (start !== drawn.length || messages.length !== drawn.length) {
		progressNode?.remove();
		progressNode = undefined;
		progressSignature = undefined;
		streamingNode?.remove();
		streamingNode = undefined;
		streamingSignature = undefined;
		while (transcript.children.length > start) transcript.lastElementChild.remove();
		for (const item of messages.slice(start)) transcript.append(renderMessage(item));
		drawn = messages.slice();
	}
	const sig = live && JSON.stringify(live);
	if (sig !== streamingSignature) {
		streamingNode?.remove();
		streamingNode = live && renderMessage(live);
		if (streamingNode) transcript.append(streamingNode);
		streamingSignature = sig;
	}
	const progress = state.toolProgress.join("\n");
	if (progress !== progressSignature) {
		progressNode?.remove();
		progressNode = progress ? el("pre", "tool-progress", progress) : undefined;
		if (progressNode) transcript.append(progressNode);
		progressSignature = progress;
	}
	if (atBottom && !empty) scroller.scrollTop = scroller.scrollHeight;
}
function manageSession(file, title, archived, id = state.id) {
	layoutSheet("manage-session", title);
	const change = async (type) => {
		await flushDraft();
		await action(type, { value: file }, id);
		if (archived && state.id === id) await archives();
		else closeLocal();
	};
	sheetBody.append(
		button(archived ? "取消归档" : "归档会话", () => change(archived ? "restore" : "archive")),
		button("彻底删除会话…", () => {
			layoutSheet("delete-session", "彻底删除会话？");
			sheetBody.append(
				el("p", "", "“" + title + "”及其独占的附件将被永久删除。"),
				button("取消", () => manageSession(file, title, archived, id)),
				button("彻底删除", () => change("deleteSession")),
			);
			sheetBody.querySelector("button").focus();
		}),
	);
	sheetBody.querySelector("button").focus();
}
async function archives() {
	const id = state.id;
	const rows = await action("archives", {}, id);
	if (state.id !== id || state.dialog) return;
	layoutSheet("archives", "已归档会话");
	searchList(sheetBody, rows.map((item) => ({
		label: item.label,
		run: () => manageSession(item.value, item.label, true, id),
	})), "查找归档会话", "当前项目没有已归档会话");
}
byId("archives").onclick = () => run(archives);

function sessionRow(label, file, current, saved) {
	const id = state.id;
	const row = el("div", "session-row");
	const open = button(label, () => current ? editor.focus() : action("resume", { value: file }, id), "nav-link");
	if (current) open.setAttribute("aria-current", "page");
	row.append(open);
	if (saved) {
		const more = button("⋯", () => manageSession(file, label, false, id), "session-more");
		more.setAttribute("aria-label", label + " · 会话操作");
		more.title = "会话操作";
		row.append(more);
	}
	return row;
}

function paintAttachments(items, session) {
	const list = byId("attachments");
	const ids = new Set(items.map((item) => item.id));
	for (const tile of [...list.children]) {
		if (!ids.has(tile.dataset.id)) tile.remove();
	}
	for (const item of items) {
		if ([...list.children].some((tile) => tile.dataset.id === item.id)) continue;
		const tile = el("div", "draft-attachment");
		tile.dataset.id = item.id;
		tile.title = item.name;
		if (item.image) {
			const img = el("img");
			img.alt = item.name;
			tile.append(img);
			run(async () => {
				const image = await action("attachmentPreview", { value: item.id }, session);
				if (tile.isConnected) img.src = "data:" + image.mimeType + ";base64," + image.data;
			});
		} else tile.append(el("span", "", item.name));
		const remove = button("×", async () => {
			await action("removeAttachment", { value: item.id }, session);
			if (state.id === session) {
				state.attachments = state.attachments.filter((attachment) => attachment.id !== item.id);
				paintAttachments(state.attachments, session);
				sizeEditor();
				editor.focus();
			}
		}, "attachment-remove");
		remove.setAttribute("aria-label", "移除 " + item.name);
		remove.title = "移除";
		tile.append(remove);
		list.append(tile);
	}
	list.hidden = !items.length;
}

let previousSessions;
function paint(frame) {
	const switched = state?.id !== frame.id;
	state = frame;
	if (switched) {
		closeChanges();
		closeLocal();
		historyKey = undefined;
		messages = [];
		acknowledged = -1;
		previousSessions = undefined;
	}
	localStorage.setItem(tokenKey, token);
	byId("connect").hidden = true;
	app.hidden = false;
	byId("offline").textContent = "";
	if (!frame.id) {
		paintDialog(frame.dialog);
		return;
	}
	const project = frame.cwd.split(/[\\/]/).filter(Boolean).pop() || frame.cwd;
	const firstUser = messages.find((item) => item.role === "user");
	const first = firstUser?.blocks.find((block) => block.type === "text")?.text ||
		(firstUser?.blocks.some((block) => block.type === "image") ? "图片" : undefined);
	const title = frame.name || first?.split("\n")[0] || "新会话";
	document.title = (title === "新会话" ? project : title) + " · StellarRealm";
	byId("title").textContent = title;
	byId("project").textContent = project;
	byId("cwd").textContent = document.querySelector(".title-cwd").textContent = frame.cwd;
	const saved = frame.saved;
	const sidebarKey = JSON.stringify([frame.sessions, title, frame.file, saved]);
	if (previousSessions !== sidebarKey) {
		previousSessions = sidebarKey;
		byId("sessions").replaceChildren(
			sessionRow(title, frame.file, true, saved),
			...frame.sessions.map((item) => sessionRow(item.label.trim(), item.value, false, true)),
		);
	}
	if ((switched || (!draftTask && !localEdits && version > acknowledged)) && editor.value !== frame.draft)
		editor.value = frame.draft;
	editor.placeholder = frame.busy ? "引导当前任务…" : "给 StellarRealm 发消息…";
	byId("stop").hidden = !frame.busy;
	byId("login").hidden = !frame.needsLogin;
	byId("queued").hidden = !frame.queued.length;
	byId("queued").textContent = frame.queued.join("\n");
	const fields = Object.fromEntries(frame.fields);
	const dl = byId("fields");
	const fieldKey = JSON.stringify(frame.fields);
	if (dl.dataset.signature !== fieldKey) {
		dl.dataset.signature = fieldKey;
		dl.replaceChildren(
			...frame.fields.map(([name, value]) => {
				const row = el("div");
				row.append(el("dt", "", name), el("dd", "", value));
				return row;
			}),
		);
	}
	byId("model").textContent = fields["模型"] === "—" ? "选择模型" : fields["模型"];
	byId("thinking").textContent = fields["思考强度"] === "—" ? "思考强度" : fields["思考强度"];
	byId("usage").textContent = fields["上下文占用"] === "—" ? "" : fields["上下文占用"];
	byId("context").value = Number(/([\d.]+)%/.exec(fields["上下文占用"])?.[1]) || 0;
	paintAttachments(frame.attachments, frame.id);
	sizeEditor();
	paintTranscript();
	paintDialog(frame.dialog);
	if (frame.notice && frame.notice.sequence !== lastNotice) {
		lastNotice = frame.notice.sequence;
		notify(frame.notice.text);
	}
}

async function display() {
	while (token) {
		try {
			const res = await fetch("/state", {
				headers: { ...headers(), ...(version !== undefined ? { "If-None-Match": '"' + version + '"' } : {}) },
			});
			if (res.status === 401) {
				token = null;
				localStorage.removeItem(tokenKey);
				break;
			}
			if (res.status === 304) continue;
			if (!res.ok) throw new Error();
			const frame = await res.json();
			version = frame.version;
			paint(frame);
			const key = JSON.stringify([frame.id, frame.leaf, frame.hideThinking, frame.showImages]);
			if (frame.id && key !== historyKey) {
				const response = await fetch("/history", { headers: headers() });
				if (!response.ok) throw new Error();
				const history = await response.json();
				if (key === JSON.stringify([history.id, history.leaf, history.hideThinking, history.showImages])) {
					const sameDisplay =
						historyKey &&
						JSON.parse(historyKey)
							.slice(2)
							.every((v, i) => v === [frame.hideThinking, frame.showImages][i]);
					historyKey = key;
					messages = history.messages.map((item, index) =>
						sameDisplay && messages[index]?.id === item.id ? messages[index] : item,
					);
					paint(frame);
				}
			}
			await new Promise((resolve) => setTimeout(resolve, 36));
		} catch {
			byId("offline").textContent = "连接中断，正在重连";
			version = undefined;
			await new Promise((resolve) => setTimeout(resolve, 900));
		}
	}
	closeLocal();
	app.hidden = true;
	byId("connect").hidden = false;
	byId("link").focus();
}
byId("connect").onsubmit = (event) => {
	event.preventDefault();
	try {
		const url = new URL(byId("link").value);
		if (url.origin !== location.origin || !url.hash) throw new Error();
		token = url.hash.slice(1);
		byId("link").value = "";
		version = undefined;
		void display();
	} catch {
		byId("link").setCustomValidity("请输入当前会话的链接");
		byId("link").reportValidity();
	}
};
byId("link").oninput = () => byId("link").setCustomValidity("");

function bindDrawer(drawer) {
	const handle = drawer.querySelector(".edge-handle");
	const panel = byId(handle.getAttribute("aria-controls"));
	function setOpen(open) {
		if (!open && panel.contains(document.activeElement)) handle.focus({ preventScroll: true });
		drawer.dataset.open = String(open);
		handle.setAttribute("aria-expanded", String(open));
		panel.inert = !open;
	}
	let dragged = false;
	handle.onpointerdown = (event) => {
		if (!event.isPrimary || event.button !== 0) return;
		const startX = event.clientX;
		const width = drawer.offsetWidth;
		const offset = drawer.dataset.open === "true" ? 0 : width;
		dragged = false;
		handle.setPointerCapture(event.pointerId);
		handle.onpointermove = (move) => {
			const x = Math.max(0, Math.min(width, offset + move.clientX - startX));
			drawer.setAttribute("data-dragging", "");
			drawer.style.setProperty("--drawer-offset", x + "px");
		};
		handle.onpointerup = (up) => {
			const dx = up.clientX - startX;
			dragged = Math.abs(dx) >= 32;
			if (dragged) setOpen(dx < 0);
		};
		handle.onlostpointercapture = () => {
			handle.onpointermove = handle.onpointerup = null;
			drawer.removeAttribute("data-dragging");
			drawer.style.removeProperty("--drawer-offset");
		};
	};
	handle.onclick = (event) => {
		if (!dragged || event.detail === 0) setOpen(drawer.dataset.open !== "true");
		dragged = false;
	};
	const close = () => setOpen(false);
	panel.querySelector("[data-close-drawer]").onclick = close;
	drawer.onkeydown = (event) => {
		if (event.key !== "Escape") return;
		event.stopPropagation();
		close();
	};
}
bindDrawer(byId("status-drawer"));
byId("group").onclick = () => {
	const list = byId("sessions");
	list.hidden = !list.hidden;
	byId("group").setAttribute("aria-expanded", String(!list.hidden));
};
function setSidebar(hidden) {
	app.classList.toggle("sidebar-collapsed", hidden);
	app.classList.toggle("drawer-open", !hidden);
	localStorage.setItem("sr-sidebar-collapsed", String(hidden));
}
setSidebar(localStorage.getItem("sr-sidebar-collapsed") === "true");
const sidebarWidth = Number(localStorage.getItem("sr-sidebar-width"));
if (sidebarWidth >= 180 && sidebarWidth <= 600) app.style.setProperty("--sidebar-width", sidebarWidth + "px");
byId("resize").onpointerdown = (event) => {
	const handle = event.currentTarget;
	handle.setPointerCapture(event.pointerId);
	handle.onpointermove = (e) =>
		app.style.setProperty("--sidebar-width", Math.max(180, Math.min(e.clientX, 600)) + "px");
	handle.onlostpointercapture = () => {
		handle.onpointermove = null;
		localStorage.setItem("sr-sidebar-width", parseInt(app.style.getPropertyValue("--sidebar-width"), 10));
	};
};
function setTheme(theme) {
	document.documentElement.dataset.theme = theme;
}
const scheme = matchMedia("(prefers-color-scheme: dark)");
setTheme(localStorage.getItem("sr-web-theme") || (scheme.matches ? "dark" : "light"));
scheme.onchange = () => {
	if (!localStorage.getItem("sr-web-theme")) setTheme(scheme.matches ? "dark" : "light");
};
byId("theme").onclick = () => {
	const theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
	localStorage.setItem("sr-web-theme", theme);
	setTheme(theme);
};
document.addEventListener("click", (event) => {
	const node = event.target.closest("[data-command],[data-action]");
	if (!node) return;
	if (node.dataset.command) {
		run(() => command(node.dataset.command));
		return;
	}
	const actions = {
		sidebar: () => setSidebar(!app.classList.contains("sidebar-collapsed")),
		directory: () => directory(),
		projects,
		changes: () => changes(),
		commands: commandMenu,
		options: optionsMenu,
	};
	run(actions[node.dataset.action]);
});
async function submit(followUp = false) {
	const id = state?.id;
	await uploadQueue;
	if (!id || state.id !== id || state.dialog || sending) return;
	const attachments = state.attachments.map((item) => item.id);
	const text = editor.value;
	if (!text.trim() && !attachments.length) return;
	sending = true;
	clearTimeout(draftTimer);
	draftTask = undefined;
	editor.value = "";
	sizeEditor();
	byId("completions").hidden = true;
	try {
		await enqueue(async () => {
			await sendEditorAction(followUp ? "followUp" : "submit", text, id, attachments);
			if (id === state.id && attachments.length) {
				state.attachments = state.attachments.filter((item) => !attachments.includes(item.id));
				paintAttachments(state.attachments, id);
			}
			acknowledged = Math.max(acknowledged, version);
		});
	} catch (error) {
		if (id === state.id && !editor.value) {
			editor.value = text;
			sizeEditor();
		}
		throw error;
	} finally {
		sending = false;
		sizeEditor();
	}
}
byId("composer").onsubmit = (event) => {
	event.preventDefault();
	run(submit);
};
byId("stop").onclick = () => run(() => action("stop"));
async function complete() {
	const pos = editor.selectionStart;
	const src = editor.value;
	const items = await action("complete", { value: src.slice(0, pos) });
	if (!items?.length || editor.value !== src) return;
	const list = byId("completions");
	list.replaceChildren(
		...items.map((item) =>
			button(item.label, () => {
				editor.value = item.text + src.slice(pos);
				editor.focus();
				editor.setSelectionRange(item.text.length, item.text.length);
				list.hidden = true;
				editor.dispatchEvent(new Event("input"));
			}),
		),
	);
	list.hidden = false;
	list.querySelector("button")?.focus();
	list.onkeydown = (event) => {
		if (event.key === "Escape") {
			list.hidden = true;
			editor.focus();
		} else navKeys(event, list);
	};
}
editor.onkeydown = (event) => {
	if (event.isComposing || composing) return;
	if (event.key === "Enter" && !event.shiftKey) {
		event.preventDefault();
		run(() => submit(event.altKey));
	}
	if (event.key === "Escape" && state?.busy) run(() => action("stop"));
	if (event.key === "Tab" && !event.shiftKey && editor.value) {
		event.preventDefault();
		run(complete);
	}
};
document.addEventListener("keydown", (event) => {
	if (event.isComposing || !state?.id) return;
	if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k" && !state.dialog) {
		event.preventDefault();
		if (sheetMode === "commands") closeLocal();
		else run(commandMenu);
	}
});
async function attach(files, id) {
	for (const file of files) {
		if (file.size > 12 * 1024 * 1024 - 256) throw new Error("附件过大");
		const data = await new Promise((resolve, reject) => {
			const reader = new FileReader();
			reader.onload = () => resolve(reader.result.split(",")[1]);
			reader.onerror = reject;
			reader.readAsDataURL(file);
		});
		await uploadAttachment("attach", { name: file.name, data }, id);
	}
	if (state.id === id) editor.focus();
}
async function uploadAttachment(type, data, id) {
	const item = await action(type, data, id);
	if (state.id === id && !state.attachments.some((other) => other.id === item.id)) {
		state.attachments = [...state.attachments, item];
		paintAttachments(state.attachments, id);
		sizeEditor();
	}
}
function queueUpload(fn) {
	const id = state?.id;
	if (!id || state.dialog) return;
	uploadQueue = uploadQueue.then(() => fn(id)).catch((error) => notify(error.message));
}
byId("files").onchange = (event) => {
	const files = [...event.target.files];
	event.target.value = "";
	queueUpload((id) => attach(files, id));
};
editor.onpaste = (event) => {
	const transfer = event.clipboardData;
	if (!transfer) return;
	const files = [...transfer.files];
	if (!files.length) {
		for (const item of transfer.items) {
			const file = item.kind === "file" && item.getAsFile();
			if (file) files.push(file);
		}
	}
	if (files.length) {
		event.preventDefault();
		queueUpload((id) => attach(files, id));
		return;
	}
	const text = transfer.getData("text/plain");
	const path = text.trim().replace(/^"([^"]+)"$/, "$1");
	if (/^(?:[a-z]:[\\/]|\/(?!\/))[^\r\n]+\.(?:png|jpe?g|gif|webp|bmp)$/i.test(path)) {
		event.preventDefault();
		queueUpload(async (id) => {
			try {
				await uploadAttachment("attachImagePath", { value: path }, id);
			} catch (error) {
				if (state.id === id) {
					editor.setRangeText(text, editor.selectionStart, editor.selectionEnd, "end");
					editor.dispatchEvent(new Event("input"));
				}
				throw error;
			}
		});
	}
};
app.ondragover = (event) => {
	if ([...event.dataTransfer.types].includes("Files")) event.preventDefault();
};
app.ondrop = (event) => {
	const files = [...event.dataTransfer.files];
	if (files.length) {
		event.preventDefault();
		queueUpload((id) => attach(files, id));
	}
};
void display();
