import { ProcessTerminal, type ProgramStatus, stripTerminalSequences, type Terminal } from "@earendil-works/pi-tui";
import type { PreparedSession } from "../../core/agent-session-runtime.ts";
import { killTrackedDetachedChildren } from "../../utils/shell.ts";
import { type InteractiveLocale, withInteractiveLocale } from "../../utils/ui-text.ts";
import type { WebView } from "./server.ts";
import type { WebSessionView } from "./session-view.ts";
import { WebSessionWorkspace } from "./session-workspace.ts";
import type { WebAttachment } from "./workspace.ts";

export function dialogText(lines: readonly string[]): string {
	return lines
		.map((line) => stripTerminalSequences(line).trimEnd())
		.join("\n")
		.trim();
}

export interface WebDraft {
	id: string;
	cwd: string;
	open: PreparedSession;
	text(): string;
	setText(value: string): void;
	foreground(active: boolean): void;
}

/** One input handler and one renderer, also while a startup dialog owns the terminal. */
export class WebTerminal implements Terminal {
	private readonly physical?: Terminal;
	readonly root: WebTerminal;
	readonly workspace: WebSessionWorkspace;
	private input?: (data: string) => void;
	private opened?: Promise<WebView>;
	readonly locale: InteractiveLocale;
	session?: WebSessionView;
	needsTrustCheck = false;
	draft?: WebDraft;
	readonly attachments = new Map<string, WebAttachment>();
	frame?: Terminal["present"];
	status: ProgramStatus = { state: "idle" };
	private completionSeen = false;

	constructor(local = Boolean(process.stdin.isTTY && process.stdout.isTTY), parent?: WebTerminal) {
		this.root = parent?.root ?? this;
		this.workspace = parent?.workspace ?? new WebSessionWorkspace(this);
		this.locale = parent?.locale ?? {};
		this.physical = local ? new ProcessTerminal() : undefined;
	}

	private get local(): Terminal | undefined {
		return this.workspace.active === this ? this.root.physical : undefined;
	}

	get hasLocalTerminal(): boolean {
		return !!this.local;
	}

	get cwd(): string | undefined {
		return this.session?.manager().getCwd() ?? this.draft?.cwd;
	}

	get present(): Terminal["present"] {
		return this.workspace.active === this ? this.root.frame : undefined;
	}

	async open(port: number, desktop = false): Promise<string> {
		if (this !== this.root) return this.root.open(port, desktop);
		this.opened ??= import("./server.ts")
			.then(async ({ serveWebTerminal }) => {
				const { messages } = await import("./zh-cn.ts");
				const view = await serveWebTerminal(this, port, desktop ? () => void this.shutdownDesktop() : undefined);
				this.locale.messages = messages;
				return view;
			})
			.catch((error: unknown) => {
				this.opened = undefined;
				throw error;
			});
		return (await this.opened).url;
	}

	private async shutdownDesktop(): Promise<void> {
		const exit = () => {
			killTrackedDetachedChildren();
			process.exit(0);
		};
		// Startup dialogs and unresponsive extensions must not strand a hidden desktop process.
		setTimeout(exit, 8000).unref();
		try {
			await this.workspace.source(this.workspace.active)?.shutdown();
		} finally {
			exit();
		}
	}

	async close(): Promise<void> {
		const view = await this.opened;
		if (view) await view.close();
		this.opened = undefined;
	}

	async waitForBrowser(): Promise<void> {
		await (await this.opened)?.firstState;
	}

	start(input: (data: string) => void, resized: () => void): void {
		// Terminal and HTTP events can originate outside the async context that created this session.
		this.input = (data) => withInteractiveLocale(this.locale, () => input(data));
		this.local?.start(this.input, () => withInteractiveLocale(this.locale, resized));
	}
	stop(): void {
		this.input = undefined;
		this.local?.stop();
	}
	receive(keys: readonly string[]): boolean {
		if (!this.input) return false;
		for (const key of keys) this.input?.(key);
		return true;
	}
	get columns(): number {
		return this.local?.columns ?? 110;
	}
	get rows(): number {
		return this.local?.rows ?? 34;
	}
	get kittyProtocolActive(): boolean {
		return this.local?.kittyProtocolActive ?? false;
	}
	write(data: string): void {
		this.local?.write(data);
	}
	restoreOnExit(before: string, after: string): void {
		this.local?.restoreOnExit?.(before, after);
	}
	async drainInput(maxMs?: number, idleMs?: number): Promise<void> {
		await this.local?.drainInput?.(maxMs, idleMs);
	}
	moveBy(lines: number): void {
		this.local?.moveBy(lines);
	}
	hideCursor(): void {
		this.local?.hideCursor();
	}
	showCursor(): void {
		this.local?.showCursor();
	}
	clearLine(): void {
		this.local?.clearLine();
	}
	clearFromCursor(): void {
		this.local?.clearFromCursor();
	}
	clearScreen(): void {
		this.local?.clearScreen();
	}
	setTitle(title: string): void {
		this.local?.setTitle(title);
	}
	setProgress(active: boolean): void {
		this.local?.setProgress(active);
	}
	setProgramStatus(status: Parameters<Terminal["setProgramStatus"]>[0]): void {
		if (status.state === "working" || status.state === "idle" || status.state === "clear")
			this.completionSeen = false;
		this.status = status;
		this.local?.setProgramStatus(status);
		this.workspace.changed?.();
	}

	get sidebarStatus() {
		return this.status.state === "clear" || (this.status.state === "done" && this.completionSeen)
			? "idle"
			: this.status.state;
	}

	acknowledgeCompletion(): boolean {
		if (this.status.state !== "done" || this.completionSeen) return false;
		this.completionSeen = true;
		return true;
	}
}
