"use strict";
const byId = (id) => document.getElementById(id);
const workspace = byId("workspace");
const status = byId("status");
const editor = byId("input");
const screen = byId("screen");
const viewport = byId("viewport");
const connect = byId("connect");
const cursor = byId("cursor");
const keyName = "sr-web-token";
let token = location.hash.slice(1) || localStorage.getItem(keyName);
history.replaceState(null, "", location.pathname);
let ready = false;
let mode, version;
let latestFrame;
let paintedHtml;
let cell = 9;
let rows, columns;
let pending = [];
let sending = false;
const focus = () => editor.focus({ preventScroll: true });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const headers = () => ({ Authorization: "Bearer " + token });
async function post(value) {
	const res = await fetch("/input", {
		method: "POST",
		headers: { ...headers(), "Content-Type": "application/json" },
		body: JSON.stringify(value),
	});
	if (!res.ok) throw new Error(res.status === 409 ? "StellarRealm 正在切换界面，请重试" : "输入未确认，请检查当前会话");
}
async function send(...keys) {
	if (!ready) return;
	pending.push(...keys);
	if (sending) return;
	sending = true;
	try {
		while (pending.length) await post({ keys: pending.splice(0, 128) });
	} catch (error) {
		pending = [];
		status.textContent = error.message;
	} finally {
		sending = false;
	}
}
async function resize() {
	if (!ready) return;
	const probe = document.createElement("span");
	probe.textContent = "0000000000";
	byId("terminal").append(probe);
	cell = probe.getBoundingClientRect().width / 10;
	probe.remove();
	const width = Math.min(500, Math.max(20, Math.floor((viewport.clientWidth - 40) / cell)));
	const height = Math.min(180, Math.max(5, Math.floor((viewport.clientHeight - 24) / 22)));
	if (width === columns && height === rows) return;
	await post({ columns: width, rows: height });
	columns = width;
	rows = height;
}
new ResizeObserver(() => resize().catch(() => {})).observe(viewport);
function paint() {
	if (!latestFrame || window.getSelection()?.toString()) return;
	const { html, cursor: position } = latestFrame;
	const atBottom = viewport.scrollHeight - viewport.scrollTop <= viewport.clientHeight + 4;
	// The server's ANSI renderer escapes all terminal text before it reaches this element.
	if (html !== paintedHtml) {
		screen.innerHTML = html;
		paintedHtml = html;
	}
	cursor.hidden = !position;
	if (position) {
		cursor.style.left = position.col + "ch";
		cursor.style.top = position.row * 22 + "px";
	}
	if (mode === "regular" && atBottom) viewport.scrollTop = viewport.scrollHeight;
}
document.addEventListener("selectionchange", paint);
async function display() {
	while (token) {
		try {
			const res = await fetch("/screen", { headers: { ...headers(), "If-None-Match": '"' + version + '"' } });
			if (res.status === 401) {
				localStorage.removeItem(keyName);
				token = null;
				break;
			}
			if (res.status === 304) continue;
			if (!res.ok) throw new Error();
			const frame = await res.json();
			version = frame.version;
			mode = frame.mode;
			latestFrame = frame;
			byId("title").textContent = frame.title;
			document.title = frame.title.startsWith("StellarRealm") ? frame.title : frame.title + " · StellarRealm";
			if (!ready) {
				localStorage.setItem(keyName, token);
				connect.hidden = true;
				workspace.hidden = false;
				ready = true;
				status.textContent = "已连接";
				focus();
				await resize();
			}
			paint();
			await pause(30);
		} catch {
			ready = false;
			version = undefined;
			columns = undefined;
			status.textContent = "连接中断，正在重连";
			await pause(1000);
		}
	}
	ready = false;
	workspace.hidden = true;
	connect.hidden = false;
	status.textContent = "等待会话链接";
	byId("link").focus();
}
connect.addEventListener("submit", (event) => {
	event.preventDefault();
	try {
		const url = new URL(byId("link").value.trim());
		if (url.origin !== location.origin || !url.hash) throw new Error();
		token = url.hash.slice(1);
		byId("link").value = "";
		version = undefined;
		connect.hidden = true;
		void display();
	} catch {
		status.textContent = "请使用当前端口的完整会话链接";
	}
});
// Keep pasted bytes for the sr editor to normalize. A literal end marker must stay inside the paste.
const paste = (text) => "\x1b[200~" + text.replaceAll("\x1b[201~", "[201~") + "\x1b[201~";
editor.addEventListener("paste", (event) => {
	event.preventDefault();
	const text = event.clipboardData.getData("text/plain");
	if (text) void send(paste(text));
	else if (event.clipboardData.files.length) void send("\x16"); // sr's native Ctrl+V reads the host clipboard.
});
function typed() {
	if (!editor.value) return;
	const text = editor.value;
	editor.value = "";
	void send(text);
}
editor.addEventListener("input", (event) => {
	if (!event.isComposing) typed();
});
editor.addEventListener("compositionend", () => setTimeout(typed, 0));
const special = { Enter: "\r", Escape: "\x1b", Backspace: "\x7f", Tab: "\t" };
const navigation = { ArrowUp: "A", ArrowDown: "B", ArrowRight: "C", ArrowLeft: "D", Home: "H", End: "F" };
const extended = {
	Insert: 2,
	Delete: 3,
	PageUp: 5,
	PageDown: 6,
	F5: 15,
	F6: 17,
	F7: 18,
	F8: 19,
	F9: 20,
	F10: 21,
	F11: 23,
	F12: 24,
};
editor.addEventListener("keydown", (event) => {
	if (event.isComposing || event.keyCode === 229) return;
	const k = event.key;
	if (
		(event.ctrlKey || event.metaKey) &&
		(k.toLowerCase() === "v" || (k.toLowerCase() === "c" && getSelection()?.toString()))
	)
		return;
	const mod =
		1 + Number(event.shiftKey) + 2 * Number(event.altKey) + 4 * Number(event.ctrlKey) + 8 * Number(event.metaKey);
	let seq;
	if (k in navigation) seq = "\x1b[" + (mod === 1 ? "" : "1;" + mod) + navigation[k];
	else if (k in extended) seq = "\x1b[" + extended[k] + (mod === 1 ? "" : ";" + mod) + "~";
	else if (/^F[1-4]$/.test(k)) seq = (mod === 1 ? "\x1bO" : "\x1b[1;" + mod) + "PQRS"[Number(k.slice(1)) - 1];
	else if (k === "Tab" && mod === 2) seq = "\x1b[Z";
	else if (k in special) seq = mod === 1 ? special[k] : "\x1b[" + special[k].charCodeAt(0) + ";" + mod + "u";
	else if (
		[...k].length === 1 &&
		(event.ctrlKey || event.altKey || event.metaKey) &&
		!event.getModifierState("AltGraph")
	) {
		seq = "\x1b[" + k.toLowerCase().codePointAt(0) + ";" + mod + "u";
	}
	if (seq) {
		event.preventDefault();
		void send(seq);
	}
});
function mouse(event, button, up) {
	const bounds = screen.getBoundingClientRect();
	const x = Math.floor((event.clientX - bounds.left) / cell) + 1;
	const y = Math.floor((event.clientY - bounds.top) / 22) + 1;
	if (x < 1 || y < 1) return;
	void send("\x1b[<" + button + ";" + x + ";" + y + (up ? "m" : "M"));
}
let pressed = false;
viewport.addEventListener("pointerdown", (e) => {
	if (e.target.closest("a") || e.shiftKey || e.button !== 0) return;
	focus();
	if (e.target.closest(".brand-icon")) {
		for (const half of screen.querySelectorAll(".brand-icon")) {
			half.animate([{ transform: "rotateY(0deg)" }, { transform: "rotateY(360deg)" }], { duration: 650, easing: "ease-in-out" });
		}
		return;
	}
	if (mode === "fullscreen") {
		e.preventDefault();
		pressed = true;
		viewport.setPointerCapture(e.pointerId);
		mouse(e, 0, false);
	}
});
viewport.addEventListener("pointermove", (e) => {
	if (pressed) mouse(e, 32, false);
});
viewport.addEventListener("pointerup", (e) => {
	if (pressed) {
		pressed = false;
		mouse(e, 0, true);
	}
});
viewport.addEventListener("pointercancel", () => {
	pressed = false;
});
viewport.addEventListener("click", (e) => {
	if (!e.target.closest("a") && !getSelection()?.toString()) focus();
});
viewport.addEventListener(
	"wheel",
	(e) => {
		if (mode === "fullscreen" && !e.ctrlKey && e.deltaY) {
			e.preventDefault();
			mouse(e, e.deltaY < 0 ? 64 : 65, false);
		}
	},
	{ passive: false },
);
void display();
