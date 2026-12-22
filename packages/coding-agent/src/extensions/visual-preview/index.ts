import { join } from "node:path";
import { Type } from "typebox";
import { getDocsPath } from "../../config.ts";
import type { ExtensionAPI, ExtensionContext } from "../../core/extensions/types.ts";
import { processImage } from "../../utils/image-process.ts";
import { BrowserSession, browserParameters } from "./browser.ts";
import { PdfSession, pdfNeedsImage, pdfParameters } from "./pdf.ts";
import { previewSkillTools } from "./skills.ts";

const outputSchema = Type.Object({
	type: Type.Literal("image"),
	data: Type.String(),
	mimeType: Type.String(),
	note: Type.String(),
});

export default function visualPreview(pi: ExtensionAPI) {
	const browser = new BrowserSession();
	const pdf = new PdfSession();
	pi.on("session_shutdown", () => {
		pdf.close();
		return browser.shutdown();
	});
	pi.on("resources_discover", (_event, ctx) => {
		if (!ctx.isProjectTrusted()) return;
		// Discovery runs only at startup and reload. Select active skills when building each prompt.
		const registered = new Set(pi.getAllTools().map((tool) => tool.name));
		const commands = pi.getCommands();
		const skillPaths: string[] = [];
		for (const [name, tool] of previewSkillTools) {
			if (registered.has(tool) && !commands.some((command) => command.name === `skill:${name}`)) {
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

	async function imageResult(ctx: ExtensionContext, stop: AbortSignal, bytes: Buffer, caption?: string) {
		stop.throwIfAborted();
		// Use the same conversion and model-specific resize profile as the read tool.
		const result = await processImage(bytes, "image/png", {
			autoResizeImages: pi.getSettings().images?.autoResize,
			resizeOptions: ctx.model?.inputLimits?.images?.resize,
		});
		stop.throwIfAborted();
		if (!result.ok) throw new Error(result.message);
		const image = { type: "image" as const, data: result.data, mimeType: result.mimeType };
		const note = [caption, ...result.hints].filter(Boolean).join("\n");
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
		name: "pdf",
		label: "PDF 阅读器",
		description:
			"Review a project PDF. open requires path and resets the view. info returns page count, dimensions, scale and clip. text extracts one page without OCR. overview shows numbered thumbnails starting at page. render shows the full page. goto (requires page), next and previous keep the zoom and show full pages. crop selects a clip. zoom changes scale for the current selection or page. Omit path and page to reuse the last successful view. close clears it.",
		promptSnippet: "Inspect PDF pages, thumbnails and magnified regions or extract page text",
		promptGuidelines: [
			"For PDF layout, pagination, charts or scans, inspect the relevant page. Inspect it again after regenerating the PDF if no current preview has been returned.",
		],
		executionMode: "sequential",
		parameters: pdfParameters,
		outputSchema: Type.Union([outputSchema, Type.Object({}, { additionalProperties: true })]),
		annotations: { readOnlyHint: true, openWorldHint: false },
		async execute(_id, args, signal, _update, ctx) {
			const stop = start(ctx, signal, pdfNeedsImage(args.action));
			return pdf.run(args, ctx.cwd, ctx.sessionManager.getSessionId(), stop, async (bytes, note, view) => {
				const result = await imageResult(ctx, stop, bytes, note);
				return { ...result, structuredContent: { ...view, ...result.structuredContent } };
			});
		},
	});
}
