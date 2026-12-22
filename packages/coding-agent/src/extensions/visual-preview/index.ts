import { join } from "node:path";
import { Type } from "typebox";
import { getDocsPath } from "../../config.ts";
import type { ExtensionAPI, ExtensionContext } from "../../core/extensions/types.ts";
import { processImage } from "../../utils/image-process.ts";
import { BrowserSession, browserParameters } from "./browser.ts";
import { renderPdf } from "./render.ts";

const outputSchema = Type.Object({
	type: Type.Literal("image"),
	data: Type.String(),
	mimeType: Type.String(),
	note: Type.String(),
});

export default function visualPreview(pi: ExtensionAPI) {
	const browser = new BrowserSession();
	pi.on("session_shutdown", () => browser.shutdown());
	pi.on("resources_discover", (_event, ctx) => {
		if (!ctx.isProjectTrusted()) return;
		const active = pi.getActiveTools();
		const commands = pi.getCommands();
		const skillPaths: string[] = [];
		for (const [tool, name] of [
			["browser", "web-testing"],
			["preview_pdf", "pdf-review"],
		]) {
			if (active.includes(tool) && !commands.some((command) => command.name === `skill:${name}`)) {
				skillPaths.push(join(getDocsPath(), "skills", name, "SKILL.md"));
			}
		}
		return { skillPaths };
	});

	function start(ctx: ExtensionContext, signal: AbortSignal | undefined, needsImage: boolean) {
		if (!ctx.isProjectTrusted()) throw new Error("浏览器和 PDF 预览需要在受信任的本地项目中运行。");
		if (needsImage && (pi.getSettings().images?.blockImages || (ctx.model && !ctx.model.input.includes("image")))) {
			throw new Error("截图和 PDF 预览需要启用图片输入，并选择支持图片的模型。");
		}
		const deadline = AbortSignal.timeout(30_000);
		return signal ? AbortSignal.any([signal, deadline]) : deadline;
	}

	async function imageResult(ctx: ExtensionContext, stop: AbortSignal, bytes: Buffer) {
		stop.throwIfAborted();
		// Use the same conversion and model-specific resize profile as the read tool.
		const result = await processImage(bytes, "image/png", {
			autoResizeImages: pi.getSettings().images?.autoResize,
			resizeOptions: ctx.model?.inputLimits?.images?.resize,
		});
		stop.throwIfAborted();
		if (!result.ok) throw new Error(result.message);
		const image = { type: "image" as const, data: result.data, mimeType: result.mimeType };
		const note = result.hints.join("\n");
		return {
			content: note ? [{ type: "text" as const, text: note }, image] : [image],
			structuredContent: { ...image, note },
			details: {},
		};
	}

	pi.registerTool({
		name: "browser",
		label: "本地浏览器",
		description:
			"Test a running local site in a 1280×800 Chromium tab. open starts fresh, goto navigates in-place. Navigation and snapshot return a compact accessibility tree. Use ref or selector to inspect or interact. wait waits for visibility. assert retries until expected matches, except noConsoleErrors checks immediately. Failed assertions reject in codemode. console and network show recent events. checkpoint marks a new diagnostic interval. clear also removes recent logs, preserving cumulative error counts. screenshot captures the viewport, element or clip, or a separate page with url. close releases the tab.",
		promptSnippet: "Interact with and test a local web page, inspect structure or capture a screenshot",
		promptGuidelines: [
			"Verify affected web behavior in the browser. Refresh snapshot refs after page changes and use screenshots for visual checks.",
		],
		executionMode: "sequential",
		parameters: browserParameters,
		outputSchema: Type.Union([outputSchema, Type.Object({}, { additionalProperties: true })]),
		async execute(_id, args, signal, _update, ctx) {
			const stop = start(ctx, signal, args.action === "screenshot");
			const result = await browser.run(args, ctx.sessionManager.getSessionId(), stop);
			stop.throwIfAborted();
			return Buffer.isBuffer(result) ? imageResult(ctx, stop, result) : result;
		},
	});
	pi.registerTool({
		name: "preview_pdf",
		label: "PDF 页面预览",
		description: "将当前项目中 PDF 的指定页渲染为图片。页码从 1 开始，默认第 1 页。",
		promptSnippet: "Inspect one rendered page of a local PDF",
		promptGuidelines: [
			"For PDF layout, pagination, charts or scans, inspect the relevant page. Inspect it again after regenerating the PDF if no current preview has been returned.",
		],
		parameters: Type.Object({
			path: Type.String(),
			page: Type.Optional(Type.Integer({ minimum: 1, maximum: 2_147_483_647 })),
		}),
		outputSchema,
		annotations: { readOnlyHint: true, openWorldHint: false },
		async execute(_id, { path, page = 1 }, signal, _update, ctx) {
			const stop = start(ctx, signal, true);
			return imageResult(ctx, stop, await renderPdf(ctx.cwd, path, page, stop));
		},
	});
}
