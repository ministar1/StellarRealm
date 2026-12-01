import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall, type ImageContent } from "@earendil-works/pi-ai";
import { expect, it, vi } from "vitest";
import { CONFIG_DIR_NAME } from "../../src/config.ts";
import visualPreview from "../../src/extensions/visual-preview/index.ts";
import * as renderer from "../../src/extensions/visual-preview/render.ts";
import { createHarness } from "./harness.ts";

it("delivers the changed page to the next model request through the session's tool permissions", async () => {
	const allowed = "http://localhost:5173/dashboard";
	const blocked = "http://localhost:5173/private";
	const image: ImageContent = {
		type: "image",
		mimeType: "image/png",
		data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
	};
	const render = vi.spyOn(renderer, "renderWeb").mockResolvedValue(Buffer.from(image.data, "base64"));
	const received: ImageContent[] = [];
	const harness = await createHarness({
		extensionFactories: [
			visualPreview,
			(pi) => {
				pi.on("tool_call", (event) => {
					if (event.toolName === "screenshot_web" && event.input.url === blocked) {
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
			({ messages }) => {
				for (const message of messages) {
					if (message.role === "user" && Array.isArray(message.content)) {
						received.push(...message.content.filter((item) => item.type === "image"));
					}
				}
				return fauxAssistantMessage("Reviewed the dashboard.");
			},
		]);
		await harness.session.prompt("Change the heading color.");
		const rendered = render.mock.calls.map(([url]) => url);
		expect({ rendered, received }).toEqual({ rendered: [allowed], received: [image] });
	} finally {
		render.mockRestore();
		harness.cleanup();
	}
});
