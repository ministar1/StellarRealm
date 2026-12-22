import type { AgentToolResult } from "@earendil-works/pi-agent-core";
import type { JsonValue } from "@earendil-works/pi-ai";
import { type Static, Type } from "typebox";
import { renderPdfOverview } from "./pdf-overview.ts";
import { PDF_BASE_EDGE, pdfPageInfo, pdfPageText, renderPdf, resolvePdfFile } from "./render.ts";

const actions = [
	"open",
	"info",
	"render",
	"goto",
	"zoom",
	"crop",
	"overview",
	"next",
	"previous",
	"text",
	"close",
] as const;
const coordinate = Type.Integer({ minimum: 0, maximum: PDF_BASE_EDGE - 1 });
const length = Type.Integer({ minimum: 1, maximum: PDF_BASE_EDGE });
export const pdfParameters = Type.Object(
	{
		action: Type.Optional(Type.Unsafe<(typeof actions)[number]>({ type: "string", enum: actions })),
		path: Type.Optional(
			Type.String({ minLength: 1, description: "Project PDF. Omit to reuse the current document." }),
		),
		page: Type.Optional(
			Type.Integer({ minimum: 1, maximum: 2_147_483_647, description: "1-based page or first overview page." }),
		),
		scale: Type.Optional(
			Type.Number({
				minimum: 0.25,
				maximum: 4,
				description: "1 = 1600 px long edge. Crop defaults to 2. Use a smaller clip or scale above 16 megapixels.",
			}),
		),
		clip: Type.Optional(
			Type.Object(
				{ x: coordinate, y: coordinate, width: length, height: length },
				{
					additionalProperties: false,
					description:
						"Crop rectangle in 1× pixels from the visible top left, before scaling. See info for baseWidth and baseHeight.",
				},
			),
		),
		count: Type.Optional(Type.Integer({ minimum: 1, maximum: 12, description: "Overview page count (default 9)." })),
		offset: Type.Optional(Type.Integer({ minimum: 0, description: "For text, resume at the returned nextOffset." })),
	},
	{ additionalProperties: false },
);

type Input = Static<typeof pdfParameters>;
type PageInfo = Awaited<ReturnType<typeof pdfPageInfo>>;

export function pdfNeedsImage(action: Input["action"]): boolean {
	return action !== "info" && action !== "open" && action !== "text" && action !== "close";
}

function validate(args: Input) {
	const { action = "render", page, scale, clip, count } = args;
	if (action === "close" && Object.keys(args).length > 1) throw new Error("close 不接受其他参数。");
	if (action === "open" && !args.path) throw new Error("open 需要 path。");
	if (action === "goto" && !page) throw new Error("goto 需要 page。");
	if ((action === "next" || action === "previous") && page) throw new Error("连续翻页时请省略 page。");
	if (action === "zoom" && !scale) throw new Error("zoom 需要 scale。");
	if (scale !== undefined && !["render", "goto", "zoom", "crop", "next", "previous"].includes(action))
		throw new Error(`${action} 不接受 scale。`);
	if (action === "crop" && !clip) throw new Error("crop 需要 clip。");
	if (clip && action !== "crop") throw new Error("仅 crop 接受 clip。");
	if (count && action !== "overview") throw new Error("仅 overview 接受 count。");
	if (args.offset !== undefined && action !== "text") throw new Error("仅 text 接受 offset。");
}

function scaledClip(info: PageInfo, clip: Input["clip"], scale: number) {
	const { baseWidth, baseHeight } = info;
	if (clip && (clip.x + clip.width > baseWidth || clip.y + clip.height > baseHeight))
		throw new Error(`clip 超出当前页面的 1× 范围 ${baseWidth} × ${baseHeight}。请按左上角起算。`);
	const { x, y, width, height } = clip ?? { x: 0, y: 0, width: baseWidth, height: baseHeight };
	const left = Math.floor(x * scale);
	const top = Math.floor(y * scale);
	const w = Math.ceil((x + width) * scale) - left;
	const h = Math.ceil((y + height) * scale) - top;
	if (w * h > 16 * 1024 * 1024) throw new Error("渲染区域超过 16,777,216 像素。请降低 scale 或用 crop 选取局部。");
	return clip ? { x: left, y: top, width: w, height: h } : undefined;
}

function textResult(data: Record<string, JsonValue>, text = JSON.stringify(data)): AgentToolResult {
	return { content: [{ type: "text", text }], structuredContent: data, details: {} };
}

/** Keep only the last successfully delivered location. Never keep an open document or cache its contents. */
export class PdfSession {
	private current?: { sessionId: string; file: string; page: number };

	close() {
		this.current = undefined;
	}

	async run(
		args: Input,
		cwd: string,
		sessionId: string,
		signal: AbortSignal,
		image: (png: Buffer, note: string) => Promise<AgentToolResult>,
	): Promise<AgentToolResult> {
		validate(args);
		const { action = "render", path } = args;
		if (action === "close" || this.current?.sessionId !== sessionId) this.close();
		if (action === "close") return textResult({ closed: true });

		const input = path ?? this.current?.file;
		if (!input) throw new Error("尚未选择 PDF，请先提供 path。");
		const file = await resolvePdfFile(cwd, input);
		const currentPage = this.current?.file === file ? this.current.page : undefined;
		// Preserve preview_pdf({path}) = page 1 even if this file was previously viewed.
		let page = args.page ?? (path ? 1 : (currentPage ?? 1));
		if (action === "next" || action === "previous") {
			if (!currentPage) throw new Error("请先使用 info 或 render 选择要翻阅的 PDF。");
			page = currentPage + (action === "next" ? 1 : -1);
			if (page < 1) throw new Error("已经是 PDF 第一页。");
		}

		const info = await pdfPageInfo(file, page, signal);
		const label = `PDF 第 ${page}/${info.pageCount} 页`;
		let result: AgentToolResult;
		switch (action) {
			case "open":
			case "info":
				result = textResult(info);
				break;
			case "text": {
				const source = await pdfPageText(file, page, signal);
				const offset = args.offset ?? 0;
				if ((offset > 0 && offset >= source.length) || /[\uDC00-\uDFFF]/.test(source.charAt(offset)))
					throw new Error("offset 无效，请使用当前页上一次返回的 nextOffset。");
				let end = Math.min(offset + 16_384, source.length);
				if (/[\uDC00-\uDFFF]/.test(source.charAt(end))) end--;
				const text = source.slice(offset, end);
				const nextOffset = end < source.length ? end : null;
				const body = text || "此页没有可提取的文字，可能是扫描件或空白页。";
				const more = nextOffset ? `\n[本页有后续文字，使用 text 和 offset=${nextOffset} 继续读取。]` : "";
				result = textResult({ ...info, text, offset, nextOffset }, `${label}\n${body}${more}`);
				break;
			}
			case "overview": {
				const count = Math.min(args.count ?? 9, info.pageCount - page + 1);
				const png = await renderPdfOverview(page, count, (n, edge) => renderPdf(file, n, signal, edge));
				result = await image(
					png,
					`PDF 第 ${page}–${page + count - 1} 页，共 ${info.pageCount} 页。按行排列，图下为物理页码。`,
				);
				break;
			}
			default: {
				const edge = Math.round(PDF_BASE_EDGE * (args.scale ?? (args.clip ? 2 : 1)));
				const scale = edge / PDF_BASE_EDGE;
				const clip = scaledClip(info, args.clip, scale);
				const png = await renderPdf(file, page, signal, edge, clip);
				const note = `${label}，1× 尺寸 ${info.baseWidth} × ${info.baseHeight} px，${clip ? "局部" : "整页"}渲染倍率 ${scale}×。`;
				result = await image(png, note);
			}
		}
		signal.throwIfAborted();
		this.current = { sessionId, file, page };
		return result;
	}
}
