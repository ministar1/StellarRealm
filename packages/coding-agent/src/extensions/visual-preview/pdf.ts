import type { AgentToolResult } from "@earendil-works/pi-agent-core";
import type { JsonValue } from "@earendil-works/pi-ai";
import { type Static, Type } from "typebox";
import { renderPdfOverview } from "./pdf-overview.ts";
import { PDF_BASE_EDGE, pdfPageInfo, pdfPageText, renderPdf, resolvePdfFile } from "./render.ts";

const pageFields = ["path", "page"];
const renderFields = [...pageFields, "scale"];
const fields = {
	open: pageFields,
	info: pageFields,
	render: renderFields,
	goto: renderFields,
	zoom: renderFields,
	crop: [...renderFields, "clip"],
	overview: [...pageFields, "count"],
	next: ["path", "scale"],
	previous: ["path", "scale"],
	text: [...pageFields, "offset"],
	close: [],
} satisfies Record<string, string[]>;
const coordinate = Type.Integer({ minimum: 0, maximum: PDF_BASE_EDGE - 1 });
const length = Type.Integer({ minimum: 1, maximum: PDF_BASE_EDGE });
export const pdfParameters = Type.Object(
	{
		action: Type.Unsafe<keyof typeof fields>({ type: "string", enum: Object.keys(fields) }),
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
				description:
					"1 = 1600 px long edge. Persists across pages. Crop defaults to 2. Limit the rendered region to 16 megapixels.",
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
type PdfSource = Awaited<ReturnType<typeof resolvePdfFile>>;
type ImageResult = (png: Buffer, note: string, view: Record<string, JsonValue>) => Promise<AgentToolResult>;
const PAGE_CACHE_LIMIT = 32;

export function pdfNeedsImage(action: Input["action"]): boolean {
	return action !== "info" && action !== "open" && action !== "text" && action !== "close";
}

function validate(args: Input): void {
	const { action, page, scale, clip } = args;
	if (!Object.hasOwn(fields, action)) throw new Error("请指定有效的 PDF action。");
	const allowed: readonly string[] = fields[action];
	for (const key of Object.keys(args)) {
		if (key !== "action" && !allowed.includes(key)) throw new Error(`${action} 不接受参数 ${key}。`);
	}
	if (action === "open" && !args.path) throw new Error("open 需要 path。");
	if (action === "goto" && !page) throw new Error("goto 需要 page。");
	if (action === "zoom" && !scale) throw new Error("zoom 需要 scale。");
	if (action === "crop" && !clip) throw new Error("crop 需要 clip。");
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

interface DocumentView extends PdfSource {
	sessionId: string;
	input: string;
	pages: Map<number, PageInfo>;
	page: number;
	scale: number;
	clip?: Input["clip"];
}

/** Retain one view and bounded page metadata. Never keep document contents or an open file. */
export class PdfSession {
	private current?: DocumentView;

	close() {
		this.current = undefined;
	}

	async run(
		args: Input,
		cwd: string,
		sessionId: string,
		signal: AbortSignal,
		image: ImageResult,
	): Promise<AgentToolResult> {
		validate(args);
		const { action, path } = args;
		if (action === "close" || this.current?.sessionId !== sessionId) this.close();
		if (action === "close") return textResult({ closed: true });

		const input = path ?? this.current?.input;
		if (!input) throw new Error("尚未选择 PDF，请先提供 path。");
		let source = await resolvePdfFile(cwd, input);
		for (let attempt = 0; attempt < 2; attempt++) {
			signal.throwIfAborted();
			// Poppler reopens the file for each page. A rebuild may mix versions or fail mid-read.
			const read = await this.readView(args, source, signal, image).catch((error: unknown) => ({ error }));
			signal.throwIfAborted();
			const latest = await resolvePdfFile(cwd, input);
			signal.throwIfAborted();
			if (latest.file === source.file && latest.version === source.version) {
				if ("error" in read) throw read.error;
				this.current = { sessionId, input, ...source, ...read.view };
				return read.result;
			}
			source = latest;
		}
		throw new Error("读取期间 PDF 持续更新，请等待文件生成完成后重试。");
	}

	private async readView(args: Input, { file, version }: PdfSource, signal: AbortSignal, image: ImageResult) {
		const { action } = args;
		const document = this.current?.file === file ? this.current : undefined;
		const current = action === "open" ? undefined : document;
		const unchanged = document?.version === version;
		const pages = new Map(unchanged ? document.pages : undefined);
		async function readPage(n: number): Promise<PageInfo> {
			const cached = pages.get(n);
			if (cached) return cached;
			const oldest = pages.values().next().value;
			if (oldest && n > oldest.pageCount) throw new Error(`页码超出 PDF 范围，共 ${oldest.pageCount} 页。`);
			const info = await pdfPageInfo(file, n, signal);
			if (oldest && pages.size >= PAGE_CACHE_LIMIT) pages.delete(oldest.page);
			pages.set(n, info);
			return info;
		}

		let page = args.page ?? current?.page ?? 1;
		// Only correct an inherited position. An explicit invalid page must still fail.
		if (current && !unchanged && args.page === undefined && page > 1) {
			page = Math.min(page, (await readPage(1)).pageCount);
		}
		if (action === "next" || action === "previous") {
			if (!current) throw new Error("请先使用 open 或 render 选择要翻阅的 PDF。");
			page += action === "next" ? 1 : -1;
			if (page < 1) throw new Error("已经是 PDF 第一页。");
		}

		const info = await readPage(page);
		const edge = Math.round(PDF_BASE_EDGE * (args.scale ?? (action === "crop" ? 2 : (current?.scale ?? 1))));
		const scale = edge / PDF_BASE_EDGE;
		const keepClip = unchanged && current?.page === page && ["info", "text", "zoom"].includes(action);
		const clip = keepClip ? current.clip : args.clip;
		const view = { ...info, scale, clip: clip ?? null };
		const label = `PDF 第 ${page}/${info.pageCount} 页`;
		let result: AgentToolResult;
		switch (action) {
			case "open":
			case "info":
				result = textResult(view);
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
				result = textResult({ ...view, text, offset, nextOffset }, `${label}\n${body}${more}`);
				break;
			}
			case "overview": {
				const count = Math.min(args.count ?? 9, info.pageCount - page + 1);
				const png = await renderPdfOverview(page, count, (n, edge) => renderPdf(file, n, signal, edge));
				result = await image(
					png,
					`PDF 第 ${page}–${page + count - 1} 页，共 ${info.pageCount} 页。按行排列，图下为物理页码。`,
					{ ...view, count },
				);
				break;
			}
			default: {
				const png = await renderPdf(file, page, signal, edge, scaledClip(info, clip, scale));
				const note = `${label}，1× 尺寸 ${info.baseWidth} × ${info.baseHeight} px，${clip ? "局部" : "整页"}渲染倍率 ${scale}×。`;
				result = await image(png, note, view);
			}
		}
		return { result, view: { pages, page, scale, clip: clip && { ...clip } } };
	}
}
