/** ChatGPT account selected by the Codex OAuth grant, also for older credentials without a stored accountId. */
export function getOpenAICodexAccountId(token: string): string {
	const parts = token.split(".");
	if (parts.length === 3) {
		try {
			const payload = JSON.parse(atob(parts[1]!.replace(/-/g, "+").replace(/_/g, "/")));
			const id: unknown = payload?.["https://api.openai.com/auth"]?.chatgpt_account_id;
			if (typeof id === "string" && id.length > 0) return id;
		} catch {
			// Report malformed tokens and absent claims consistently.
		}
	}
	throw new Error("Failed to extract accountId from token");
}
