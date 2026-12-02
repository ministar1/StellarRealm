import { execFile } from "node:child_process";
import { realpath, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import type { Page } from "playwright-core";
import { getPackageDir, getToolsDir, isBunBinary } from "../../config.ts";

const run = promisify(execFile);

export function requireProjectPath(root: string, file: string): string {
	const path = relative(root, file);
	if (!path || path === ".." || path.startsWith(`..${sep}`) || isAbsolute(path)) {
		throw new Error("请选择当前项目目录中的文件。");
	}
	return file;
}

export function parseLocalPreviewUrl(input: string): URL | undefined {
	const url = URL.parse(input);
	if (
		url &&
		["http:", "https:"].includes(url.protocol) &&
		["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
		!url.username &&
		!url.password
	) {
		return url;
	}
	return undefined;
}

function loadPlaywright(): typeof import("playwright-core") {
	// Compiled executables have no node_modules of their own. Load from the agent's
	// tool directory there, and from the installed coding-agent package in Node.
	const requirePackage = createRequire(join(getPackageDir(), "package.json"));
	if (!isBunBinary) return requirePackage("playwright-core");
	const directory = join(getToolsDir(), "visual-preview");
	try {
		return requirePackage(join(directory, "node_modules", "playwright-core"));
	} catch (cause) {
		throw new Error(`独立版需要在 ${directory} 安装 playwright-core。请参阅视觉预览的安装说明。`, { cause });
	}
}

async function restrictMainFrame(page: Page) {
	// CDP pauses every redirect hop. Keep ordinary subresources and embedded frames
	// available to the trusted local page while keeping the main document local.
	const session = await page.context().newCDPSession(page);
	const { frameTree } = await session.send("Page.getFrameTree");
	session.on("Fetch.requestPaused", ({ requestId, frameId, request }) => {
		const action =
			frameId === frameTree.frame.id && !parseLocalPreviewUrl(request.url)
				? session.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" })
				: session.send("Fetch.continueRequest", { requestId });
		void action.catch(() => {}); // Cancellation can close the browser while a request is paused.
	});
	await session.send("Fetch.enable", { patterns: [{ resourceType: "Document", requestStage: "Request" }] });
}

export async function renderWeb(input: string, ready: string | undefined, signal: AbortSignal): Promise<Buffer> {
	const url = parseLocalPreviewUrl(input);
	if (!url) throw new Error("请提供本机开发服务地址，例如 http://127.0.0.1:5173。");
	signal.throwIfAborted();
	const { chromium } = loadPlaywright();
	const browser = await chromium
		.launch({ headless: true, executablePath: process.env.STELLAR_CHROMIUM_PATH || undefined, timeout: 10_000 })
		.catch((error: unknown) => {
			if (error instanceof Error && /executable doesn't exist/i.test(error.message)) {
				throw new Error(
					"找不到 Chromium。请用本版本的 playwright-core install chromium 安装浏览器，或将 STELLAR_CHROMIUM_PATH 指向已有浏览器的可执行文件。",
					{ cause: error },
				);
			}
			throw error;
		});
	const close = () => {
		void browser.close().catch(() => {});
	};
	signal.addEventListener("abort", close, { once: true });
	try {
		signal.throwIfAborted();
		const page = await browser.newPage({
			viewport: { width: 1280, height: 800 },
			deviceScaleFactor: 1,
			serviceWorkers: "block",
		});
		await restrictMainFrame(page);
		page.setDefaultTimeout(10_000);
		const response = await page.goto(url.href, { waitUntil: "domcontentloaded" });
		if (response && !response.ok()) throw new Error(`开发服务返回 HTTP ${response.status()}。`);
		if (ready) await page.locator(`css=${ready}`).first().waitFor({ state: "visible" });
		else await page.waitForLoadState("load");
		if (!parseLocalPreviewUrl(page.url())) throw new Error("页面已离开本地开发服务。");
		return await page.screenshot({ type: "png", animations: "disabled" });
	} catch (error) {
		signal.throwIfAborted();
		throw error;
	} finally {
		signal.removeEventListener("abort", close);
		await browser.close();
	}
}

export async function renderPdf(cwd: string, input: string, page: number, signal: AbortSignal): Promise<Buffer> {
	signal.throwIfAborted();
	const root = await realpath(cwd);
	const file = requireProjectPath(root, await realpath(resolve(root, input)));
	if (!(await stat(file)).isFile()) throw new Error("请选择项目中的 PDF 文件。");
	const number = String(page);
	try {
		// Without an output prefix, Poppler writes the requested page's PNG to stdout.
		const { stdout } = await run(
			"pdftoppm",
			["-f", number, "-l", number, "-singlefile", "-scale-to", "1600", "-png", file],
			{ encoding: "buffer", signal, windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
		);
		return stdout;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") {
			throw new Error("找不到 pdftoppm。请安装 Poppler，将可执行文件目录加入 PATH，再重新启动 sr。", {
				cause: error,
			});
		}
		throw error;
	}
}
