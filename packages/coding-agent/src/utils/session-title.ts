import { replaceControlCharacters, stripTerminalSequences, truncateToWidth } from "@earendil-works/pi-tui";

/** Also gives unnamed histories a short title without rewriting their session files. */
export function shortSessionTitle(text: string): string {
	const firstLine = stripTerminalSequences(text).trim().split(/\r?\n/, 1)[0] ?? "";
	const sentence = firstLine.split(/[。！？]|[.!?](?=\s|$)/u, 1)[0] || firstLine;
	const subject = sentence
		.replace(/^(?:请(?:你)?(?:帮我)?|麻烦(?:你)?(?:帮我)?|帮我|(?:please|can you|could you)\s+)\s*/i, "")
		.trim();
	// The terminal truncator wraps its ellipsis in SGR resets, even for plain text.
	return (
		stripTerminalSequences(truncateToWidth(replaceControlCharacters(subject || sentence).trim(), 48, "…")) || "新会话"
	);
}

/** Preserve custom names at their original length, including names saved by older versions. */
export function sessionDisplayTitle(name: string | undefined, firstMessage: string): string {
	return stripTerminalSequences(name ?? "").trim() || shortSessionTitle(firstMessage);
}
