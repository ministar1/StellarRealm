import { createHash } from "node:crypto";
import { open, realpath, stat } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import type { ImageContent, ToolResultMessage } from "@earendil-works/pi-ai";
import { CONFIG_DIR_NAME } from "../../config.ts";
import type {
	AgentBeforeSettleEvent,
	CustomMessageEntryDraft,
	ExtensionAPI,
	ExtensionBoundaryContext,
	ExtensionContext,
	TurnEndEvent,
} from "../../core/extensions/types.ts";
import { parseLocalPreviewUrl, requireProjectPath } from "./render.ts";

type Target =
	| { tool: "screenshot_web"; args: { url: string; ready?: string }; watch: string[] }
	| { tool: "preview_pdf"; args: { path: string; page: number }; watch: string[] };
interface TrackedTarget {
	target: Target;
	reviewedVersion: string;
	pendingWebHash?: string;
	earlyAttempt: boolean;
	settlement?: { version: string; attempts: number; limitReported?: boolean };
	disabled?: boolean;
}

interface ManualCapture {
	item: TrackedTarget;
	version: string;
	imageHash?: string;
}

function projectFile(root: string, input: unknown): string {
	if (typeof input !== "string" || !input || input.length > 1024 || isAbsolute(input)) {
		throw new Error("请使用项目内的相对文件路径。");
	}
	requireProjectPath(root, resolve(root, input));
	return input;
}

function parseTarget(root: string, entry: unknown): Target {
	if (!entry || typeof entry !== "object") throw new Error("targets 的每一项须为对象。");
	if ("url" in entry) {
		const url = typeof entry.url === "string" && parseLocalPreviewUrl(entry.url);
		if (!url) throw new Error("网页目标须为本机开发服务。");
		if (!("watch" in entry) || !Array.isArray(entry.watch) || !entry.watch.length || entry.watch.length > 16) {
			throw new Error("网页目标需提供 1–16 个 watch 文件。");
		}
		const ready = "ready" in entry ? entry.ready : undefined;
		if (ready !== undefined && (typeof ready !== "string" || ready.length > 512)) {
			throw new Error("ready 须为 CSS 选择器。");
		}
		return {
			tool: "screenshot_web",
			args: { url: url.href, ...(ready === undefined ? {} : { ready }) },
			watch: entry.watch.map((p) => projectFile(root, p)),
		};
	}
	const page = "page" in entry ? entry.page : 1;
	if (
		!("path" in entry) ||
		typeof page !== "number" ||
		!Number.isSafeInteger(page) ||
		page < 1 ||
		page > 2_147_483_647
	) {
		throw new Error("PDF 目标需提供 path，可选的 page 从 1 开始。");
	}
	const path = projectFile(root, entry.path);
	return { tool: "preview_pdf", args: { path, page }, watch: [path] };
}

async function loadTargets(root: string): Promise<Target[]> {
	const file = requireProjectPath(root, await realpath(resolve(root, CONFIG_DIR_NAME, "visual-preview.json")));
	if (!(await stat(file)).isFile()) throw new Error("预览配置须为普通文件。");
	const handle = await open(file, "r");
	try {
		const buffer = Buffer.alloc(16_385);
		const { bytesRead } = await handle.read(buffer);
		if (bytesRead === buffer.length) throw new Error("预览配置超过 16 KiB。");
		const config: unknown = JSON.parse(buffer.toString("utf8", 0, bytesRead));
		if (
			!config ||
			typeof config !== "object" ||
			!("targets" in config) ||
			!Array.isArray(config.targets) ||
			config.targets.length > 3
		) {
			throw new Error("targets 须为最多 3 项的数组。");
		}
		return config.targets.map((entry) => parseTarget(root, entry));
	} finally {
		await handle.close();
	}
}

async function revision(root: string, target: Target): Promise<string> {
	const stamps = await Promise.all(
		target.watch.map(async (path) => {
			try {
				const file = requireProjectPath(root, await realpath(resolve(root, path)));
				const info = await stat(file, { bigint: true });
				if (!info.isFile()) throw new Error("预览目标须为普通文件。");
				return [info.ino, info.size, info.mtimeNs, info.ctimeNs].join("/");
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code === "ENOENT") return "missing";
				throw error;
			}
		}),
	);
	return stamps.join("|");
}

function matches(root: string, target: Target, tool: string, args: Record<string, unknown>): boolean {
	if (tool !== target.tool) return false;
	if (target.tool === "screenshot_web") {
		return (
			typeof args.url === "string" &&
			parseLocalPreviewUrl(args.url)?.href === target.args.url &&
			(!target.args.ready || args.ready === target.args.ready)
		);
	}
	return (
		typeof args.path === "string" &&
		resolve(root, target.args.path) === resolve(root, args.path) &&
		(args.page ?? 1) === target.args.page
	);
}

function hashImage(image: ImageContent): string {
	return createHash("sha256").update(image.mimeType).update(":").update(image.data).digest("hex");
}

interface Task {
	root: string;
	cancel: AbortController;
	items: TrackedTarget[];
	manual: Map<string, ManualCapture[]>;
}

function recordDelivery(item: TrackedTarget, version: string, pendingWebHash?: string) {
	item.reviewedVersion = version;
	item.pendingWebHash = pendingWebHash;
}

function creditDeliveredImages(task: Task, results: ToolResultMessage[]) {
	for (const result of results) {
		if (!task.manual.size) return;
		if (result.isError) continue;
		const images = new Set(result.content.filter((c) => c.type === "image").map(hashImage));
		const calls = [
			result.toolCallId,
			...(result.nestedCalls?.calls ?? []).filter((call) => call.status === "ok").map((call) => call.id),
		];
		for (const id of calls) {
			for (const capture of task.manual.get(id) ?? []) {
				if (!capture.imageHash || !images.has(capture.imageHash)) continue;
				const { item, version } = capture;
				if (item.reviewedVersion === version && !item.pendingWebHash) continue;
				recordDelivery(item, version, item.target.tool === "screenshot_web" ? capture.imageHash : undefined);
				item.settlement = undefined;
			}
		}
	}
	task.manual.clear();
}

export function registerAutoPreview(pi: ExtensionAPI): void {
	let task: Task | undefined;
	function reset() {
		task?.cancel.abort();
		task = undefined;
	}
	function allowed(ctx: ExtensionContext) {
		return ctx.isProjectTrusted() && ctx.model?.input.includes("image") && !pi.getSettings().images?.blockImages;
	}
	pi.on("session_shutdown", reset);
	pi.on("agent_settled", reset);
	pi.on("before_agent_start", async (_event, ctx) => {
		reset();
		if (!allowed(ctx)) return;
		const activeTools = pi.getActiveTools();
		if (!activeTools.includes("screenshot_web") && !activeTools.includes("preview_pdf")) return;
		try {
			const root = await realpath(ctx.cwd);
			const targets = (await loadTargets(root)).filter((target) => activeTools.includes(target.tool));
			const items = await Promise.all(
				targets.map(async (target) => ({
					target,
					reviewedVersion: await revision(root, target),
					earlyAttempt: false,
				})),
			);
			if (items.length) task = { root, items, cancel: new AbortController(), manual: new Map() };
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT")
				ctx.ui.notify(`自动预览配置：${String(error)}`, "warning");
		}
	});

	// Remember the version at the start and the unredacted image at the end. A
	// screenshot counts only when the finalized outer result actually contains it.
	pi.on("tool_execution_start", async (event, ctx) => {
		if (!task || !allowed(ctx)) return;
		const { root, items, manual } = task;
		if (event.toolName !== "screenshot_web" && event.toolName !== "preview_pdf") return;
		if (!event.args || typeof event.args !== "object") return;
		const relevant = items.filter(({ target }) => matches(root, target, event.toolName, event.args));
		// Tracking an unavailable watch file must never block an explicitly requested tool.
		const snapshots: ManualCapture[] = [];
		for (const item of relevant) {
			const version = await revision(root, item.target).catch(() => undefined);
			if (version !== undefined) snapshots.push({ item, version });
		}
		if (snapshots.length) manual.set(event.toolCallId, snapshots);
	});
	pi.on("tool_result", async (event) => {
		const active = task;
		const captures = active?.manual.get(event.toolCallId);
		if (!active || !captures || event.isError) return;
		const image = event.content.find((c) => c.type === "image");
		if (!image) return;
		const hash = hashImage(image);
		for (const capture of captures) {
			if (
				matches(active.root, capture.item.target, event.toolName, event.input) &&
				capture.version === (await revision(active.root, capture.item.target).catch(() => undefined))
			) {
				capture.imageHash = hash;
			}
		}
	});
	pi.on("tool_execution_end", (event) => {
		// Calls rejected before execute() have no duration, including nested and boundary calls.
		// Leave a renderer failure eligible for retry, but respect a denial for this task.
		if (!event.isError || event.durationMs !== undefined) return;
		for (const { item } of task?.manual.get(event.toolCallId) ?? []) item.disabled = true;
	});

	async function review(event: TurnEndEvent | AgentBeforeSettleEvent, ctx: ExtensionBoundaryContext) {
		const active = task;
		if (!active || event.outcome !== "completed" || !allowed(ctx)) return;
		const early = event.type === "turn_end";
		if (early) {
			creditDeliveredImages(active, event.toolResults);
			if (!event.toolResults.length) return;
		}
		const stop = ctx.signal ? AbortSignal.any([ctx.signal, active.cancel.signal]) : active.cancel.signal;
		const entries: CustomMessageEntryDraft[] = [];
		for (const item of active.items) {
			if (stop.aborted) return;
			const target = item.target;
			if (item.disabled || !ctx.tools.some((tool) => tool.name === target.tool)) continue;
			if (early && item.earlyAttempt && !item.settlement) continue;
			const label =
				target.tool === "screenshot_web" ? target.args.url : `${target.args.path} 第 ${target.args.page} 页`;
			let stamp: string | undefined;
			try {
				stamp = await revision(active.root, target);
				if (early) {
					// A tool batch that changed the target starts a new settlement budget.
					if (item.settlement?.version !== stamp) item.settlement = undefined;
					if (item.earlyAttempt) continue;
				}
				const hashToConfirm = !early && stamp === item.reviewedVersion ? item.pendingWebHash : undefined;
				if (stamp === item.reviewedVersion && !hashToConfirm) continue;
				if (target.tool === "preview_pdf" && stamp === "missing") continue;
				if (early) {
					item.earlyAttempt = true;
				} else {
					// Bound continuations even when a background build rewrites the file on every capture.
					// Allow one extra pass to confirm an image the model already received.
					const settlement = item.settlement;
					if (settlement && settlement.attempts >= (hashToConfirm ? 3 : 2)) {
						if (settlement.version === stamp || settlement.limitReported) continue;
						settlement.limitReported = true;
						throw new Error("收尾期间文件仍在变化，最新版本尚待检查。");
					}
					item.settlement = { version: stamp, attempts: (settlement?.attempts ?? 0) + 1 };
				}
				const outcome = await ctx.executeTool(target.tool, target.args, { signal: stop });
				active.manual.delete(outcome.toolCall.id);
				if (stop.aborted) return;
				const image = outcome.result.content.find((c) => c.type === "image");
				if (outcome.isError || !image) {
					const message = outcome.result.content.find((c) => c.type === "text")?.text;
					throw new Error(message || "工具未返回图片。");
				}
				if (stamp !== (await revision(active.root, target))) {
					throw new Error("截图期间文件再次变更，请检查最新版本。");
				}
				// A development server can finish rebuilding after the first capture without a new watch-file change.
				// Compare one fresh page at settlement and only send the model a second image if it changed.
				const hash = target.tool === "screenshot_web" ? hashImage(image) : undefined;
				recordDelivery(item, stamp, hashToConfirm ? undefined : hash);
				if (hashToConfirm && hash === hashToConfirm) continue;
				entries.push({
					type: "custom_message",
					customType: "visual-preview",
					display: true,
					content: [{ type: "text", text: `自动预览 ${label}。请检查实际画面，发现问题时修复并复核。` }, image],
				});
			} catch (error) {
				if (stop.aborted) return;
				// An invalid watch path cannot be versioned. Report it once for this task.
				if (stamp === undefined) item.disabled = true;
				entries.push({
					type: "custom_message",
					customType: "visual-preview",
					display: true,
					content: `自动预览未完成（${label}）：${String(error).split("\n")[0].slice(0, 320)}。请据实说明验证情况。`,
				});
			}
		}
		if (entries.length && !stop.aborted) return { entries: [...event.entries, ...entries], continue: true };
	}
	pi.on("turn_end", review);
	pi.on("agent_before_settle", review);
}
