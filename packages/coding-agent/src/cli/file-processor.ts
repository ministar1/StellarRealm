/**
 * Process @file CLI arguments into text content and image attachments
 */

import { createReadStream } from "node:fs";
import { access, readFile, stat } from "node:fs/promises";
import type { ImageContent } from "@earendil-works/pi-ai";
import chalk from "chalk";
import { resolve } from "path";
import { resolveReadPath } from "../core/tools/path-utils.ts";
import { processImage } from "../utils/image-process.ts";
import { detectSupportedImageMimeTypeFromFile } from "../utils/mime.ts";

export interface ProcessedFiles {
	text: string;
	images: ImageContent[];
}

export interface ProcessFileOptions {
	/** Whether to auto-resize images. Default: true */
	autoResizeImages?: boolean;
}

// PDF and ZIP headers can look like valid UTF-8, even in a binary document.
const BINARY_SIGNATURES = ["%PDF-", "PK\x03\x04", "PK\x05\x06", "PK\x07\x08"];

/** Stop reading at the first binary chunk. The decoder preserves split characters and removes a leading BOM. */
async function readTextAttachment(path: string): Promise<string | undefined> {
	const decoder = new TextDecoder("utf-8", { fatal: true });
	let content = "";
	try {
		for await (const chunk of createReadStream(path)) {
			if (chunk.includes(0)) return undefined;
			const part = decoder.decode(chunk, { stream: true });
			if (!content && BINARY_SIGNATURES.some((signature) => part.startsWith(signature))) return undefined;
			content += part;
		}
		return content + decoder.decode();
	} catch (error) {
		if (error instanceof TypeError && "code" in error && error.code === "ERR_ENCODING_INVALID_ENCODED_DATA") {
			return undefined;
		}
		throw error;
	}
}

/** Process @file arguments into text, binary file references and image attachments. */
export async function processFileArguments(fileArgs: string[], options?: ProcessFileOptions): Promise<ProcessedFiles> {
	const autoResizeImages = options?.autoResizeImages ?? true;
	let text = "";
	const images: ImageContent[] = [];

	for (const fileArg of fileArgs) {
		// Expand and resolve path (handles ~ expansion and macOS screenshot Unicode spaces)
		const absolutePath = resolve(resolveReadPath(fileArg, process.cwd()));

		// Check if file exists
		try {
			await access(absolutePath);
		} catch {
			console.error(chalk.red(`Error: File not found: ${absolutePath}`));
			process.exit(1);
		}

		// Check if file is empty
		const stats = await stat(absolutePath);
		if (stats.size === 0) {
			// Skip empty files
			continue;
		}

		const mimeType = await detectSupportedImageMimeTypeFromFile(absolutePath);

		if (mimeType) {
			// Handle image file
			const content = await readFile(absolutePath);
			const processed = await processImage(content, mimeType, { autoResizeImages });

			if (!processed.ok) {
				text += `<file name="${absolutePath}">${processed.message}</file>\n`;
				continue;
			}

			const attachment: ImageContent = {
				type: "image",
				mimeType: processed.mimeType,
				data: processed.data,
			};
			images.push(attachment);

			// Add text reference to image with optional processing hints
			if (processed.hints.length > 0) {
				text += `<file name="${absolutePath}">${processed.hints.join("\n")}</file>\n`;
			} else {
				text += `<file name="${absolutePath}"></file>\n`;
			}
		} else {
			try {
				const content = await readTextAttachment(absolutePath);
				text +=
					content === undefined
						? `<file name="${absolutePath}">Binary file (${stats.size} bytes). Contents omitted.</file>\n`
						: `<file name="${absolutePath}">\n${content}\n</file>\n`;
			} catch (error: unknown) {
				const message = error instanceof Error ? error.message : String(error);
				console.error(chalk.red(`Error: Could not read file ${absolutePath}: ${message}`));
				process.exit(1);
			}
		}
	}

	return { text, images };
}
