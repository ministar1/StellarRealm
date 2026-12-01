import { Type } from "typebox";
import type { ExtensionAPI, ExtensionContext } from "../../core/extensions/types.ts";
import { processImage } from "../../utils/image-process.ts";
import { registerAutoPreview } from "./auto-preview.ts";
import { renderPdf, renderWeb } from "./render.ts";

const outputSchema = Type.Object({
	type: Type.Literal("image"),
	data: Type.String(),
	mimeType: Type.String(),
	note: Type.String(),
});

export default function visualPreview(pi: ExtensionAPI) {
	async function preview(
		ctx: ExtensionContext,
		signal: AbortSignal | undefined,
		render: (stop: AbortSignal) => Promise<Buffer>,
	) {
		if (!ctx.isProjectTrusted()) throw new Error("视觉预览需要在受信任的本地项目中运行。");
		const images = pi.getSettings().images;
		if (images?.blockImages || (ctx.model && !ctx.model.input.includes("image"))) {
			throw new Error("视觉预览需要启用图片输入，并选择支持图片的模型。");
		}

		const deadline = AbortSignal.timeout(30_000);
		const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
		const bytes = await render(stop);
		stop.throwIfAborted();
		// Use the same conversion and model-specific resize profile as the read tool.
		const result = await processImage(bytes, "image/png", {
			autoResizeImages: images?.autoResize,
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
		name: "screenshot_web",
		label: "网页截图",
		description: "打开可信的本地开发网页，返回桌面视口截图。可使用 CSS 选择器 ready 等待目标内容可见。",
		promptSnippet: "Inspect the rendered desktop view of a local development page",
		promptGuidelines: [
			"For visual layout or clipping issues, inspect the affected page state. Once a batch of visible changes is ready, check it again. Use a ready selector for asynchronous content.",
		],
		parameters: Type.Object({ url: Type.String(), ready: Type.Optional(Type.String()) }),
		outputSchema,
		async execute(_id, { url, ready }, signal, _update, ctx) {
			return preview(ctx, signal, (stop) => renderWeb(url, ready, stop));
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
			return preview(ctx, signal, (stop) => renderPdf(ctx.cwd, path, page, stop));
		},
	});
	registerAutoPreview(pi);
}
