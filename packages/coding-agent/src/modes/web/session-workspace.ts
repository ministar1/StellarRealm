import { randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";
import { getStellarRealmDirectory } from "../../config.ts";
import type { SessionManager } from "../../core/session-manager.ts";
import type { PluginSettings, SettingsManager } from "../../core/settings-manager.ts";
import { ProjectTrustStore } from "../../core/trust-manager.ts";
import { canonicalizePath, getPathComparisonKey, pathsEqual } from "../../utils/paths.ts";
import { sessionDisplayTitle } from "../../utils/session-title.ts";
import type { WebSessionRow } from "./session-view.ts";
import type { WebTerminal } from "./web-terminal.ts";
import { isAvailableProjectDirectory } from "./workspace.ts";

interface SidebarProject {
	cwd: string;
	sessions: (WebSessionRow & { file: string })[];
	load?: AbortController;
}

/** One foreground terminal and independent, still-running sessions behind its project sidebar. */
export class WebSessionWorkspace {
	active: WebTerminal;
	private readonly terminals = new Set<WebTerminal>();
	private readonly projects = new Map<string, SidebarProject>();
	readonly projectTrustByCwd = new Map<string, boolean>();
	private readonly bindings = new WeakMap<WebTerminal, { manager: SessionManager; id: string }>();
	private order: string[] = [];
	settings?: SettingsManager;
	defaultDirectory = getStellarRealmDirectory();
	changed?: () => void;
	private customSessionDir?: string;
	opening = false;
	managingFile?: string;
	managingProject?: string;
	readonly lifetime = Promise.withResolvers<void>();

	constructor(root: WebTerminal) {
		this.active = root;
		this.terminals.add(root);
	}

	track(terminal: WebTerminal): void {
		const view = terminal.session;
		if (!this.changed || !view) return;
		const manager = view.manager();
		const previous = this.bindings.get(terminal);
		if (previous && terminal.needsTrustCheck && previous.manager !== manager) {
			// Rebuilding an empty editor's runtime preserves its draft identity and attachments.
			previous.manager = manager;
			terminal.needsTrustCheck = false;
		} else if (previous?.manager !== manager) {
			// Imported JSONL files can share a header ID. Their editors and actions still need distinct targets.
			const id = manager.getSessionId();
			this.bindings.set(terminal, { manager, id: terminal.draft?.id ?? (this.findSession(id) ? randomUUID() : id) });
			if (previous) {
				terminal.attachments.clear();
				this.refresh(previous.manager.getCwd());
			}
		}
		if (this.active !== terminal) return;
		if (!this.settings) {
			this.settings = view.settings();
			const config = this.settings.getGlobalSettings();
			this.defaultDirectory = config.webDefaultProjectDirectory || this.defaultDirectory;
			this.customSessionDir = manager.usesDefaultSessionDir() ? undefined : manager.getSessionDir();
			for (const [cwd] of Object.entries(config.webProjects ?? {}).sort((a, b) => b[1] - a[1])) {
				if (isAbsolute(cwd)) this.addProject(cwd);
			}
			// An explicitly empty project list survives restarting in the last deleted directory.
			if (config.webProjects === undefined) this.rememberProject(manager.getCwd());
		}
		if (!this.hasProject(manager.getCwd()) && view.row()) this.rememberProject(manager.getCwd());
	}

	id(terminal: WebTerminal): string | undefined {
		return this.bindings.get(terminal)?.id ?? terminal.draft?.id;
	}

	/** The image setting is global. Background sessions may still have a cache refresh scheduled. */
	syncBlockImages(source: SettingsManager, blocked: boolean): void {
		for (const terminal of this.terminals) {
			const settings = terminal.session?.settings();
			if (settings && settings !== source) settings.setBlockImages(blocked, { persist: false });
		}
	}

	syncProjectPlugin<K extends keyof PluginSettings>(
		source: WebTerminal,
		name: K,
		mode: Required<PluginSettings>[K],
	): void {
		const cwd = source.cwd;
		if (!cwd) return;
		for (const terminal of this.terminals) {
			if (terminal !== source && terminal.session && pathsEqual(terminal.session.manager().getCwd(), cwd)) {
				terminal.session.syncProjectPlugin(name, mode);
			}
		}
	}

	rememberProject(cwd: string): void {
		const key = this.addProject(cwd);
		this.order = [key, ...this.order.filter((entry) => entry !== key)];
		this.settings?.rememberWebProject(this.projects.get(key)!.cwd);
		this.changed?.();
	}

	async forgetProject(cwd: string, agentDir: string): Promise<void> {
		if (new ProjectTrustStore(agentDir).revoke(cwd)) {
			const directory = canonicalizePath(cwd);
			for (const cached of this.projectTrustByCwd.keys()) {
				if (pathsEqual(canonicalizePath(cached), directory)) this.projectTrustByCwd.delete(cached);
			}
			// Removing the last conversation can leave a reusable editor with a loaded runtime.
			for (const terminal of this.terminals) {
				if (terminal.session && terminal.cwd && pathsEqual(terminal.cwd, cwd)) {
					terminal.needsTrustCheck = true;
					terminal.session.settings().setProjectTrusted(false);
				}
			}
		}
		const key = getPathComparisonKey(cwd);
		this.projects.get(key)?.load?.abort();
		this.projects.delete(key);
		this.order = this.order.filter((entry) => entry !== key);
		this.settings?.forgetWebProject(cwd);
		this.changed?.();
		await this.settings?.flush();
	}

	private addProject(cwd: string): string {
		const key = getPathComparisonKey(cwd);
		if (!this.projects.has(key)) {
			this.projects.set(key, { cwd, sessions: [] });
			this.order.push(key);
			this.refresh(cwd);
		}
		return key;
	}

	refresh(cwd: string): void {
		const key = getPathComparisonKey(cwd);
		const project = this.projects.get(key);
		if (!project) return;
		project.load?.abort();
		const load = new AbortController();
		project.load = load;
		void (async () => {
			if (!(await isAvailableProjectDirectory(cwd)) && !this.findProject(cwd)) {
				if (!load.signal.aborted) {
					this.projects.delete(key);
					this.order = this.order.filter((entry) => entry !== key);
				}
				return;
			}
			const { SessionManager } = await import("../../core/session-manager.ts");
			const saved = await SessionManager.list(cwd, this.customSessionDir, undefined, load.signal);
			if (!load.signal.aborted)
				project.sessions = saved.map((item) => ({
					file: item.path,
					label: sessionDisplayTitle(item.name, item.firstMessage),
					saved: true,
					modified: item.modified.getTime(),
				}));
		})()
			.catch(() => {})
			.finally(() => {
				if (project.load === load) {
					project.load = undefined;
					this.changed?.();
				}
			});
	}

	findProject(cwd: string): WebTerminal | undefined {
		return [...this.terminals].reverse().find((item) => item.cwd && pathsEqual(item.cwd, cwd));
	}

	findDraft(cwd: string): WebTerminal | undefined {
		return [...this.terminals].find(
			(item) =>
				item.cwd && pathsEqual(item.cwd, cwd) && (item.session ? item.session.canReuseDraft() : !!item.draft),
		);
	}

	/** Drafts borrow project services until their first submission needs its own runtime. */
	source(terminal: WebTerminal) {
		if (terminal.session || !terminal.draft) return terminal.session;
		const cwd = terminal.draft.cwd;
		return (
			[...this.terminals].find((item) => item.session && pathsEqual(item.cwd!, cwd))?.session ??
			[...this.terminals].find((item) => item.session)?.session
		);
	}

	findSession(id: string): WebTerminal | undefined {
		return [...this.terminals].find((item) => this.id(item) === id);
	}

	findFile(file: string): WebTerminal | undefined {
		return [...this.terminals].find((item) => {
			const live = item.session?.manager().getSessionFile();
			return live && pathsEqual(live, file);
		});
	}

	projectForFile(file: string): SidebarProject | undefined {
		return [...this.projects.values()].find((project) => project.sessions.some((row) => row.file === file));
	}

	hasProject(cwd: string): boolean {
		return this.projects.has(getPathComparisonKey(cwd));
	}

	isManaging(file?: string, cwd?: string): boolean {
		if (file && this.managingFile && pathsEqual(file, this.managingFile)) return true;
		if (!this.managingProject) return false;
		const project = cwd ?? (file && (this.findFile(file)?.cwd ?? this.projectForFile(file)?.cwd));
		return !!project && pathsEqual(project, this.managingProject);
	}

	projectSessions(cwd: string): WebTerminal[] {
		return [...this.terminals].filter(
			(terminal) =>
				terminal.cwd && pathsEqual(terminal.cwd, cwd) && terminal.session && !terminal.session.canReuseDraft(),
		);
	}

	async projectFiles(cwd: string, live: WebTerminal[], includeArchived: boolean): Promise<string[]> {
		const { SessionManager } = await import("../../core/session-manager.ts");
		const dirs = new Set([this.customSessionDir]);
		const files = new Map<string, string>();
		for (const terminal of live) {
			const manager = terminal.session!.manager();
			dirs.add(manager.usesDefaultSessionDir() ? undefined : manager.getSessionDir());
			// --session can open a single history outside the configured store.
			const file = manager.getSessionFile();
			if (file && manager.isSavedProjectSession()) {
				const recordedCwd = manager.getHeader()?.cwd;
				if (!recordedCwd || !pathsEqual(recordedCwd, cwd))
					throw new Error("打开的会话记录与项目目录不匹配，请先检查其归属");
				files.set(getPathComparisonKey(file), file);
			}
		}
		const lists = await Promise.all(
			[...dirs].map((dir) => SessionManager.listProjectSessionFiles(cwd, dir, includeArchived)),
		);
		for (const file of lists.flat()) files.set(getPathComparisonKey(file), file);
		return [...files.values()];
	}

	pendingText(excluded: WebTerminal[]): string {
		return [...this.terminals]
			.filter((item) => !excluded.includes(item))
			.map((item) => item.session?.pendingText() ?? item.draft?.text())
			.join("\n");
	}

	sidebar() {
		const live = Map.groupBy(
			[...this.terminals].reverse().flatMap((terminal) => (terminal.session ? [terminal.session] : [])),
			(view) => getPathComparisonKey(view.manager().getCwd()),
		);
		return this.order.map((key) => {
			const project = this.projects.get(key)!;
			const rows = (live.get(key) ?? []).flatMap((view) => view.row() ?? []);
			const files = new Set(rows.flatMap((row) => (row.file ? [getPathComparisonKey(row.file)] : [])));
			return {
				cwd: project.cwd,
				name: this.settings!.getProjectName(project.cwd),
				sessions: [...rows, ...project.sessions.filter((row) => !files.has(getPathComparisonKey(row.file)))].sort(
					(a, b) => b.modified - a.modified || (a.file ?? a.id ?? "").localeCompare(b.file ?? b.id ?? ""),
				),
			};
		});
	}

	focus(terminal: WebTerminal): void {
		const read = terminal.acknowledgeCompletion();
		if (terminal === this.active) {
			if (read) this.changed?.();
			return;
		}
		(this.active.session ?? this.active.draft)?.foreground(false);
		this.active = terminal;
		this.terminals.add(terminal);
		this.track(terminal);
		(terminal.session ?? terminal.draft)?.foreground(true);
		if (terminal.session || terminal.draft) this.changed?.();
	}

	async unbind(terminal: WebTerminal): Promise<void> {
		await terminal.session?.dispose();
		terminal.session = undefined;
		this.bindings.delete(terminal);
	}

	async remove(terminal: WebTerminal): Promise<void> {
		this.terminals.delete(terminal);
		await this.unbind(terminal);
		if (this.active === terminal) terminal.draft?.foreground(false);
		terminal.draft = undefined;
		this.changed?.();
	}

	async disposeOthers(owner: WebTerminal): Promise<void> {
		await Promise.all([...this.terminals].filter((item) => item !== owner).map((item) => this.remove(item)));
		await this.settings?.flush();
	}
}
