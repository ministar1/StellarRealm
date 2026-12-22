import { setTimeout as delay } from "node:timers/promises";
import type { AgentToolResult } from "@earendil-works/pi-agent-core";
import { type JsonValue, registerSessionResourceCleanup } from "@earendil-works/pi-ai";
import type { Locator, Page } from "playwright-core";
import { type Static, Type } from "typebox";
import { launchLocalPage, parseLocalPreviewUrl } from "./render.ts";

// Keep a single object schema for providers that don't accept top-level unions.
// Reject irrelevant fields before doing anything to the live page.
const targetFields = ["ref", "selector"];
const fields = {
	open: ["url", "ready"],
	goto: ["url", "ready"],
	back: ["ready"],
	forward: ["ready"],
	reload: ["ready"],
	close: [],
	snapshot: targetFields,
	inspect: targetFields,
	screenshot: ["url", "ready", "clip", ...targetFields],
	click: targetFields,
	fill: [...targetFields, "value"],
	select: [...targetFields, "value"],
	hover: targetFields,
	press: [...targetFields, "key"],
	scroll: [...targetFields, "deltaX", "deltaY"],
	wait: [...targetFields, "timeoutMs"],
	assert: [...targetFields, "check", "expected", "timeoutMs", "scope"],
	console: ["scope"],
	network: ["scope"],
	checkpoint: [],
	clear: [],
} satisfies Record<string, string[]>;

const scopes = ["session", "navigation", "checkpoint"] as const;
type Scope = (typeof scopes)[number];
const checks = [
	"visible",
	"hidden",
	"enabled",
	"checked",
	"text",
	"value",
	"count",
	"url",
	"title",
	"noConsoleErrors",
] as const;
const css = Type.String({ minLength: 1, maxLength: 1024 });
const delta = Type.Integer({ minimum: -100_000, maximum: 100_000 });
const size = Type.Integer({ minimum: 1, maximum: 1280 });
export const browserParameters = Type.Object(
	{
		action: Type.Unsafe<keyof typeof fields>({ type: "string", enum: Object.keys(fields) }),
		url: Type.Optional(
			Type.String({ maxLength: 4096, description: "Local URL for open/goto or an isolated screenshot." }),
		),
		ready: Type.Optional(
			Type.String({ ...css, description: "Wait for this CSS selector after navigation or before capture." }),
		),
		ref: Type.Optional(
			Type.String({
				pattern: "^(f[0-9]+)?e[0-9]+$",
				description: "Element ref from the current snapshot, e.g. e2.",
			}),
		),
		selector: Type.Optional(Type.String({ ...css, description: "CSS selector instead of ref." })),
		value: Type.Optional(Type.String({ maxLength: 16_384, description: "Text to fill or option value to select." })),
		key: Type.Optional(
			Type.String({ minLength: 1, maxLength: 128, description: "Key or chord for press, e.g. Enter." }),
		),
		deltaX: Type.Optional(delta),
		deltaY: Type.Optional(delta),
		clip: Type.Optional(
			Type.Object(
				{
					x: Type.Integer({ minimum: 0 }),
					y: Type.Integer({ minimum: 0 }),
					width: size,
					height: size,
				},
				{ additionalProperties: false, description: "Viewport crop in CSS pixels for screenshot." },
			),
		),
		check: Type.Optional(Type.Unsafe<(typeof checks)[number]>({ type: "string", enum: checks })),
		scope: Type.Optional(
			Type.Unsafe<Scope>({
				type: "string",
				enum: scopes,
				description:
					"For console, network and noConsoleErrors, count from open (default), last main navigation or checkpoint.",
			}),
		),
		expected: Type.Optional(
			Type.Union([Type.String({ maxLength: 4096 }), Type.Integer({ minimum: 0 }), Type.Boolean()], {
				description: "Exact string for text/value/url/title, integer for count, boolean (default true) otherwise.",
			}),
		),
		timeoutMs: Type.Optional(
			Type.Integer({ minimum: 1, maximum: 20_000, description: "Wait or assert timeout (default 5000)." }),
		),
	},
	{ additionalProperties: false },
);

type Input = Static<typeof browserParameters>;
type Tab = Awaited<ReturnType<typeof launchLocalPage>>;

function validate(args: Input): void {
	const { action, selector, ref, url, clip, check, expected } = args;
	const allowed: readonly string[] = fields[action];
	for (const key of Object.keys(args)) {
		if (key !== "action" && !allowed.includes(key)) throw new Error(`${action} 不接受参数 ${key}。`);
	}
	if (selector && ref) throw new Error("selector 和 ref 只能指定一个。");
	if (ref && url !== undefined) throw new Error("新页面不能使用已有的 ref，请使用 selector。");
	if (clip && (selector || ref || clip.x + clip.width > 1280 || clip.y + clip.height > 800))
		throw new Error("clip 需在 1280 × 800 视口内使用，且不能与元素定位同时指定。");
	if ((action === "open" || action === "goto" || url !== undefined) && !parseLocalPreviewUrl(url ?? ""))
		throw new Error("请提供本机开发服务地址，例如 http://127.0.0.1:5173。");
	if ((action === "fill" || action === "select") && args.value === undefined)
		throw new Error(`${action} 需要 value。`);
	if (action === "press" && !args.key) throw new Error("press 需要 key。");
	if (action === "scroll" && !args.deltaX && !args.deltaY && !selector && !ref)
		throw new Error("scroll 需要目标元素或滚动距离。");
	if (action !== "assert") return;
	if (!check) throw new Error("assert 需要 check。");
	if (args.scope && check !== "noConsoleErrors") throw new Error("只有 noConsoleErrors 断言接受 scope。");
	if (["url", "title", "noConsoleErrors"].includes(check) && (selector || ref))
		throw new Error(`${check} 是页面断言，无需指定元素。`);
	if (["text", "value", "url", "title"].includes(check)) {
		if (typeof expected !== "string") throw new Error(`${check} 需要字符串 expected。`);
	} else if (check === "count") {
		if (typeof expected !== "number") throw new Error("count 需要非负整数 expected。");
	} else if (expected !== undefined && typeof expected !== "boolean")
		throw new Error(`${check} 需要布尔值 expected。`);
}

function result(data: Record<string, JsonValue>, isError = false): AgentToolResult {
	const content = [{ type: "text" as const, text: JSON.stringify(data) }];
	// Codemode resolves structuredContent even on errors. Reject failed assertions with the same JSON instead.
	if (isError) return { content, details: data, isError };
	return { content, structuredContent: data, details: {}, isError };
}

function bounded(text: string, limit = 1024): string {
	return text.length <= limit ? text : `${text.slice(0, limit)}… [truncated]`;
}

function localPage(page: Page): string {
	const url = page.url();
	if (!parseLocalPreviewUrl(url)) throw new Error("页面已离开本地开发服务，请重新 open。");
	return url;
}

function locator(page: Page, args: Input): Locator {
	if (args.ref) return page.locator(`aria-ref=${args.ref}`);
	if (args.selector) return page.locator(`css=${args.selector}`);
	throw new Error(`${args.action} 需要 ref 或 selector。`);
}

function observe(page: Page) {
	type Entry = { sequence: number; text: string };
	const messages: Entry[] = [];
	const requests: Entry[] = [];
	let errors = 0;
	let sequence = 0;
	const mark = () => ({ sequence, errors });
	const starts = { session: mark(), navigation: mark(), checkpoint: mark() };
	const append = (list: Entry[], line: string) => {
		if (list.length >= 32) list.shift();
		list.push({ sequence: ++sequence, text: bounded(line, 512) });
	};
	const recent = (list: Entry[], scope: Scope) =>
		list.filter((entry) => entry.sequence > starts[scope].sequence).map((entry) => entry.text);
	page.on("console", (message) => {
		if (message.type() === "error") errors++;
		append(messages, `${message.type()}: ${message.text()}`);
	});
	page.on("pageerror", (error) => {
		errors++;
		append(messages, `pageerror: ${error.message}`);
	});
	// The main document's response precedes the committed navigation. Same-page
	// navigations (history.pushState, fragments) have no document response.
	let documentStart: ReturnType<typeof mark> | undefined;
	page.on("framenavigated", (frame) => {
		if (frame !== page.mainFrame()) return;
		starts.navigation = documentStart ?? mark();
		documentStart = undefined;
	});
	// Keep only request metadata, without headers, bodies, credentials or query strings.
	page.on("response", (response) => {
		if (response.request().isNavigationRequest() && response.frame() === page.mainFrame()) documentStart = mark();
		const url = URL.parse(response.url());
		if (url && /^https?:$/.test(url.protocol))
			append(requests, `${response.status()} ${response.request().method()} ${url.origin}${url.pathname}`);
	});
	page.on("requestfailed", (request) => {
		const url = URL.parse(request.url());
		if (url && /^https?:$/.test(url.protocol))
			append(requests, `${request.failure()?.errorText} ${request.method()} ${url.origin}${url.pathname}`);
	});
	return {
		messages: (scope: Scope) => recent(messages, scope),
		requests: (scope: Scope) => recent(requests, scope),
		errors: (scope: Scope) => errors - starts[scope].errors,
		checkpoint(clear: boolean) {
			if (clear) {
				messages.length = 0;
				requests.length = 0;
			}
			starts.checkpoint = mark();
		},
	};
}

type Diagnostics = ReturnType<typeof observe>;

async function assertPage(page: Page, log: Diagnostics, args: Input, signal: AbortSignal): Promise<AgentToolResult> {
	const check = args.check!;
	const scope = args.scope ?? "session";
	const expected = args.expected ?? true;
	const timeoutMs = args.timeoutMs ?? 5000;
	const end = Date.now() + timeoutMs;
	const target = args.ref || args.selector ? locator(page, args) : undefined;
	let count: number | undefined;
	async function read(): Promise<string | number | boolean | null> {
		if (check === "title") return page.title();
		if (check === "url") return localPage(page);
		if (check === "noConsoleErrors") return log.errors(scope) === 0;
		if (!target) throw new Error(`${check} 需要 ref 或 selector。`);
		count = await target.count();
		if (check === "count") return count;
		if (count === 0) return check === "hidden" ? true : check === "visible" ? false : null;
		// A transition may briefly leave both the outgoing and incoming elements in the DOM.
		if (count > 1) return null;
		const options = () => ({ timeout: Math.max(1, end - Date.now()) });
		switch (check) {
			case "visible":
				return target.isVisible();
			case "hidden":
				return target.isHidden();
			case "checked":
				return target.isChecked(options());
			case "enabled":
				return target.isEnabled(options());
			case "text":
				return (await target.innerText(options())).trim();
			case "value": {
				if ((await target.getAttribute("type", options()))?.toLowerCase() === "password")
					throw new Error("不能用 value 断言读取密码框内容。");
				return target.inputValue(options());
			}
		}
	}
	let actual: Awaited<ReturnType<typeof read>> = null;
	do {
		signal.throwIfAborted();
		try {
			actual = await read();
		} catch (error) {
			if (!(error instanceof Error)) throw error;
			// A late poll may hit Playwright's deadline. Keep the last completed observation.
			if (error.name === "TimeoutError") break;
			// The locator can also become ambiguous between count() and the strict read.
			if (!target || !/^locator\.\w+: Error: strict mode violation:/.test(error.message)) throw error;
			count = await target.count();
			actual = null;
		}
		const remaining = end - Date.now();
		if (actual === expected || check === "noConsoleErrors" || remaining <= 0) break;
		await delay(Math.min(100, Math.ceil(remaining / 2)), undefined, { signal });
	} while (Date.now() < end);
	signal.throwIfAborted();
	const passed = actual === expected;
	const data: Record<string, JsonValue> = {
		check,
		passed,
		expected,
		actual: typeof actual === "string" ? bounded(actual, 4096) : actual,
		timeoutMs,
		url: localPage(page),
	};
	if (args.ref) data.ref = args.ref;
	if (args.selector) data.selector = args.selector;
	if (count !== undefined) data.count = count;
	if (check === "noConsoleErrors") {
		data.scope = scope;
		data.errors = log.errors(scope);
	}
	return result(data, !passed);
}

async function navigate(page: Page, args: Input): Promise<void> {
	const options = { waitUntil: "domcontentloaded" as const };
	const response =
		args.action === "back"
			? await page.goBack(options)
			: args.action === "forward"
				? await page.goForward(options)
				: args.action === "reload"
					? await page.reload(options)
					: await page.goto(args.url!, options);
	if (response && !response.ok()) throw new Error(`开发服务返回 HTTP ${response.status()}。`);
	if (args.ready) await page.locator(`css=${args.ready}`).first().waitFor({ state: "visible" });
	else await page.waitForLoadState("load");
	localPage(page);
}

async function snapshot(page: Page, target?: Locator) {
	const tree = await (target ?? page).ariaSnapshot({ mode: "ai" });
	const url = localPage(page);
	const title = bounded(await page.title());
	// Playwright includes even password values in AI textbox snapshots. Preserve
	// the accessible name and ref, and leave value checks to explicit assertions.
	const snapshot = bounded(
		tree.replace(/^([ \t]*- (?:textbox|searchbox)\b.*\[ref=\w+\][^:\n]*): .+$/gm, "$1: [value omitted]"),
		12000,
	);
	return {
		content: [{ type: "text" as const, text: `${url}\n${title}\n${snapshot}` }],
		structuredContent: { url, title, snapshot },
		details: {},
	};
}

async function inspect(target: Locator) {
	const info = await target.evaluate((element) => {
		const style = element.ownerDocument.defaultView!.getComputedStyle(element);
		const { x, y, width, height } = element.getBoundingClientRect();
		return {
			tag: element.tagName,
			id: element.id,
			class: element.getAttribute("class"),
			role: element.getAttribute("role"),
			label: element.getAttribute("aria-label"),
			text: element.textContent?.slice(0, 1024) ?? "",
			x,
			y,
			width,
			height,
			clientWidth: element.clientWidth,
			clientHeight: element.clientHeight,
			scrollWidth: element.scrollWidth,
			scrollHeight: element.scrollHeight,
			style: {
				display: style.display,
				position: style.position,
				visibility: style.visibility,
				opacity: style.opacity,
				overflow: style.overflow,
				color: style.color,
				backgroundColor: style.backgroundColor,
				font: style.font,
			},
		};
	});
	return result({ ...info, visible: await target.isVisible(), enabled: await target.isEnabled() });
}

async function capture(page: Page, args: Input): Promise<Buffer> {
	localPage(page);
	if (args.ready && !args.url) await page.locator(`css=${args.ready}`).first().waitFor({ state: "visible" });
	const options = { type: "png", animations: "disabled" } as const;
	const image =
		args.selector || args.ref
			? await locator(page, args).screenshot(options)
			: await page.screenshot({ ...options, clip: args.clip });
	localPage(page);
	return image;
}

async function act(
	tab: Tab & { log: Diagnostics },
	args: Input,
	signal: AbortSignal,
): Promise<AgentToolResult | Buffer> {
	const { page, log } = tab;
	const scope = args.scope ?? "session";
	const target = () => locator(page, args);
	if (args.action !== "open" && args.action !== "goto") localPage(page);
	switch (args.action) {
		case "open":
		case "goto":
		case "back":
		case "forward":
		case "reload":
			await navigate(page, args);
			return snapshot(page);
		case "snapshot":
			return snapshot(page, args.selector || args.ref ? target() : undefined);
		case "inspect":
			return inspect(target());
		case "screenshot":
			return capture(page, args);
		case "console":
			return result({ scope, errors: log.errors(scope), messages: log.messages(scope) });
		case "network":
			return result({ scope, requests: log.requests(scope) });
		case "checkpoint":
		case "clear":
			log.checkpoint(args.action === "clear");
			return result({ action: args.action, sessionErrors: log.errors("session") });
		case "assert":
			return assertPage(page, log, args, signal);
		case "click":
			await target().click();
			break;
		case "hover":
			await target().hover();
			break;
		case "fill":
			await target().fill(args.value!);
			break;
		case "select":
			await target().selectOption({ value: args.value! });
			break;
		case "press":
			if (args.ref || args.selector) await target().press(args.key!);
			else await page.keyboard.press(args.key!);
			break;
		case "scroll":
			if (args.selector || args.ref) {
				if (args.deltaX || args.deltaY) await target().hover();
				else await target().scrollIntoViewIfNeeded();
			}
			if (args.deltaX || args.deltaY) await page.mouse.wheel(args.deltaX ?? 0, args.deltaY ?? 0);
			break;
		case "wait":
			await target().waitFor({ state: "visible", timeout: args.timeoutMs ?? 5000 });
			break;
	}
	return result({ action: args.action, url: localPage(page) });
}

// One owner per extension instance. Calls (including codemode calls) are sequential.
// A screenshot with an explicit URL never navigates the interactive tab.
export class BrowserSession {
	private current?: Tab & { log: Diagnostics; sessionId: string; unregister: () => void };
	private idle?: NodeJS.Timeout;
	private lifetime = new AbortController();

	async close(): Promise<void> {
		clearTimeout(this.idle);
		const tab = this.current;
		this.current = undefined;
		tab?.unregister();
		await tab?.browser.close().catch(() => {});
	}

	async shutdown(): Promise<void> {
		this.lifetime.abort();
		this.lifetime = new AbortController();
		await this.close();
	}

	async run(args: Input, sessionId: string, stop: AbortSignal): Promise<AgentToolResult | Buffer> {
		validate(args);
		const signal = AbortSignal.any([stop, this.lifetime.signal]);
		signal.throwIfAborted();
		if (this.current && (this.current.sessionId !== sessionId || this.current.page.isClosed())) await this.close();
		if (args.action === "close") {
			await this.close();
			return result({ closed: true });
		}
		if (args.action === "screenshot" && args.url) {
			const { page, browser } = await launchLocalPage(signal);
			const cancel = () => void browser.close().catch(() => {});
			signal.addEventListener("abort", cancel, { once: true });
			try {
				await navigate(page, args);
				return await capture(page, args);
			} finally {
				signal.removeEventListener("abort", cancel);
				await browser.close().catch(() => {});
			}
		}
		if (args.action === "open") {
			await this.close();
			const tab = await launchLocalPage(signal);
			const unregister = registerSessionResourceCleanup((id) => {
				if (!id || id === sessionId) void this.close();
			});
			this.current = { ...tab, sessionId, log: observe(tab.page), unregister };
		}
		const tab = this.current;
		if (!tab) throw new Error("当前没有浏览器页面，请先用 open 打开本机网址。");
		clearTimeout(this.idle);
		const cancel = () => void this.close();
		signal.addEventListener("abort", cancel, { once: true });
		try {
			signal.throwIfAborted();
			return await act(tab, args, signal);
		} catch (error) {
			if (args.action === "open" || !parseLocalPreviewUrl(tab.page.url())) await this.close();
			signal.throwIfAborted();
			throw error;
		} finally {
			signal.removeEventListener("abort", cancel);
			if (this.current === tab) this.idle = setTimeout(cancel, 5 * 60_000).unref();
		}
	}
}
