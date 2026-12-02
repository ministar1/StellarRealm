import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall, type ImageContent, type TranscriptContext } from "@earendil-works/pi-ai";
import { expect, it, vi } from "vitest";
import { CONFIG_DIR_NAME } from "../../src/config.ts";
import visualPreview from "../../src/extensions/visual-preview/index.ts";
import * as renderer from "../../src/extensions/visual-preview/render.ts";
import { createHarness } from "./harness.ts";

it("retries a changed page and delivers a late rebuild while respecting a blocked route", async () => {
	const allowed = "http://localhost:5173/dashboard";
	const blocked = "http://localhost:5173/private";
	const image: ImageContent = {
		type: "image",
		mimeType: "image/png",
		data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
	};
	const rebuilt: ImageContent = {
		...image,
		data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAX+XDSwAAAABJRU5ErkJggg==",
	};
	const render = vi
		.spyOn(renderer, "renderWeb")
		.mockRejectedValueOnce(new Error("The development server is starting"))
		.mockResolvedValueOnce(Buffer.from(image.data, "base64"))
		.mockResolvedValue(Buffer.from(rebuilt.data, "base64"));
	const received: ImageContent[][] = [];
	function inspect({ messages }: TranscriptContext) {
		const last = messages.at(-1);
		received.push(
			last?.role === "user" && Array.isArray(last.content) ? last.content.filter((c) => c.type === "image") : [],
		);
		return fauxAssistantMessage("Reviewed the available preview.");
	}
	let denials = 0;
	const harness = await createHarness({
		extensionFactories: [
			visualPreview,
			(pi) => {
				pi.on("tool_call", (event) => {
					if (event.toolName === "screenshot_web" && event.input.url === blocked) {
						denials++;
						return { block: true, reason: "Private route" };
					}
				});
			},
		],
	});
	try {
		const configDir = join(harness.tempDir, CONFIG_DIR_NAME);
		mkdirSync(configDir, { recursive: true });
		writeFileSync(
			join(configDir, "visual-preview.json"),
			JSON.stringify({ targets: [allowed, blocked].map((url) => ({ url, watch: ["app.css"] })) }),
		);
		await harness.session.bindExtensions({});
		harness.setResponses([
			fauxAssistantMessage(fauxToolCall("write", { path: "app.css", content: "h1 { color: navy; }" }), {
				stopReason: "toolUse",
			}),
			inspect,
			inspect,
			inspect,
		]);
		await harness.session.prompt("Change the heading color.");
		const rendered = render.mock.calls.map(([url]) => url);
		expect({ rendered, received, denials }).toEqual({
			rendered: [allowed, allowed, allowed],
			received: [[], [image], [rebuilt]],
			denials: 1,
		});
	} finally {
		render.mockRestore();
		harness.cleanup();
	}
});
