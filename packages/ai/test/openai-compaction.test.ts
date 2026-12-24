import { describe, expect, it } from "vitest";
import {
	compactOpenAI,
	isOpenAICompactionUnsupported,
	supportsOpenAICompaction,
} from "../src/api/openai-compaction.ts";
import { stream } from "../src/api/openai-responses.ts";
import { getModel } from "../src/compat.ts";
import { normalizeContext } from "../src/index.ts";

const history = normalizeContext({
	systemPrompt: "Answer briefly",
	messages: [{ role: "user", content: "Remember this", timestamp: 1 }],
});
const output = [
	{ type: "message", role: "user", id: "msg_1", content: [{ type: "input_text", text: "Remember this" }] },
	{ type: "compaction", id: "cmp_1", encrypted_content: "opaque" },
];

describe("OpenAI standalone compaction", () => {
	it("round-trips the complete window on the same endpoint and keeps new messages outside it", async () => {
		const model = getModel("openai", "gpt-6-luna");
		const requests: { url: string; body: { input: unknown[] } }[] = [];
		const options = {
			apiKey: "sk-test",
			customInstructions: "Keep file names",
			fetch: async (url: string | URL | Request, init?: RequestInit) => {
				requests.push({ url: String(url), body: JSON.parse(String(init?.body)) });
				if (String(url).endsWith("/compact")) {
					return Response.json({
						output,
						usage: {
							input_tokens: 32,
							input_tokens_details: { cached_tokens: 8 },
							output_tokens: 5,
							total_tokens: 37,
						},
					});
				}
				return new Response('data: {"type":"response.completed","response":{"status":"completed"}}\n\n', {
					headers: { "content-type": "text/event-stream" },
				});
			},
		};
		const { compaction, usage } = await compactOpenAI(model, history, options);
		expect(requests[0]).toEqual({
			url: "https://api.openai.com/v1/responses/compact",
			body: {
				model: model.id,
				instructions: options.customInstructions,
				input: [
					{ role: "developer", content: "Answer briefly" },
					{ role: "user", content: output[0].content },
				],
			},
		});
		expect(usage).toMatchObject({ input: 24, cacheRead: 8, output: 5 });
		const continued = normalizeContext({
			systemPrompt: "Answer briefly",
			messages: [
				{ role: "user", content: [], openaiCompaction: compaction, timestamp: 2 },
				{ role: "user", content: "Continue", timestamp: 3 },
			],
		});
		await stream(model, continued, options).result();
		expect(requests[1].body.input).toEqual([
			{ role: "developer", content: "Answer briefly" },
			...output,
			{ role: "user", content: [{ type: "input_text", text: "Continue" }] },
		]);
		expect(supportsOpenAICompaction({ ...model, baseUrl: "https://another.example" }, compaction)).toBe(false);
	});

	it("uses the Codex account and refuses to save a response without an encrypted checkpoint", async () => {
		const payload = btoa(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "acc_test" } }));
		let account: string | null = null;
		let target: string | undefined;
		const request = compactOpenAI(getModel("openai-codex", "gpt-6-luna"), history, {
			apiKey: `aaa.${payload}.bbb`,
			fetch: async (url, init) => {
				target = String(url);
				account = new Headers(init?.headers).get("chatgpt-account-id");
				return Response.json({ output: [output[0]] });
			},
		});
		expect(await request.catch(isOpenAICompactionUnsupported)).toBe(true);
		expect(target).toBe("https://chatgpt.com/backend-api/codex/responses/compact");
		expect(account).toBe("acc_test");
	});
});
