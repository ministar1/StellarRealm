import { contentText } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "../core/extensions/types.ts";
import { shortSessionTitle } from "../utils/session-title.ts";
import { hasWebUi } from "../utils/ui-text.ts";

export default function webChat(pi: ExtensionAPI): void {
	let naming: AbortController | undefined;
	pi.on("session_shutdown", () => naming?.abort());

	pi.on("before_agent_start", (event) => {
		if (hasWebUi())
			event.systemPromptOptions.promptGuidelines.push(
				"For multi-step work, briefly tell the user what you are about to do before calling tools. When a finding changes the next step, explain it in a short assistant message in the user's language.",
			);
	});

	pi.on("message_start", ({ message, inputText }, ctx) => {
		if (message.role !== "user" || !hasWebUi() || pi.getSessionName()) return;
		const manager = ctx.sessionManager;
		if (
			manager
				.getEntries()
				.some((e) => e.type === "session_info" || (e.type === "message" && e.message.role === "user"))
		)
			return;
		// The main message can contain an expanded skill, template or file.
		const text = inputText?.trim();
		const hasImage = Array.isArray(message.content) && message.content.some((block) => block.type === "image");
		pi.setSessionName(text ? shortSessionTitle(text) : hasImage ? "图片" : "新会话");
		const model = ctx.model;
		if (!text || !model) return;

		const firstNameEntry = manager.getLeafId();
		const sessionId = manager.getSessionId();
		naming = new AbortController();
		const signal = AbortSignal.any([naming.signal, AbortSignal.timeout(30000)]);
		// Naming uses only the opening request and runs independently of the conversation.
		void ctx.modelRegistry
			.streamSimple(
				model,
				{
					systemPrompt:
						"Write only a short conversation title that captures the concrete task in the user's message. Use the user's language and at most eight words or eighteen Chinese characters. Omit quotes and final punctuation.",
					messages: [{ role: "user", content: text.slice(0, 4000), timestamp: message.timestamp }],
				},
				{ maxTokens: 128, signal },
			)
			.result()
			.then((reply) => {
				if (signal.aborted || reply.stopReason !== "stop" || manager.getSessionId() !== sessionId) return;
				const title = contentText(reply.content)
					.trim()
					.replace(/^["“「]+|["”」]+$/gu, "");
				if (!title || manager.getEntries().findLast((e) => e.type === "session_info")?.id !== firstNameEntry)
					return;
				pi.setSessionName(shortSessionTitle(title));
			})
			.catch(() => {
				/* The local title is already saved. */
			});
	});
}
