import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall, type ToolResultMessage } from "@earendil-works/pi-ai";
import { expect, it } from "vitest";
import visualPreview from "../../src/extensions/visual-preview/index.ts";
import { createHarness, getMessageText } from "./harness.ts";

// Two different orientations make the selected page observable in the rendered PNG.
function twoPagePdf(): string {
	const text = "BT /F1 16 Tf 32 80 Td (Second page) Tj ET";
	const objects = [
		"<< /Type /Catalog /Pages 2 0 R >>",
		"<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] /MediaBox [0 0 300 400] >>",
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
	"keeps the PDF position across turns and failed navigation, and renders a scaled selection",
	async () => {
		const harness = await createHarness({ extensionFactories: [visualPreview] });
		try {
			const path = "two pages.pdf";
			writeFileSync(join(harness.tempDir, path), twoPagePdf(), "ascii");
			await harness.session.bindExtensions({});
			harness.setResponses([
				fauxAssistantMessage(fauxToolCall("preview_pdf", { path, page: 1 }), { stopReason: "toolUse" }),
				fauxAssistantMessage("Opened."),
			]);
			await harness.session.prompt("Preview the first page.");
			harness.setResponses([
				fauxAssistantMessage(
					[
						fauxToolCall("preview_pdf", { action: "next" }),
						fauxToolCall("preview_pdf", { action: "next" }),
						fauxToolCall("preview_pdf", { action: "text" }),
						fauxToolCall("preview_pdf", {
							action: "crop",
							clip: { x: 1300, y: 20, width: 200, height: 80 },
							scale: 2,
						}),
						fauxToolCall("preview_pdf", { action: "previous" }),
						fauxToolCall("preview_pdf", { action: "overview", page: 1, count: 2 }),
					],
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage("Reviewed."),
			]);
			await harness.session.prompt("Check both pages.");
			const [first, second, pastEnd, text, crop, previous, overview] = harness.session.messages.filter(
				(message) => message.role === "toolResult",
			);
			expect(pastEnd.isError).toBe(true);
			expect(getMessageText(text)).toContain("Second page");
			expect([first, second, crop, previous].map(dimensions)).toEqual([
				[1200, 1600],
				[1600, 1200],
				[400, 160],
				[1200, 1600],
			]);
			expect(overview.content.some((block) => block.type === "image")).toBe(true);
		} finally {
			harness.cleanup();
		}
	},
	30_000,
);
