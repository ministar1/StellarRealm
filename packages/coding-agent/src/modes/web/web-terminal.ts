import { ProcessTerminal, type Terminal } from "@earendil-works/pi-tui";
import { type InteractiveLocale, withInteractiveLocale } from "../../utils/ui-text.ts";
import type { WebView } from "./server.ts";

/** One input handler and one renderer, also while a startup dialog owns the terminal. */
export class WebTerminal implements Terminal {
	private readonly local: Terminal | undefined;
	private input?: (data: string) => void;
	private resized?: () => void;
	private width = 110;
	private height = 34;
	private opened?: Promise<WebView>;
	title = "StellarRealm";
	readonly locale: InteractiveLocale = {};
	present?: Terminal["present"];

	constructor(local = Boolean(process.stdin.isTTY && process.stdout.isTTY)) {
		this.local = local ? new ProcessTerminal() : undefined;
	}

	async open(port: number): Promise<string> {
		this.opened ??= import("./server.ts")
			.then(async ({ serveWebTerminal }) => {
				const { messages } = await import("./zh-cn.ts");
				const view = await serveWebTerminal(this, port);
				this.locale.messages = messages;
				return view;
			})
			.catch((error: unknown) => {
				this.opened = undefined;
				throw error;
			});
		return (await this.opened).url;
	}

	async close(): Promise<void> {
		const view = await this.opened;
		if (view) await view.close();
		this.opened = undefined;
	}

	start(input: (data: string) => void, resized: () => void): void {
		// Terminal and HTTP events can originate outside the async context that created this session.
		this.input = (data) => withInteractiveLocale(this.locale, () => input(data));
		this.resized = () => withInteractiveLocale(this.locale, resized);
		this.local?.start(this.input, this.resized);
	}
	stop(): void {
		this.input = undefined;
		this.resized = undefined;
		this.local?.stop();
	}
	receive(keys: readonly string[]): boolean {
		if (!this.input) return false;
		for (const key of keys) this.input?.(key);
		return true;
	}
	resize(columns: number, rows: number): void {
		if (this.local || (this.width === columns && this.height === rows)) return;
		this.width = columns;
		this.height = rows;
		this.resized?.();
	}
	get columns(): number {
		return this.local?.columns ?? this.width;
	}
	get rows(): number {
		return this.local?.rows ?? this.height;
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
		this.title = title;
		this.local?.setTitle(title);
	}
	setProgress(active: boolean): void {
		this.local?.setProgress(active);
	}
	setProgramStatus(status: Parameters<Terminal["setProgramStatus"]>[0]): void {
		this.local?.setProgramStatus(status);
	}
}
