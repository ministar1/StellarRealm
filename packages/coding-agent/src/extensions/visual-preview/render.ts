import { execFile } from "node:child_process";
import { realpath, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import type { Page } from "playwright-core";
import { getPackageDir, getToolsDir, isBunBinary } from "../../config.ts";

const run = promisify(execFile);

export async function resolvePdfFile(cwd: string, input: string) {
	const root = await realpath(cwd);
	const file = await realpath(resolve(root, input));
	const path = relative(root, file);
	if (!path || path === ".." || path.startsWith(`..${sep}`) || isAbsolute(path)) {
		throw new Error("请选择当前项目目录中的文件。");
	}
	const stats = await stat(file, { bigint: true });
	if (!stats.isFile()) throw new Error("请选择项目中的 PDF 文件。");
	// Both in-place edits and atomic replacements must invalidate cached page dimensions.
	const version = [stats.dev, stats.ino, stats.size, stats.mtimeNs, stats.ctimeNs].join("/");
	return { file, version };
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

export async function launchLocalPage(signal: AbortSignal) {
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
	try {
		signal.throwIfAborted();
		const page = await browser.newPage({
			viewport: { width: 1280, height: 800 },
			deviceScaleFactor: 1,
			serviceWorkers: "block",
			acceptDownloads: false,
		});
		// A popup's first navigation starts before the popup event. Only the original
		// tab has a CDP guard for redirects, so don't let other tabs navigate.
		await page.context().route("**/*", (route) => {
			const request = route.request();
			if (request.isNavigationRequest()) {
				try {
					if (request.frame().page() !== page) return route.abort();
				} catch {
					return route.abort(); // No frame yet, e.g. the initial request of a popup.
				}
			}
			return route.continue();
		});
		page.on("popup", (popup) => void popup.close().catch(() => {}));
		await restrictMainFrame(page);
		page.setDefaultTimeout(10_000);
		signal.throwIfAborted();
		return { browser, page };
	} catch (error) {
		await browser.close().catch(() => {});
		signal.throwIfAborted();
		throw error;
	}
}

async function poppler(
	command: "pdfinfo" | "pdftoppm" | "pdftotext",
	args: string[],
	signal: AbortSignal,
): Promise<Buffer> {
	signal.throwIfAborted();
	try {
		const { stdout } = await run(command, args, {
			encoding: "buffer",
			signal,
			windowsHide: true,
			maxBuffer: 16 * 1024 * 1024,
			env: { ...process.env, LC_ALL: "C" },
		});
		return stdout;
	} catch (error) {
		signal.throwIfAborted();
		if ((error as NodeJS.ErrnoException).code === "ENOENT") {
			throw new Error(`找不到 ${command}。请安装 Poppler，将可执行文件目录加入 PATH，再重新启动 sr。`, {
				cause: error,
			});
		}
		if (error instanceof Error && error.message.includes("Wrong page range")) {
			throw new Error("页码超出 PDF 范围，请用 info 查看总页数。", { cause: error });
		}
		throw error;
	}
}

export const PDF_BASE_EDGE = 1600;

function pageRange(page: number): string[] {
	return ["-f", String(page), "-l", String(page)];
}

/** Query a single page since page boxes and rotation can vary within a document. */
export async function pdfPageInfo(file: string, page: number, signal: AbortSignal) {
	const output = (await poppler("pdfinfo", [...pageRange(page), file], signal)).toString("utf8");
	const pageCount = Number(/^Pages:\s+(\d+)/m.exec(output)?.[1]);
	const size = /^Page\s+(?:\d+\s+)?size:\s+([\d.]+)\s+x\s+([\d.]+)\s+pts/m.exec(output);
	const rotation = Number(/^Page\s+(?:\d+\s+)?rot:\s+(-?\d+)/m.exec(output)?.[1]);
	if (!pageCount || !size || !Number.isFinite(rotation)) throw new Error("无法读取 PDF 页数、尺寸或旋转角度。");
	let widthPt = Number(size[1]);
	let heightPt = Number(size[2]);
	if (!(widthPt > 0 && heightPt > 0)) throw new Error("PDF 页面尺寸无效。");
	if (rotation % 180 !== 0) [widthPt, heightPt] = [heightPt, widthPt];
	const longest = Math.max(widthPt, heightPt);
	const baseWidth = Math.ceil((widthPt / longest) * PDF_BASE_EDGE);
	const baseHeight = Math.ceil((heightPt / longest) * PDF_BASE_EDGE);
	return { page, pageCount, widthPt, heightPt, rotation, baseWidth, baseHeight };
}

export async function pdfPageText(file: string, page: number, signal: AbortSignal): Promise<string> {
	const bytes = await poppler(
		"pdftotext",
		[...pageRange(page), "-layout", "-nopgbrk", "-enc", "UTF-8", "-eol", "unix", file, "-"],
		signal,
	);
	return bytes.toString("utf8").trimEnd();
}

export async function renderPdf(
	file: string,
	page: number,
	signal: AbortSignal,
	longEdge: number,
	clip?: { x: number; y: number; width: number; height: number },
): Promise<Buffer> {
	// Match pdfinfo's visible page size, including documents with a smaller CropBox.
	const args = [...pageRange(page), "-singlefile", "-cropbox", "-scale-to", String(longEdge)];
	if (clip) args.push("-x", String(clip.x), "-y", String(clip.y), "-W", String(clip.width), "-H", String(clip.height));
	return poppler("pdftoppm", [...args, "-png", file], signal);
}
