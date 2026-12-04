import type { AgentMessage } from "@earendil-works/pi-agent-core";
import { contentText } from "@earendil-works/pi-ai";
import {
	type Component,
	type Focusable,
	getKeybindings,
	isKeyRelease,
	replaceControlCharacters,
	type SelectItem,
	SelectList,
	type StackEntry,
	stripTerminalSequences,
	type TUI,
	truncateToWidth,
} from "@earendil-works/pi-tui";
import { SessionManager } from "../../../core/session-manager.ts";
import { shortSessionTitle } from "../../../utils/session-title.ts";
import { getSelectListTheme, theme } from "../theme/theme.ts";
import { keyDisplayText } from "./keybinding-hints.ts";
import { getSessionPathKey } from "./session-selector.ts";

const SIDEBAR_WIDTH = 32;
const MIN_CHAT_WIDTH = 64;

function displayTitle(text: string): string {
	return truncateToWidth(replaceControlCharacters(stripTerminalSequences(text)).trim(), SIDEBAR_WIDTH - 7, "…");
}

interface SessionActivity {
	hasMessages: boolean;
	firstMessage: string;
	modified: number;
}

function recordActivity(activity: SessionActivity, message: AgentMessage, fallbackTime?: string): void {
	if (message.role !== "user" && message.role !== "assistant") return;
	activity.hasMessages = true;
	const time = message.timestamp ?? Date.parse(fallbackTime ?? "");
	if (time > activity.modified) activity.modified = time;
	if (message.role === "user" && !activity.firstMessage) {
		const text = contentText(message.content);
		activity.firstMessage = text.trim() ? shortSessionTitle(text) : "图片";
	}
}

interface SidebarOptions {
	ui: TUI;
	focusEditor: () => void;
	resume: (path: string) => Promise<{ cancelled: boolean }>;
}

export class SessionSidebar implements Component, Focusable {
	focused = false;
	readonly capturesViewportInput = true;
	private readonly options: SidebarOptions;
	private manager: SessionManager;
	private collapsed = false;
	private visible = false;
	private switching = false;
	private load?: AbortController;
	private needsLoad = true;
	private error?: string;
	private activity?: SessionActivity;
	private saved: (SelectItem & { modified: number })[] = [];
	private list?: SelectList;
	private pageSize = 0;

	constructor(manager: SessionManager, options: SidebarOptions) {
		this.manager = manager;
		this.options = options;
	}

	/** Full-height sibling of the chat viewport. Visibility is reevaluated on terminal resize. */
	layoutEntry(): StackEntry {
		return {
			component: this,
			basis: SIDEBAR_WIDTH,
			shrink: 0,
			visible: ({ width }) => {
				const visible = !this.collapsed && width >= SIDEBAR_WIDTH + MIN_CHAT_WIDTH;
				if (!visible && this.focused) this.options.focusEditor();
				if (!visible && this.visible) this.hide();
				this.visible = visible;
				return visible;
			},
		};
	}

	hide(): void {
		this.visible = false;
		this.load?.abort();
		this.load = undefined;
		this.needsLoad = true;
	}

	setSession(manager: SessionManager): void {
		if (this.manager === manager) return;
		this.manager = manager;
		this.activity = undefined;
		this.saved = [];
		this.list = undefined;
		this.refresh();
	}

	refresh(): void {
		this.load?.abort();
		this.load = undefined;
		this.needsLoad = true;
		this.error = undefined;
		this.options.ui.requestRender();
	}

	updateCurrent(message?: AgentMessage): void {
		if (!this.activity) return;
		if (message) recordActivity(this.activity, message);
		if (this.visible) this.rebuildList();
	}

	private async loadSessions(signal: AbortSignal): Promise<void> {
		if (signal.aborted) return;
		const manager = this.manager;
		try {
			const sessions = await SessionManager.list(manager.getCwd(), manager.getSessionDir(), undefined, signal);
			if (signal.aborted) return;
			const currentFile = manager.getSessionFile();
			const currentKey = currentFile && getSessionPathKey(currentFile);
			const currentId = manager.getSessionId();
			this.saved = sessions
				.filter((session) => session.id !== currentId || getSessionPathKey(session.path) !== currentKey)
				.map((session) => ({
					value: session.path,
					label:
						session.name ?? (session.messageCount === 0 ? "暂无消息" : shortSessionTitle(session.firstMessage)),
					modified: session.modified.getTime(),
				}));
			this.error = undefined;
		} catch (error) {
			if (signal.aborted) return;
			this.error = `读取会话失败（${error instanceof Error ? error.message : String(error)}）`;
		}
		this.load = undefined;
		this.rebuildList();
		this.options.ui.requestRender();
	}

	private rebuildList(): void {
		const currentPath = this.manager.getSessionFile() ?? "";
		const title = displayTitle(this.getCurrentTitle());
		const modified = this.activity?.modified || Date.parse(this.manager.getHeader()?.timestamp ?? "");
		const items: SelectItem[] = this.saved.map((item) => ({
			value: item.value,
			label: `  ${displayTitle(item.label)}`,
		}));
		const insertion = this.saved.findIndex((item) => item.modified <= modified);
		const currentIndex = insertion < 0 ? items.length : insertion;
		items.splice(currentIndex, 0, { value: currentPath, label: `● ${title}` });
		const previous = this.focused ? this.list?.getSelectedItem()?.value : undefined;
		this.pageSize = Math.max(1, this.options.ui.terminal.rows - 3); // header, scroll count, and footer
		this.list = new SelectList(items, this.pageSize, getSelectListTheme());
		const selected = previous === undefined ? -1 : items.findIndex((item) => item.value === previous);
		this.list.setSelectedIndex(selected < 0 ? currentIndex : selected);
		this.list.onSelect = (item) => void this.select(item.value);
	}

	getCurrentActivity(): Readonly<SessionActivity> {
		if (!this.activity) {
			this.activity = { hasMessages: false, firstMessage: "", modified: 0 };
			for (const entry of this.manager.getEntries()) {
				if (entry.type === "message") recordActivity(this.activity, entry.message, entry.timestamp);
			}
		}
		return this.activity;
	}

	getCurrentTitle(): string {
		const activity = this.getCurrentActivity();
		return stripTerminalSequences(this.manager.getSessionName() ?? "") || activity.firstMessage || "新会话";
	}

	private async select(path: string): Promise<void> {
		if (this.switching) return;
		this.switching = true;
		try {
			if (path && path !== this.manager.getSessionFile()) await this.options.resume(path);
		} catch (error) {
			this.error = `打开会话失败（${error instanceof Error ? error.message : String(error)}）`;
		} finally {
			this.switching = false;
			if (this.focused) this.options.focusEditor();
			this.options.ui.requestRender();
		}
	}

	/** Called only while the editor or the sidebar owns keyboard focus. */
	handleShortcut(data: string): boolean {
		const { ui, focusEditor } = this.options;
		if (ui.terminal.columns < SIDEBAR_WIDTH + MIN_CHAT_WIDTH) {
			if (this.focused) focusEditor();
			return false;
		}
		const keys = getKeybindings();
		const toggle = keys.matches(data, "app.session.toggleSidebar");
		if (!toggle && !keys.matches(data, "app.session.focusSidebar")) return false;
		if (isKeyRelease(data)) return true;
		if (toggle) {
			this.collapsed = !this.collapsed;
			if (this.collapsed && this.focused) focusEditor();
		} else if (this.focused) {
			focusEditor();
		} else {
			this.collapsed = false;
			ui.setFocus(this);
			if (!this.load) this.refresh();
		}
		ui.requestRender();
		return true;
	}

	handleInput(data: string): void {
		if (getKeybindings().matches(data, "tui.select.cancel")) this.options.focusEditor();
		else this.list?.handleInput(data);
	}

	invalidate(): void {}

	private ensureLoaded(): void {
		if (this.needsLoad) {
			this.needsLoad = false;
			const controller = new AbortController();
			this.load = controller;
			// The renderer writes this frame before the project directory or its session files are read.
			queueMicrotask(() => void this.loadSessions(controller.signal));
		}
	}

	render(width: number): string[] {
		this.ensureLoaded();
		const height = this.options.ui.terminal.rows;
		if (this.list && this.pageSize !== Math.max(1, height - 3)) this.rebuildList();
		const lines = [theme.fg(this.focused ? "accent" : "text", theme.bold(" 项目会话"))];
		if (this.list) lines.push(...this.list.render(width - 1, this.focused));
		else lines.push(theme.fg("muted", " 正在读取会话…"));
		if (lines.length < height) {
			const focusKey = keyDisplayText("app.session.focusSidebar");
			const actions = this.focused
				? [
						[keyDisplayText("tui.select.confirm"), "打开"],
						[focusKey, "返回编辑"],
					]
				: [
						[focusKey, "选择会话"],
						[keyDisplayText("app.session.toggleSidebar"), "收起"],
					];
			const hint = actions
				.filter(([key]) => key)
				.map(([key, label]) => `${key} ${label}`)
				.join(" · ");
			lines[height - 1] = this.error
				? theme.fg("warning", replaceControlCharacters(this.error))
				: theme.fg("dim", ` ${hint}`);
		}
		const border = theme.fg("borderMuted", "│");
		return Array.from({ length: height }, (_, i) => truncateToWidth(lines[i] ?? "", width - 1, "…", true) + border);
	}
}
