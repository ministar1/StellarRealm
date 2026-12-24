import { join } from "node:path";
import { fauxAssistantMessage, type TranscriptContext } from "@earendil-works/pi-ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAgentSession } from "../../src/core/sdk.ts";
import { SessionManager } from "../../src/core/session-manager.ts";
import { createTestResourceLoader } from "../utilities.ts";
import { createHarness, getMessageText, type Harness } from "./harness.ts";

describe("OpenAI session compaction", () => {
	let harness: Harness;
	afterEach(() => {
		vi.restoreAllMocks();
		harness?.cleanup();
	});

	const output = [
		{ type: "message", role: "user", content: [{ type: "input_text", text: "retained by OpenAI" }] },
		{ type: "compaction", id: "cmp_1", encrypted_content: "opaque-checkpoint" },
	];

	async function compactHistory(original: string) {
		type InputItem = { role?: string; type?: string };
		const inputs: InputItem[][] = [];
		vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
			const request = new Request(url, init);
			const { input } = (await request.json()) as { input: InputItem[] };
			inputs.push(input);
			if (request.url.endsWith("/responses/compact")) return Response.json({ output });
			// Cross the automatic threshold on the first normal GPT response after resuming.
			const response = { status: "completed", usage: { input_tokens: 260000, total_tokens: 260000 } };
			return new Response(`data: ${JSON.stringify({ type: "response.completed", response })}\n\n`, {
				headers: { "Content-Type": "text/event-stream" },
			});
		});
		harness = await createHarness({
			tools: [],
			settings: { compaction: { keepRecentTokens: 1 } },
		});
		const { session } = harness;
		harness.setResponses([fauxAssistantMessage("recent reply")]);
		await session.prompt(original);
		await session.modelRuntime.setRuntimeApiKey("openai", "sk-test");
		await session.setModel(session.modelRuntime.getModel("openai", "gpt-5.4")!);
		await session.compact();
		return inputs;
	}

	it("replays the returned window once after resume and restores the original conversation on model switch", async () => {
		const inputs = await compactHistory("original task");
		expect(JSON.stringify(inputs[0])).toContain("original task");
		expect(JSON.stringify(inputs[0])).not.toContain("recent reply");

		const file = harness.session.exportToJsonl(join(harness.tempDir, "session.jsonl"));
		const { session } = await createAgentSession({
			cwd: harness.tempDir,
			agentDir: harness.tempDir,
			sessionManager: SessionManager.open(file),
			modelRuntime: harness.session.modelRuntime,
			settingsManager: harness.settingsManager,
			resourceLoader: createTestResourceLoader(),
			tools: [],
		});
		try {
			await session.prompt("next question");
			const replay = inputs[1].filter(
				(item) => item.role === "user" || item.role === "assistant" || item.type === "compaction",
			);
			expect(replay).toMatchObject([
				...output,
				{ role: "assistant", content: [{ text: "recent reply" }] },
				{ role: "user", content: [{ text: "next question" }] },
			]);
			expect(inputs[2].filter((item) => item.type === "compaction")).toEqual([output[1]]);
			expect(JSON.stringify(inputs[2])).not.toContain("original task");

			await session.setModel(harness.getModel());
			expect(session.messages.filter((m) => m.role === "user").map(getMessageText)).toEqual([
				"original task",
				"next question",
			]);
			expect(JSON.stringify(session.messages)).not.toContain("opaque-checkpoint");
		} finally {
			session.dispose();
		}
	});

	it("summarizes the restored history before prompting a smaller incompatible model", async () => {
		await compactHistory("original task".padEnd(40000, "x") + "last decision");
		harness.settingsManager.applyOverrides({ compaction: { reserveTokens: 12000, keepRecentTokens: 1 } });
		const inputs: string[] = [];
		harness.setResponses(
			["first summary", "portable summary", "final reply"].map((text) => (context: TranscriptContext) => {
				inputs.push(JSON.stringify(context.messages));
				return fauxAssistantMessage(text);
			}),
		);
		await harness.session.setModel({ ...harness.getModel(), contextWindow: 16000 });
		await harness.session.prompt("continue");

		expect(inputs[0]).toContain("original task");
		expect(inputs[1]).toContain("first summary");
		expect(inputs[1]).toContain("last decision");
		expect(inputs[2]).toContain("portable summary");
		expect(inputs[2]).toContain("recent reply");
		expect(inputs.join("")).not.toContain("opaque-checkpoint");
	});
});
