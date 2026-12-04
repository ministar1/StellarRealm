import { loadOpenAICodexOAuth } from "../auth/oauth/load.ts";
import type { Credential, CredentialStore, OAuthCredential, ProviderAuthInteraction } from "../auth/types.ts";
import { getOpenAICodexAccountId } from "./openai-codex-account.ts";

export type OpenAISubscriptionProvider = "openai" | "openai-codex";
type Usage = { status: "ready"; fiveHour?: number; weekly?: number } | { status: "connect" | "unavailable" };

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUsageGrant(value: unknown): value is OAuthCredential {
	return (
		isRecord(value) &&
		value.type === "oauth" &&
		typeof value.access === "string" &&
		typeof value.refresh === "string" &&
		typeof value.expires === "number"
	);
}

function usageGrant(provider: OpenAISubscriptionProvider, credential?: Credential): OAuthCredential | undefined {
	if (credential?.type !== "oauth") return undefined;
	if (provider === "openai-codex") return credential;
	return isUsageGrant(credential.usageCredential) ? credential.usageCredential : undefined;
}

async function fetchUsage(token: string, accountId: string, signal: AbortSignal): Promise<Usage> {
	const response = await fetch("https://chatgpt.com/backend-api/wham/usage", {
		headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "ChatGPT-Account-Id": accountId },
		signal,
		redirect: "error",
	});
	if (!response.ok) {
		await response.body?.cancel();
		return { status: response.status === 401 || response.status === 403 ? "connect" : "unavailable" };
	}
	const data: unknown = await response.json();
	if (isRecord(data) && data.rate_limit === null) return { status: "ready" };
	if (!isRecord(data) || !isRecord(data.rate_limit)) return { status: "unavailable" };
	const usage: Extract<Usage, { status: "ready" }> = { status: "ready" };
	for (const window of [data.rate_limit.primary_window, data.rate_limit.secondary_window]) {
		if (!isRecord(window)) continue;
		const used = window.used_percent;
		if (typeof used !== "number" || !Number.isFinite(used) || used < 0 || used > 100) continue;
		if (window.limit_window_seconds === 5 * 3600) usage.fiveHour = used;
		if (window.limit_window_seconds === 7 * 24 * 3600) usage.weekly = used;
	}
	return usage;
}

/** Account-wide ChatGPT limits. Direct Responses grants need a separate browser authorization for usage. */
export class OpenAISubscriptionUsage {
	private readonly credentials: CredentialStore;
	private cached?: { token: string; accountId: string; until: number; result: Promise<Usage> };

	constructor(credentials: CredentialStore) {
		this.credentials = credentials;
	}

	async connect(interaction: ProviderAuthInteraction): Promise<void> {
		const { signal } = interaction;
		const direct = await this.credentials.read("openai", { signal });
		if (direct?.type !== "oauth" || typeof direct.clientId !== "string") throw new Error("请先登录 ChatGPT 订阅");
		const oauth = await loadOpenAICodexOAuth();
		const grant = await oauth.login(interaction);
		await this.credentials.modify(
			"openai",
			async (current) => {
				if (current?.type !== "oauth" || current.clientId !== direct.clientId)
					throw new Error("订阅账号已切换，请重新连接用量查询");
				return { ...current, usageCredential: grant };
			},
			{ signal },
		);
		this.cached = undefined;
	}

	async read(provider: OpenAISubscriptionProvider): Promise<Usage> {
		const signal = AbortSignal.timeout(12_000);
		try {
			let grant = usageGrant(provider, await this.credentials.read(provider, { signal }));
			if (grant && grant.expires <= Date.now() + 60_000) {
				const { refreshStoredOAuthCredential } = await import("../auth/resolve.ts");
				const oauth = await loadOpenAICodexOAuth();
				// Refresh under the same store lock as inference so each rotated token survives concurrent writes.
				const refreshed = await refreshStoredOAuthCredential(
					this.credentials,
					provider,
					{
						...oauth,
						refresh: async (current, refreshSignal) => {
							const next = await oauth.refresh(usageGrant(provider, current)!, refreshSignal);
							return provider === "openai-codex" ? next : { ...current, usageCredential: next };
						},
					},
					(current) => (usageGrant(provider, current)?.expires ?? Infinity) <= Date.now() + 60_000,
					signal,
				);
				grant = usageGrant(provider, refreshed);
			}
			if (!grant) return { status: "connect" };
			const token = grant.access;
			const accountId =
				typeof grant.accountId === "string" && grant.accountId ? grant.accountId : getOpenAICodexAccountId(token);
			if (this.cached?.token === token && this.cached.accountId === accountId && this.cached.until > Date.now())
				return this.cached.result;
			const result = fetchUsage(token, accountId, signal).catch((): Usage => ({ status: "unavailable" }));
			this.cached = { token, accountId, until: Date.now() + 60_000, result };
			return result;
		} catch {
			return { status: "unavailable" };
		}
	}
}
