import { spawnSync } from "node:child_process";
import { renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall, type ToolResultMessage } from "@earendil-works/pi-ai";
import { expect, it, vi } from "vitest";
import toolSearch from "../../src/extensions/tool-search/index.ts";
import visualPreview from "../../src/extensions/visual-preview/index.ts";
import * as render from "../../src/extensions/visual-preview/render.ts";
import { createHarness, getMessageText, getToolResult } from "./harness.ts";

// Two different orientations make the selected page observable in the rendered PNG.
function samplePdf(pages: 1 | 2): string {
	const text = "BT /F1 16 Tf 32 80 Td (Second page) Tj ET";
	const objects = [
		"<< /Type /Catalog /Pages 2 0 R >>",
		`<< /Type /Pages /Count ${pages} /Kids [3 0 R${pages === 2 ? " 4 0 R" : ""}] /MediaBox [0 0 300 400] >>`,
		"<< /Type /Page /Parent 2 0 R /Resources << >> >>",
		"<< /Type /Page /Parent 2 0 R /Rotate 90 /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>",
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
		`<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
	];
	let pdf = "%PDF-1.4\n";
	const offsets = ["0000000000 65535 f "];
	for (const [index, object] of objects.entries()) {
		offsets.push(`${pdf.length.toString().padStart(10, "0")} 00000 n `);
		pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
	}
	return `${pdf}xref\n0 ${offsets.length}\n${offsets.join("\n")}\ntrailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`;
}

function dimensions(result: ToolResultMessage) {
	const image = result.content.find((block) => block.type === "image");
	if (!image) throw new Error(`Missing PDF preview: ${getMessageText(result)}`);
	const png = Buffer.from(image.data, "base64");
	return [png.readUInt32BE(16), png.readUInt32BE(20)];
}

const hasPoppler = ["pdfinfo", "pdftoppm", "pdftotext"].every(
	(command) => spawnSync(command, ["-v"], { windowsHide: true, timeout: 5000 }).status === 0,
);

it.runIf(hasPoppler)(
	"keeps the PDF view across turns and failed navigation, and zooms a selection until turning the page",
	async () => {
		const harness = await createHarness({
			extensionFactories: [
				{ factory: visualPreview, path: "builtin:visual-preview" },
				{ factory: toolSearch, path: "builtin:tool-search" },
			],
		});
		try {
			const path = "two pages.pdf";
			writeFileSync(join(harness.tempDir, path), samplePdf(2), "ascii");
			await harness.session.bindExtensions({});
			harness.setResponses([
				fauxAssistantMessage(fauxToolCall("tool_search", { query: "pdf", limit: 1 }), { stopReason: "toolUse" }),
				fauxAssistantMessage(
					[fauxToolCall("pdf", { path, page: 1 }), fauxToolCall("pdf", { action: "render", path, page: 1 })],
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage("Opened."),
			]);
			await harness.session.prompt("Preview the first page.");
			harness.setResponses([
				fauxAssistantMessage(
					[
						fauxToolCall("pdf", { action: "next" }),
						fauxToolCall("pdf", { action: "next" }),
						fauxToolCall("pdf", { action: "text" }),
						fauxToolCall("pdf", {
							action: "crop",
							clip: { x: 1300, y: 20, width: 200, height: 80 },
							scale: 2,
						}),
						fauxToolCall("pdf", { action: "zoom", scale: 0.5 }),
						fauxToolCall("pdf", { action: "previous" }),
						fauxToolCall("pdf", { action: "overview", page: 1, count: 2 }),
					],
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage("Reviewed."),
			]);
			await harness.session.prompt("Check both pages.");
			const [search, missingAction, first, second, pastEnd, text, crop, zoom, previous, overview] =
				harness.session.messages.filter((message) => message.role === "toolResult");
			expect(search.details).toEqual({ loaded: ["pdf"] });
			expect(missingAction.isError).toBe(true);
			expect(getMessageText(missingAction)).toContain("action");
			expect(pastEnd.isError).toBe(true);
			expect(getMessageText(text)).toContain("Second page");
			expect([first, second, crop, zoom, previous].map(dimensions)).toEqual([
				[1200, 1600],
				[1600, 1200],
				[400, 160],
				[100, 40],
				[600, 800],
			]);
			expect(overview.content.some((block) => block.type === "image")).toBe(true);
		} finally {
			harness.cleanup();
		}
	},
	30_000,
);

it.runIf(hasPoppler)(
	"retries an overview after a rebuild and keeps the last successful view if the file keeps changing",
	async () => {
		const harness = await createHarness({ extensionFactories: [visualPreview] });
		const renderPage = render.renderPdf;
		const path = "report.pdf";
		const file = join(harness.tempDir, path);
		const pdf = samplePdf(2);
		const rotated = pdf.replace("300 400", "400 300");
		const replacements = [rotated];
		const renderer = vi.spyOn(render, "renderPdf").mockImplementation(async (...args) => {
			const png = await renderPage(...args);
			const replacement = replacements.shift();
			if (replacement) {
				// Change both orientations between thumbnails, as an atomic compiler update would.
				writeFileSync(`${file}.tmp`, replacement, "ascii");
				renameSync(`${file}.tmp`, file);
			}
			return png;
		});
		try {
			writeFileSync(file, pdf, "ascii");
			await harness.session.bindExtensions({});
			harness.setResponses([
				fauxAssistantMessage(
					[fauxToolCall("pdf", { action: "overview", path }), fauxToolCall("pdf", { action: "overview" })],
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage("Reviewed."),
			]);
			await harness.session.prompt("Check both pages twice.");
			const [rebuilt, stable] = harness.session.messages.filter((m) => m.role === "toolResult");
			expect(dimensions(rebuilt)).toEqual(dimensions(stable));

			replacements.push(pdf, rotated);
			harness.setResponses([
				fauxAssistantMessage(
					[fauxToolCall("pdf", { action: "next", scale: 0.5 }), fauxToolCall("pdf", { action: "info" })],
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage("Checked."),
			]);
			await harness.session.prompt("Turn the page and check the current view.");
			const [failed, info] = harness.session.messages.filter((m) => m.role === "toolResult").slice(-2);
			expect(getMessageText(failed)).toContain("持续更新");
			expect(JSON.parse(getMessageText(info))).toMatchObject({ page: 1, scale: 1 });
		} finally {
			renderer.mockRestore();
			harness.cleanup();
		}
	},
);

it.runIf(hasPoppler)(
	"reuses page metadata until the file changes and corrects a text-only reader's position",
	async () => {
		const harness = await createHarness({
			extensionFactories: [visualPreview],
			models: [{ id: "text", input: ["text"] }],
		});
		const pageInfo = vi.spyOn(render, "pdfPageInfo");
		try {
			const path = "report.pdf";
			const file = join(harness.tempDir, path);
			writeFileSync(file, samplePdf(2), "ascii");
			await harness.session.bindExtensions({});
			harness.setResponses([
				fauxAssistantMessage(
					[
						fauxToolCall("pdf", { action: "open", path, page: 2 }),
						fauxToolCall("pdf", { action: "info", path }),
						fauxToolCall("pdf", { action: "text" }),
					],
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage("Read."),
			]);
			await harness.session.prompt("Read page two.");
			expect(getMessageText(getToolResult(harness, "pdf"))).toContain("Second page");
			expect(pageInfo).toHaveBeenCalledTimes(1);

			writeFileSync(file, samplePdf(1), "ascii");
			harness.setResponses([
				fauxAssistantMessage(fauxToolCall("pdf", { action: "info" }), { stopReason: "toolUse" }),
				fauxAssistantMessage("Checked."),
			]);
			await harness.session.prompt("Check the regenerated PDF.");
			expect(JSON.parse(getMessageText(getToolResult(harness, "pdf")))).toMatchObject({
				page: 1,
				pageCount: 1,
				baseWidth: 1200,
				baseHeight: 1600,
				scale: 1,
				clip: null,
			});
		} finally {
			pageInfo.mockRestore();
			harness.cleanup();
		}
	},
);
