import { loadPhoton, type PhotonImageType } from "../../utils/photon.ts";

/** Compose a row-major sheet of up to twelve pages, with labels outside the page images. */
export async function renderPdfOverview(
	firstPage: number,
	count: number,
	renderThumbnail: (page: number, longEdge: number) => Promise<Buffer>,
): Promise<Buffer> {
	const photon = await loadPhoton();
	if (!photon) throw new Error("无法加载 Photon，不能生成 PDF 缩略图总览。");
	const columns = Math.ceil(Math.sqrt(count));
	const rows = Math.ceil(count / columns);
	const margin = 12;
	const footer = 42;
	const edge = Math.min(800, Math.floor((2000 - margin) / columns) - footer);
	const pages: PhotonImageType[] = [];
	let sheet: PhotonImageType | undefined;
	try {
		// Render serially to limit concurrent Poppler processes. Fit the grid to the actual page orientations.
		for (let i = 0; i < count; i++) {
			const png = await renderThumbnail(firstPage + i, edge);
			pages.push(photon.PhotonImage.new_from_byteslice(png));
		}
		const cellWidth = Math.max(128, ...pages.map((page) => page.get_width())) + margin;
		const cellHeight = Math.max(...pages.map((page) => page.get_height())) + footer;
		const width = columns * cellWidth + margin;
		const height = rows * cellHeight + margin;
		sheet = new photon.PhotonImage(Buffer.alloc(width * height * 4, Buffer.from([44, 51, 61, 255])), width, height);
		for (const [i, page] of pages.entries()) {
			const center = margin + (i % columns) * cellWidth + (cellWidth - margin) / 2;
			const top = margin + Math.floor(i / columns) * cellHeight;
			const x = Math.floor(center - page.get_width() / 2);
			const y = top + Math.floor((cellHeight - footer - page.get_height()) / 2);
			photon.watermark(sheet, page, BigInt(x), BigInt(y));
			const label = String(firstPage + i);
			photon.draw_text(sheet, label, Math.floor(center - label.length * 6), top + cellHeight - footer + 5, 24);
		}
		return Buffer.from(sheet.get_bytes());
	} finally {
		for (const page of pages) page.free();
		sheet?.free();
	}
}
