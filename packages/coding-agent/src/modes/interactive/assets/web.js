import { groupSettings, settingGuides } from "./web-settings.js";

const byId = (id) => document.getElementById(id);
const app = byId("app");
const editor = byId("draft");
const sheet = byId("sheet");
const sheetBody = byId("sheet-body");
const settingGuide = byId("setting-guide");
const scroller = byId("scroller");
const toast = byId("toast");
const tokenKey = "sr-web-token";
const tabId = crypto.randomUUID();
let token = location.hash.slice(1) || localStorage.getItem(tokenKey);
history.replaceState(null, "", location.pathname);
let state;
let version;
let historyKey;
let messages = [];
let sheetMode = "";
let dialogId;
let deferredDialog;
let lastNotice;
let noticeFade;
const composers = new Map();
function composerFor(id = state?.id) {
	if (!composers.has(id)) {
		composers.set(id, {
			writes: Promise.resolve(),
			uploads: Promise.resolve(),
			edits: 0,
			acknowledged: -1,
			sending: false,
		});
	}
	return composers.get(id);
}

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
function notify(text, createdAt = Date.now()) {
	if (!text) return;
	const delay = 2000;
	const duration = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 300;
	const elapsed = Math.max(0, Date.now() - createdAt);
	if (elapsed >= delay + duration) return;
	noticeFade?.cancel();
	toast.textContent = text;
	toast.hidden = false;
	noticeFade = toast.animate([{ opacity: 1 }, { opacity: 0 }], {
		delay,
		duration,
		easing: "ease-out",
		fill: "forwards",
	});
	noticeFade.currentTime = elapsed;
	noticeFade.onfinish = (event) => {
		if (event.target === noticeFade) dismissNotice();
	};
}
function dismissNotice() {
	toast.hidden = true;
	noticeFade?.cancel();
	noticeFade = undefined;
}
toast.onclick = dismissNotice;

const glyphs = {
	refresh: "M20 7v5h-5M4 17v-5h5M6 8a7 7 0 0 1 12-1l2 4M4 13l2 4a7 7 0 0 0 12-1",
	plus: "M12 5v14M5 12h14",
	close: "M6 6l12 12M18 6 6 18",
	send: "M12 19V5M5 12l7-7 7 7",
	sidebar: "M3 5h18v14H3zM9 5v14",
	stop: "M6 6h12v12H6z",
	folder: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
	folderPlus: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 10v6m-3-3h6",
	chevron: "m9 5 7 7-7 7",
	check: "m4 12 5 5L20 6",
	archive: "M3 4h18v5H3zM5 9v11h14V9M9 13h6",
	theme: "M20.5 14A8.5 8.5 0 0 1 10 3.5 8.5 8.5 0 1 0 20.5 14z",
	search: "M18 18l4 4m-4-11a7 7 0 1 1-14 0 7 7 0 0 1 14 0z",
	command: "M8 8H5a3 3 0 1 1 3-3v14a3 3 0 1 1-3-3h14a3 3 0 1 1-3 3V5a3 3 0 1 1 3 3H8z",
	more: "M4 12h1m6 0h1m6 0h1",
	settings:
		"M10 3h4l.6 2.4 2 .9 2.2-.7 2 3.4-1.7 1.7v2.6l1.7 1.7-2 3.4-2.2-.7-2 .9L14 21h-4l-.6-2.4-2-.9-2.2.7-2-3.4 1.7-1.7v-2.6L3.2 9l2-3.4 2.2.7 2-.9zM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
};
function icon(name) {
	const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
	svg.classList.add("ui-icon");
	svg.setAttribute("viewBox", "0 0 24 24");
	svg.setAttribute("aria-hidden", "true");
	const path = document.createElementNS(svg.namespaceURI, "path");
	path.setAttribute("d", glyphs[name]);
	svg.append(path);
	return svg;
}
for (const node of document.querySelectorAll("[data-icon]")) node.prepend(icon(node.dataset.icon));

function headers() {
	return { Authorization: "Bearer " + token };
}
const tabHeaders = () => ({ ...headers(), "X-SR-Tab": tabId });
window.addEventListener("pagehide", () => {
	if (token) void fetch("/tab/close", { method: "POST", headers: tabHeaders(), keepalive: true }).catch(() => {});
});
window.addEventListener("pageshow", (event) => {
	if (event.persisted && token) void fetch("/state", { headers: tabHeaders() }).catch(() => {});
});
async function action(type, extra = {}, session = state?.id ?? null, target = session === state?.id ? state?.dialog?.id : undefined, signal) {
	const res = await fetch("/action", {
		method: "POST",
		headers: { ...headers(), "Content-Type": "application/json" },
		body: JSON.stringify({ type, session, dialog: target, ...extra }),
		signal,
	});
	if (!res.ok) {
		const detail = await res.text();
		throw new Error(
			detail || (res.status === 409 ? "会话已切换，请重试" : res.status === 413 ? "附件过大" : "操作失败"),
		);
	}
	if (res.status === 200) return res.json();
}
function flushDraft(id = state?.id) {
	const composer = composerFor(id);
	clearTimeout(composer.timer);
	const task = composer.draft;
	if (!task) return composer.writes;
	composer.draft = undefined;
	composer.edits++;
	const sent = composer.writes.then(async () => {
		await action("draft", { value: task.text }, task.id, undefined);
		composer.acknowledged = Math.max(composer.acknowledged, task.version);
	});
	composer.writes = sent.catch((error) => notify(error.message)).finally(() => composer.edits--);
	return sent;
}
function sizeEditor() {
	editor.style.height = "auto";
	editor.style.height = Math.min(editor.scrollHeight, 195) + "px";
	byId("send").disabled = composerFor().sending || (!editor.value.trim() && !state?.attachments?.length) || !state?.ready || Boolean(state.dialog);
}
editor.addEventListener("input", () => {
	sizeEditor();
	const id = state.id;
	const composer = composerFor(id);
	composer.draft = { id, text: editor.value, version };
	clearTimeout(composer.timer);
	composer.timer = setTimeout(() => flushDraft(id), 70);
	scheduleCompletion();
});
editor.addEventListener("blur", () => {
	closeCompletions();
	flushDraft();
});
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
	byId("defer-dialog").hidden = true;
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
	if (sheetMode === "session" && state?.dialog) return action("keys", { value: ["\x1b"] });
	closeLocal();
	editor.focus();
}
byId("close").onclick = () => run(closeSheet);
byId("defer-dialog").onclick = () => {
	deferredDialog = dialogId;
	closeLocal();
};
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
	if (value === "/new") return navigate(async () => {
		await flushDraft(id);
		closeLocal();
		await action("command", { value }, id);
	});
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
async function directory() {
	const id = state.id;
	layoutSheet("directory", "添加项目");
	const form = el("form", "directory-path");
	const input = el("input", "input");
	input.value = state.defaultDirectory;
	input.setAttribute("aria-label", "项目目录");
	const open = el("button", "button", "打开");
	form.append(input, open);
	const rows = el("div", "directory-list");
	const remember = el("input");
	remember.type = "checkbox";
	const preference = el("label", "directory-default");
	preference.append(remember, "设为默认起始目录");
	const confirm = button("添加项目", () => add(input.value.trim()), "button directory-confirm");
	let request = 0;
	let cwd;
	async function browse(path) {
		const current = ++request;
		try {
			const data = await action("browse", { value: path }, id);
			if (current !== request || !form.isConnected) return;
			input.value = cwd = data.cwd;
			rows.replaceChildren();
			if (data.parent !== cwd) rows.append(button("↑ 上级目录", () => browse(data.parent)));
			for (const item of data.directories) rows.append(button(item.name, () => browse(item.path)));
		} catch (error) {
			if (current === request && form.isConnected) rows.replaceChildren(el("p", "error", error.message));
		}
	}
	async function add(path, sessionFile) {
		if (!path || confirm.disabled) return;
		confirm.disabled = true;
		try {
			// Use the edited path even when the user clicks Add without opening it first.
			const selected = path === cwd ? cwd : (await action("browse", { value: path }, id)).cwd;
			if (state.id !== id || !form.isConnected) return;
			if (remember.checked) await action("defaultDirectory", { value: selected }, id);
			await flushDraft(id);
			if (sessionFile) await action("resume", { value: sessionFile, addProject: true }, id);
			else await action("project", { value: selected, addProject: true }, id);
			if (form.isConnected) closeLocal();
		} finally {
			confirm.disabled = false;
		}
	}
	form.onsubmit = (event) => {
		event.preventDefault();
		run(() => browse(input.value.trim()));
	};
	input.oninput = () => { request++; };
	const known = el("details", "known-projects");
	known.append(el("summary", "", "已有会话的项目"));
	known.ontoggle = async () => {
		if (!known.open || known.childElementCount > 1) return;
		const list = el("div", "directory-list");
		known.append(list);
		try {
			const seen = new Set();
			for (const item of await action("projects", {}, id)) {
				if (seen.has(item.cwd)) continue;
				seen.add(item.cwd);
				const row = button("", () => add(item.cwd, item.file));
				row.append(el("span", "", item.projectName), el("small", "", item.cwd));
				list.append(row);
			}
			if (!seen.size) list.append(el("p", "muted", "暂无历史项目"));
		} catch (error) {
			list.textContent = error.message;
		}
	};
	sheetBody.append(form, rows, known, preference, confirm);
	input.focus();
	await browse(input.value);
}
function optionsMenu() {
	layoutSheet("options", "会话选项");
	sheetBody.append(button("重命名会话", () => renameCurrentSession()));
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
	syncSubscriptionUsage();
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
	syncSubscriptionUsage();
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

// Reuse these controls when a settings change repaints the dialog during a request.
const modelUpdateStatus = el("div", "model-update-status");
modelUpdateStatus.setAttribute("role", "status");
const modelUpdateButton = button("更新模型列表", updateModels, "button model-update-button");
modelUpdateButton.prepend(icon("refresh"));
modelUpdateButton.dataset.focusKey = "update-models";
modelUpdateButton.title = "从已配置的供应商获取模型，不切换当前模型";

async function updateModels() {
	if (modelUpdateButton.disabled) return;
	modelUpdateButton.disabled = true;
	modelUpdateButton.replaceChildren(el("span", "session-status working"), "正在更新…");
	modelUpdateStatus.textContent = "";
	try {
		const results = await action("updateModels");
		for (const { provider, name, status, httpStatus, added, examples } of results) {
			if (status === "failed") {
				const code = httpStatus ? `（HTTP ${httpStatus}）` : "";
				const hint = httpStatus === 401
					? `认证失败，请用 /login ${provider} 重新登录或更新 API 密钥。`
					: httpStatus === 403 ? "请检查账号的模型列表访问权限。" : "请检查网络和登录状态。";
				modelUpdateStatus.append(el("div", "error", `${name} 更新失败${code}，已保留原有列表。${hint}`));
			} else if (status === "unsupported") {
				modelUpdateStatus.append(el("div", "error", `${name} 暂不支持同步。`));
			} else {
				const source = status === "catalog" ? "已刷新公共目录" : "已同步";
				const detail = added ? `新增 ${added} 个模型（${examples.join("、")}${added > examples.length ? " 等" : ""}）` : "未发现新模型";
				modelUpdateStatus.append(el("div", "", `${name} ${source}，${detail}。`));
			}
		}
	} catch (error) {
		modelUpdateStatus.replaceChildren(el("div", "error", error.message));
	} finally {
		modelUpdateButton.replaceChildren(icon("refresh"), "更新模型列表");
		modelUpdateButton.disabled = false;
	}
}

function paintSettings(dialog, choose) {
	if (dialog.settingsParent) {
		sheetBody.append(...dialog.choices.map((item) => settingRow(item, choose, dialog.id)));
		return;
	}
	const pages = groupSettings(dialog.choices);
	if (dialog.settingsRoot) pages.unshift({ title: "已归档会话", archives: true });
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
		modelUpdateButton.remove();
		modelUpdateStatus.remove();
		if (dialog.settingsRoot && page.items?.some((item) => item.value === "model-thinking")) {
			head.append(modelUpdateButton);
			head.after(modelUpdateStatus);
		}
		if (page.archives) {
			const container = el("div");
			body.replaceChildren(container);
			run(() => archives(container));
		} else if (page.items.some((item) => item.value.startsWith("plugin-"))) {
			if (state.cwd) {
				const project = el("div", "settings-project");
				project.append(
					el("strong", "", "仅对当前项目生效 · " + (state.projectName || state.cwd)),
					el("div", "muted", state.cwd),
				);
				body.replaceChildren(project, ...page.items.map((item) => settingRow(item, choose, dialog.id)));
			} else {
				body.replaceChildren(el("p", "muted small", "请先打开项目，再管理该项目的插件。"));
			}
		} else {
			body.replaceChildren(...page.items.map((item) => settingRow(item, choose, dialog.id)));
		}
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
		if (!modelUpdateButton.disabled) modelUpdateStatus.textContent = "";
		deferredDialog = undefined;
		if (sheetMode === "session") closeLocal();
		return;
	}
	if (deferredDialog === dialog.id) return;
	const sig = JSON.stringify([dialog.choices, dialog.text, dialog.canDefer]);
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
	byId("defer-dialog").hidden = !dialog.canDefer;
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
	closeCompletions();
});
document.addEventListener("compositionend", (event) => {
	composing = false;
	if (sheet.contains(event.target)) event.target.dispatchEvent(new Event("input"));
	if (event.target === editor) scheduleCompletion();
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
		details.append(el("summary", "", message.role === "tool" ? "结果 · " + message.title : message.title));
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
			details.append(el("summary", "", block.type === "tool" ? "调用 · " + block.name : "思考"), el("pre", "", block.text));
			content.append(details);
		}
	}
	row.append(body);
	return row;
}
const transcript = byId("messages");
let drawn = [];
let activity;
let streamingNode;
let streamingSignature;
function recordActivity(message) {
	if (!activity) {
		const details = el("details", "turn-activity");
		const body = el("div", "activity-body");
		const pending = [];
		const draw = () => {
			if (details.open) for (const item of pending.splice(0)) body.append(renderMessage(item));
		};
		details.append(el("summary", "", "工作记录"), body);
		details.addEventListener("toggle", draw);
		transcript.append(details);
		activity = { pending, draw };
	}
	activity.pending.push(message);
	activity.draw();
}

function publicBlock(block) {
	return block.type === "image" || (block.type === "text" && block.text.trim());
}

function appendHistory(message) {
	if (message.role === "tool") return recordActivity(message);
	if (message.role !== "assistant") {
		activity = undefined;
		transcript.append(renderMessage(message));
		return;
	}
	let visible = [];
	const flush = () => {
		if (!visible.length) return;
		activity = undefined;
		transcript.append(renderMessage({ ...message, blocks: visible }));
		visible = [];
	};
	for (const block of message.blocks) {
		if (block.type === "thinking" || block.type === "tool") {
			flush();
			recordActivity({ ...message, blocks: [block] });
		} else if (publicBlock(block)) {
			visible.push(block);
		}
	}
	flush();
}

function paintRunningTools(tools) {
	const list = byId("running-tools");
	const rows = new Map([...list.children].map((row) => [row.dataset.id, row]));
	for (const tool of tools) {
		let row = rows.get(tool.id);
		if (!row) {
			row = el("details", "running-tool tool-output");
			row.dataset.id = tool.id;
			row.append(el("summary"), el("pre"));
			list.append(row);
		}
		rows.delete(tool.id);
		const label = "正在运行 " + tool.name + (tool.target ? " · " + tool.target : "");
		if (row.firstChild.textContent !== label) row.firstChild.textContent = label;
		const output = tool.progress || "等待工具输出…";
		if (row.lastChild.textContent !== output) row.lastChild.textContent = output;
	}
	for (const row of rows.values()) row.remove();
}

function paintTranscript() {
	const live = state.streaming;
	const empty = !messages.length && !live && !state.working;
	const atBottom = nearBottom() || byId("hero").hidden === false;
	byId("hero").hidden = !empty;
	transcript.hidden = empty;
	scroller.classList.toggle("transcript", !empty);
	byId("main").classList.toggle("new-session-view", empty);
	byId("options").hidden = empty;
	if (messages !== drawn) {
		streamingNode?.remove();
		streamingNode = undefined;
		streamingSignature = undefined;
		if (drawn.length > messages.length || !drawn.every((item, index) => item === messages[index])) {
			transcript.replaceChildren();
			activity = undefined;
			drawn = [];
		}
		for (const item of messages.slice(drawn.length)) appendHistory(item);
		drawn = messages;
	}
	const blocks = live?.blocks.filter(publicBlock);
	const sig = blocks?.length ? JSON.stringify(blocks) : undefined;
	if (sig !== streamingSignature) {
		streamingNode?.remove();
		streamingNode = sig && renderMessage({ ...live, blocks });
		if (streamingNode) transcript.append(streamingNode);
		streamingSignature = sig;
	}
	paintRunningTools(state.runningTools);
	byId("run-status").hidden = !state.working && !state.runningTools.length;
	byId("run-status").querySelector(".working-status").hidden = !state.working;
	if (atBottom && !empty) scroller.scrollTop = scroller.scrollHeight;
}
let usagePoll;
function paintSubscriptionUsage(report, provider) {
	const body = byId("subscription-windows");
	body.replaceChildren();
	if (report.status === "ready") {
		for (const [name, value] of [
			["5 小时额度", report.fiveHour],
			["周额度", report.weekly],
		]) {
			const row = el("div");
			const label = el("div", "quota-label", name);
			label.append(el("span", "", value === undefined ? "未提供" : `已用 ${value}%`));
			row.append(label);
			if (value !== undefined) {
				const bar = el("progress", "quota-track");
				bar.max = 100;
				bar.value = value;
				bar.setAttribute("aria-label", name + "已用");
				row.append(bar);
			}
			body.append(row);
		}
		return;
	}
	const needsLogin = report.status === "connect";
	const message = needsLogin ? "用当前订阅的 ChatGPT 账号登录即可同步。" : "用量暂时无法同步，将自动重试。";
	body.append(el("p", "muted", message));
	if (needsLogin || provider === "openai") {
		const connect = () => provider === "openai" ? action("connectUsage") : command("/login openai-codex");
		body.append(button(needsLogin ? "连接用量查询" : "重新连接", connect, "quota-connect"));
	}
}
function syncSubscriptionUsage() {
	const provider = state?.subscriptionProvider;
	const section = byId("subscription-usage");
	section.hidden = !provider;
	const visible =
		provider && token && !document.hidden && !panels.hidden && !state.dialog &&
		byId("status-drawer").dataset.open === "true";
	if (visible && usagePoll?.session === state.id && usagePoll.provider === provider) return;
	clearTimeout(usagePoll?.timer);
	usagePoll = undefined;
	if (!visible) return;
	const poll = { session: state.id, provider };
	usagePoll = poll;
	byId("subscription-windows").replaceChildren(el("p", "muted", "正在同步…"));
	async function refresh() {
		const report = await action("subscriptionUsage", {}, poll.session).catch(() => ({ status: "unavailable" }));
		if (usagePoll !== poll) return;
		paintSubscriptionUsage(report, provider);
		poll.timer = setTimeout(refresh, 60_000);
	}
	void refresh();
}
document.addEventListener("visibilitychange", syncSubscriptionUsage);

function nameForm(container, label, value, placeholder, save) {
	const form = el("form", "name-form");
	const input = el("input", "input");
	input.setAttribute("aria-label", label);
	input.value = value;
	input.placeholder = placeholder;
	input.required = !placeholder;
	const confirm = el("button", "button", "保存");
	form.append(input, confirm);
	form.onsubmit = (event) => {
		event.preventDefault();
		if (confirm.disabled || (input.required && !input.value.trim())) return;
		confirm.disabled = true;
		run(async () => {
			try {
				await save(input.value.trim());
			} finally {
				confirm.disabled = false;
			}
		});
	};
	container.append(form);
	input.focus();
	input.select();
}

function manageProject(cwd, name) {
	const id = state.id;
	layoutSheet("manage-project", "项目操作");
	sheetBody.append(el("p", "muted small", cwd));
	const folder = cwd.split(/[\\/]/).filter(Boolean).pop() || cwd;
	nameForm(sheetBody, "项目名称", name, folder, async (value) => {
		await action("renameProject", { value, cwd }, id);
		if (state.id === id) closeLocal();
	});
	function confirmProject(deleting) {
		const label = deleting ? "删除项目" : "归档项目";
		layoutSheet("confirm-project", label);
		sheetBody.append(
			el("p", "", deleting
				? `从侧栏移除「${name}」，并彻底删除该项目的所有会话（含已归档会话）及其独占的上传附件？此操作无法撤销。项目文件会保留，单独授予此目录的信任会撤销。`
				: `归档「${name}」的所有会话？之后可在此项目的「设置 → 已归档会话」中恢复。`),
			button("取消", () => manageProject(cwd, name)),
			button(deleting ? "彻底删除" : "确认归档", async () => {
				await flushDraft(id);
				await action(deleting ? "deleteProject" : "archiveProject", { value: cwd }, id);
				if (sheetMode === "confirm-project") closeLocal();
			}),
		);
		sheetBody.querySelector("button").focus();
	}
	sheetBody.append(
		button("归档项目", () => confirmProject(false)),
		button("删除项目", () => confirmProject(true)),
	);
}

function renameCurrentSession() {
	const { id, name, file } = state;
	layoutSheet("rename-session", "重命名会话");
	nameForm(sheetBody, "会话名称", name, "", async (next) => {
		await action("renameSession", { value: file || "", name: next }, id);
		if (state.id === id) closeLocal();
	});
}

function manageSession(file, title, archivePane, id = state.id) {
	const show = (mode, heading) => {
		if (!archivePane) {
			layoutSheet(mode, heading);
			return sheetBody;
		}
		archivePane.onkeydown = null;
		archivePane.replaceChildren(button("‹ 已归档会话", () => archives(archivePane), "button"), el("h3", "", heading));
		return archivePane;
	};
	const body = show("manage-session", title);
	const done = async () => {
		if (id !== state.id) return;
		if (archivePane?.isConnected) await archives(archivePane);
		else if (!archivePane) closeLocal();
	};
	const change = async (type) => {
		await flushDraft();
		await action(type, { value: file }, id);
		await done();
	};
	body.append(
		button("重命名会话", () => {
			const container = show("rename-session", "重命名会话");
			nameForm(container, "会话名称", title, "", async (name) => {
				await action("renameSession", { value: file, name }, id);
				await done();
			});
		}),
		button(archivePane ? "取消归档" : "归档会话", () => change(archivePane ? "restore" : "archive")),
		button("彻底删除会话…", () => {
			const container = show("delete-session", "彻底删除会话？");
			container.append(
				el("p", "", "“" + title + "”及其独占的附件将被永久删除。"),
				button("取消", () => manageSession(file, title, archivePane, id)),
				button("彻底删除", () => change("deleteSession")),
			);
			container.querySelector("button").focus();
		}),
	);
	body.querySelector("button").focus();
}
async function archives(container) {
	const id = state.id;
	const loading = el("p", "muted", "正在读取…");
	container.replaceChildren(loading);
	const rows = await action("archives", {}, id);
	if (state.id !== id || !loading.isConnected) return;
	loading.remove();
	searchList(container, rows.map((item) => ({
		label: item.label,
		run: () => manageSession(item.value, item.label, container, id),
	})), "查找归档会话", "当前项目没有已归档会话");
}

const collapsedProjects = new Set();
const statusLabels = { working: "正在运行", done: "已完成", blocked: "需要你处理", error: "运行出错" };
let focusQueue = Promise.resolve();
function navigate(change) {
	const selected = focusQueue.then(change);
	focusQueue = selected.catch(() => {});
	return selected;
}
function selectSession(item, source) {
	return navigate(async () => {
		await flushDraft(source);
		await action(item.id ? "focusSession" : "resume", { value: item.id || item.file }, source);
	});
}
function sessionRow(item) {
	const id = state.id;
	const current = item.id === id;
	const row = el("div", "session-row");
	const open = button("", async () => {
		await selectSession(item, id);
		if (state.id === item.id) {
			deferredDialog = undefined;
			if (state.dialog) paintDialog(state.dialog);
			else editor.focus();
		}
	}, "nav-link");
	if (current) open.setAttribute("aria-current", "page");
	open.append(el("span", "sidebar-label", item.label));
	open.title = item.label;
	if (statusLabels[item.status]) {
		const badge = el("span", "session-status " + item.status);
		badge.title = statusLabels[item.status];
		badge.setAttribute("role", "img");
		badge.setAttribute("aria-label", badge.title);
		if (item.status === "done") badge.append(icon("check"));
		if (item.status === "blocked" || item.status === "error") badge.textContent = "!";
		open.append(badge);
	}
	row.append(open);
	if (item.saved || current) {
		const more = button("⋯", () => item.saved ? manageSession(item.file, item.label, undefined, id) : renameCurrentSession(), "session-more");
		more.setAttribute("aria-label", item.label + " · 会话操作");
		more.title = "会话操作";
		row.append(more);
	}
	return row;
}

function projectGroup(project, index) {
	const id = state.id;
	const group = el("section", "sidebar-project");
	group.setAttribute("aria-label", project.name);
	const header = el("div", "session-row project-row");
	const list = el("div", "project-sessions");
	list.id = "project-sessions-" + index;
	list.hidden = collapsedProjects.has(project.cwd);
	const toggle = button("", () => {
		list.hidden = !list.hidden;
		if (list.hidden) collapsedProjects.add(project.cwd);
		else collapsedProjects.delete(project.cwd);
		toggle.setAttribute("aria-expanded", String(!list.hidden));
	}, "project-toggle");
	toggle.append(icon("chevron"));
	toggle.setAttribute("aria-label", project.name + " · 展开或收起会话");
	toggle.setAttribute("aria-expanded", String(!list.hidden));
	toggle.setAttribute("aria-controls", list.id);
	const select = button("", async () => {
		collapsedProjects.delete(project.cwd);
		list.hidden = false;
		toggle.setAttribute("aria-expanded", "true");
		const first = project.sessions[0];
		if (first) await selectSession(first, id);
		else await navigate(async () => {
			await flushDraft(id);
			await action("project", { value: project.cwd }, id);
		});
	}, "nav-link group-row");
	select.append(icon("folder"), el("span", "sidebar-label", project.name));
	select.title = project.cwd;
	const more = button("⋯", () => manageProject(project.cwd, project.name), "session-more");
	more.setAttribute("aria-label", project.name + " · 项目操作");
	more.title = "项目操作";
	header.append(toggle, select, more);
	list.append(...project.sessions.map(sessionRow));
	group.append(header, list);
	return group;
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
	const changedProject = state?.cwd !== frame.cwd;
	state = frame;
	if (switched) {
		closeCompletions();
		byId("delivery-mode").value = "followUp";
		closeChanges();
		closeLocal();
		historyKey = undefined;
		messages = [];
		deferredDialog = undefined;
		lastNotice = undefined;
		dismissNotice();
		previousSessions = undefined;
	}
	localStorage.setItem(tokenKey, token);
	byId("connect").hidden = true;
	app.hidden = false;
	byId("offline").textContent = "";
	syncSubscriptionUsage();
	if (!frame.id) {
		if (!frame.dialog) byId("offline").textContent = "正在打开项目…";
		paintDialog(frame.dialog);
		return;
	}
	const title = frame.name || "新会话";
	document.title = (title === "新会话" ? frame.projectName ?? title : title) + " · StellarRealm";
	byId("title").textContent = title;
	for (const label of [byId("cwd"), document.querySelector(".title-cwd")]) {
		label.textContent = frame.cwd ?? "当前无工作目录";
		label.title = frame.cwd ?? "";
	}
	if (changedProject) {
		const selected = frame.projects.find((item) => item.cwd === frame.cwd || item.sessions.some((row) => row.id === frame.id));
		if (selected) collapsedProjects.delete(selected.cwd);
	}
	const sidebarKey = JSON.stringify([frame.id, frame.projects]);
	if (previousSessions !== sidebarKey) {
		previousSessions = sidebarKey;
		byId("projects").replaceChildren(...frame.projects.map(projectGroup));
	}
	const composer = composerFor(frame.id);
	if ((switched || (!composer.draft && !composer.edits && !composer.sending && version > composer.acknowledged)) && editor.value !== frame.draft) {
		editor.value = frame.draft;
		closeCompletions();
	}
	if (!frame.canQueue) byId("delivery-mode").value = "followUp";
	byId("delivery-mode").hidden = !frame.canQueue;
	paintDeliveryMode();
	byId("stop").hidden = !frame.busy;
	byId("login").hidden = !frame.needsLogin;
	byId("queued").hidden = !frame.queued.length;
	byId("queued").textContent = frame.queued.map((item) => item.mode + " · " + item.text).join("\n");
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
		notify(frame.notice.text, frame.notice.createdAt);
	}
}

async function display() {
	while (token) {
		try {
			const res = await fetch("/state", {
				headers: { ...tabHeaders(), ...(version !== undefined ? { "If-None-Match": '"' + version + '"' } : {}) },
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
	syncSubscriptionUsage();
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
		syncSubscriptionUsage();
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
		changes: () => changes(),
		commands: commandMenu,
		options: optionsMenu,
	};
	run(actions[node.dataset.action]);
});
function paintDeliveryMode() {
	const toggle = byId("delivery-mode");
	const steer = toggle.value === "steer";
	toggle.textContent = steer ? "引导" : "排队";
	toggle.setAttribute("aria-pressed", String(steer));
	toggle.title = steer ? "点击切换为排队" : "点击切换为引导";
	editor.placeholder = state.canQueue ? (steer ? "引导当前任务…" : "排队发送下一条消息…") : "给 StellarRealm 发消息…";
	const label = state.canQueue ? (steer ? "引导当前任务" : "排队发送") : "发送";
	byId("send").title = label;
	byId("send").setAttribute("aria-label", label);
}
byId("delivery-mode").onclick = (event) => {
	const toggle = event.currentTarget;
	toggle.value = toggle.value === "steer" ? "followUp" : "steer";
	paintDeliveryMode();
	editor.focus();
};

function submit(forceQueue = false) {
	const id = state?.id;
	const send = () => submitEditor(id, forceQueue);
	if (state?.isDraft && !editor.value.trimStart().startsWith("/")) return navigate(send);
	return send();
}
async function submitEditor(id, forceQueue) {
	const steer = !forceQueue && state?.canQueue && byId("delivery-mode").value === "steer";
	const composer = composerFor(id);
	await composer.uploads;
	if (!id || state.id !== id || !state.ready || state.dialog || composer.sending) return;
	const attachments = state.attachments.map((item) => item.id);
	const text = editor.value;
	if (!text.trim() && !attachments.length) return;
	composer.sending = true;
	clearTimeout(composer.timer);
	composer.draft = undefined;
	editor.value = "";
	sizeEditor();
	closeCompletions();
	try {
		await composer.writes;
		await sendEditorAction(steer ? "steer" : "submit", text, id, attachments);
		if (id === state.id) {
			byId("delivery-mode").value = "followUp";
			paintDeliveryMode();
			if (attachments.length) {
				state.attachments = state.attachments.filter((item) => !attachments.includes(item.id));
				paintAttachments(state.attachments, id);
			}
			composer.acknowledged = Math.max(composer.acknowledged, version);
		}
	} catch (error) {
		if (id === state.id && !editor.value) {
			editor.value = text;
			sizeEditor();
		}
		throw error;
	} finally {
		composer.sending = false;
		sizeEditor();
	}
}
byId("composer").onsubmit = (event) => {
	event.preventDefault();
	run(submit);
};
byId("stop").onclick = () => run(() => action("stop"));
const completions = byId("completions");
const mentionAtCaret = /(?:^|[\s=("'\x60\[{<，．：；！？（）［］｛｝“”‘’…—。、「」『』《》【】]|\p{Script=Han})(@(?:"[^"\r\n]*|[^\s"，．：；！？（）［］｛｝“”‘’…—。、「」『』《》【】]*))$/u;
let completionTimer;
let completionRequest;
let selectedCompletion = -1;
function closeCompletions() {
	clearTimeout(completionTimer);
	completionRequest?.controller.abort();
	completionRequest = undefined;
	selectedCompletion = -1;
	completions.replaceChildren();
	completions.hidden = true;
	editor.setAttribute("aria-expanded", "false");
	editor.removeAttribute("aria-activedescendant");
}
function selectCompletion(index) {
	const options = completions.querySelectorAll('[role="option"]');
	if (!options.length) return;
	selectedCompletion = (index + options.length) % options.length;
	for (const [i, option] of options.entries()) option.setAttribute("aria-selected", String(i === selectedCompletion));
	const option = options[selectedCompletion];
	editor.setAttribute("aria-activedescendant", option.id);
	option.scrollIntoView({ block: "nearest" });
}
function completionIsCurrent(request) {
	return completionRequest === request && state?.id === request.id && !state.dialog && document.activeElement === editor &&
		editor.value === request.source && editor.selectionStart === request.pos && editor.selectionEnd === request.pos;
}
async function showCompletions(request) {
	if (!completionIsCurrent(request)) return;
	const { source, pos, start, end, automatic } = request;
	let items;
	try {
		items = await action(
			"complete", { value: source.slice(start, end), cursor: pos - start }, request.id, undefined,
			request.controller.signal,
		);
	} catch (error) {
		if (completionIsCurrent(request)) throw error;
		return;
	}
	if (!completionIsCurrent(request)) return;
	if (!items.length && !automatic) return closeCompletions();
	for (const [i, item] of items.entries()) {
		const option = button("", () => {
			if (!completionIsCurrent(request)) return;
			const replaceEnd = item.text.endsWith(" ") && source[end] === " " ? end + 1 : end;
			editor.setRangeText(item.text, start, replaceEnd, "end");
			const caret = start + item.cursor;
			editor.setSelectionRange(caret, caret);
			closeCompletions();
			editor.dispatchEvent(new Event("input"));
		}, "completion-option");
		option.setAttribute("role", "option");
		option.id = "completion-" + i;
		option.tabIndex = -1;
		option.append(el("span", "", item.label));
		if (item.description && item.description !== item.label) option.append(el("small", "muted", item.description));
		completions.append(option);
	}
	if (!items.length) completions.append(el("p", "completion-empty muted", "没有匹配的文件"));
	completions.hidden = false;
	editor.setAttribute("aria-expanded", "true");
	selectCompletion(0);
}
function scheduleCompletion(automatic = true) {
	if (composing || !state?.id || state.dialog || document.activeElement !== editor || editor.selectionStart !== editor.selectionEnd)
		return closeCompletions();
	const pos = editor.selectionStart;
	const source = editor.value;
	if (automatic && completionRequest?.source === source && completionRequest.pos === pos) return;
	closeCompletions();
	const mention = mentionAtCaret.exec(source.slice(0, pos));
	if (!mention && automatic) return;
	const start = mention ? pos - mention[1].length : 0;
	const end = mention ? pos + Number(mention[1].startsWith('@"') && source[pos] === '"') : source.length;
	const request = { id: state.id, source, pos, start, end, automatic, controller: new AbortController() };
	completionRequest = request;
	completionTimer = setTimeout(() => run(() => showCompletions(request)), automatic ? 70 : 0);
}
// Keep the caret in the draft while choosing with the mouse or navigating with the keyboard.
completions.onmousedown = (event) => event.preventDefault();
editor.onclick = () => scheduleCompletion();
editor.onkeyup = (event) => {
	if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) scheduleCompletion();
};
editor.onkeydown = (event) => {
	if (event.isComposing || composing) return;
	if (completionRequest && event.key === "Escape") {
		event.preventDefault();
		closeCompletions();
		return;
	}
	if (selectedCompletion >= 0 && !event.shiftKey) {
		if (event.key === "ArrowUp" || event.key === "ArrowDown") {
			event.preventDefault();
			selectCompletion(selectedCompletion + (event.key === "ArrowDown" ? 1 : -1));
			return;
		}
		if (event.key === "Enter" || event.key === "Tab") {
			event.preventDefault();
			completions.children[selectedCompletion].click();
			return;
		}
	}
	if (event.key === "Enter" && !event.shiftKey) {
		event.preventDefault();
		run(() => submit(event.altKey));
	}
	if (event.key === "Escape" && state?.busy) run(() => action("stop"));
	if (event.key === "Tab" && !event.shiftKey && editor.value) {
		event.preventDefault();
		scheduleCompletion(false);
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
	const composer = composerFor(id);
	composer.uploads = composer.uploads.then(() => fn(id)).catch((error) => notify(error.message));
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
