import { once } from "node:events";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { chromium } from "playwright-core";
import { expect, it, vi } from "vitest";
import { CONFIG_DIR_NAME } from "../../src/config.ts";
import toolSearch from "../../src/extensions/tool-search/index.ts";
import visualPreview from "../../src/extensions/visual-preview/index.ts";
import { createHarness, getMessageText, getToolResult } from "./harness.ts";

const extensionFactories = [
	{ factory: visualPreview, path: "builtin:visual-preview" },
	{ factory: toolSearch, path: "builtin:tool-search" },
];

it("honors old screenshot exclusions and never previews a changed PDF automatically", async () => {
	const harness = await createHarness({ extensionFactories, excludedToolNames: ["screenshot_web"] });
	try {
		await harness.session.bindExtensions({});
		harness.session.setProjectPlugin("pdf", true);
		const configDir = join(harness.tempDir, CONFIG_DIR_NAME);
		mkdirSync(configDir, { recursive: true });
		writeFileSync(join(configDir, "visual-preview.json"), JSON.stringify({ targets: [{ path: "out.pdf" }] }));
		harness.setResponses([
			fauxAssistantMessage(fauxToolCall("write", { path: "out.pdf", content: "placeholder" }), {
				stopReason: "toolUse",
			}),
			fauxAssistantMessage("Done."),
		]);
		await harness.session.prompt("Write the file.");
		const tools = harness.session.getActiveToolNames();
		expect(tools.filter((name) => ["browser", "screenshot_web", "pdf", "preview_pdf"].includes(name))).toEqual([
			"pdf",
		]);
		expect(harness.session.messages.map((m) => m.role)).toEqual([
			"system",
			"user",
			"assistant",
			"toolResult",
			"assistant",
		]);
	} finally {
		harness.cleanup();
	}
});

// Run with a local browser if available, without downloading anything in the test suite.
const testBrowser = process.env.STELLAR_CHROMIUM_PATH || chromium.executablePath();
it.runIf(process.env.STELLAR_CHROMIUM_PATH || existsSync(testBrowser))(
	"interacts across turns, asserts and captures only on request",
	async () => {
		const harness = await createHarness({ extensionFactories });
		const server = createServer((_request, response) => {
			response.setHeader("Content-Type", "text/html");
			response.end(`<input type="password" value="private-fixture"><input id="name">
			<button onclick="document.querySelector('output').innerText = document.querySelector('#name').value;
				setTimeout(() => document.querySelector('span').remove(), 300); console.error('fixture')">Show</button>
			<span class="status">Pending</span><output class="status"></output>`);
		});
		try {
			vi.stubEnv("STELLAR_CHROMIUM_PATH", testBrowser);
			server.listen(0, "127.0.0.1");
			await once(server, "listening");
			const address = server.address();
			if (!address || typeof address === "string") throw new Error("Missing test server address");
			const url = `http://127.0.0.1:${address.port}/`;
			await harness.session.bindExtensions({});
			harness.setResponses([
				fauxAssistantMessage(fauxToolCall("tool_search", { query: "browser", limit: 1 }), {
					stopReason: "toolUse",
				}),
				fauxAssistantMessage(fauxToolCall("browser", { action: "open", url }), { stopReason: "toolUse" }),
				fauxAssistantMessage("Ready."),
			]);
			await harness.session.prompt("Open the local page.");
			const snapshot = getMessageText(getToolResult(harness, "browser"));
			expect(snapshot).not.toContain("private-fixture");
			const ref = snapshot.match(/button "Show".*?\[ref=(\w+)\]/)?.[1];
			if (!ref) throw new Error(`Missing button ref in snapshot: ${snapshot}`);
			harness.setResponses([
				fauxAssistantMessage(
					[
						fauxToolCall("browser", { action: "fill", selector: "#name", value: "Ada" }),
						fauxToolCall("browser", { action: "click", ref }),
						fauxToolCall("browser", { action: "assert", selector: ".status", check: "text", expected: "Ada" }),
						fauxToolCall("browser", { action: "screenshot", selector: "output" }),
						fauxToolCall("browser", {
							action: "assert",
							selector: "output",
							check: "text",
							expected: "Grace",
							timeoutMs: 100,
						}),
						fauxToolCall("browser", { action: "assert", selector: "input", check: "visible", timeoutMs: 100 }),
						fauxToolCall("browser", { action: "checkpoint" }),
						fauxToolCall("browser", { action: "reload" }),
						fauxToolCall("browser", { action: "assert", check: "noConsoleErrors", scope: "navigation" }),
						fauxToolCall("browser", { action: "assert", check: "noConsoleErrors", scope: "checkpoint" }),
						fauxToolCall("browser", { action: "clear" }),
						fauxToolCall("browser", { action: "console" }),
						fauxToolCall("browser", { action: "close" }),
					],
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage("Checked."),
			]);
			await harness.session.prompt("Test the form.");
			const results = harness.session.messages
				.filter((m) => m.role === "toolResult")
				.filter((m) => m.toolName === "browser");
			expect(results.filter((m) => m.isError)).toEqual([results[5], results[6]]);
			expect(results.filter((m) => m.content.some((block) => block.type === "image"))).toEqual([results[4]]);
			expect(JSON.parse(getMessageText(results[5]))).toMatchObject({
				selector: "output",
				actual: "Ada",
				passed: false,
			});
			expect(JSON.parse(getMessageText(results[6]))).toMatchObject({
				selector: "input",
				count: 2,
				actual: null,
				passed: false,
			});
			expect(JSON.parse(getMessageText(results.at(-2)))).toMatchObject({ errors: 1, messages: [] });
		} finally {
			vi.unstubAllEnvs();
			harness.cleanup();
			server.close();
		}
	},
	30_000,
);
