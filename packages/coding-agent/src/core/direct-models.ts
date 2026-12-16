import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ModelAuth, Provider } from "@earendil-works/pi-ai";
import { THINKING_LEVELS } from "@earendil-works/pi-ai/providers/model-schema";
import { getOpenAICodexAccountId } from "@earendil-works/pi-ai/utils/openai-codex-account";
import { VERSION } from "../config.ts";
import { fetchWithRetry } from "../utils/management-http.ts";
import { FileAuthStorageBackend } from "./auth-storage.ts";
import type { ModelsJsonModel, ModelsJsonProvider } from "./model-config.ts";

export interface DirectModelSource {
	providerId: string;
	baseUrl: string;
	api:
		| "openai-completions"
		| "openai-responses"
		| "openai-codex-responses"
		| "anthropic-messages"
		| "google-generative-ai"
		| "mistral-conversations";
}

/** Only send credentials to a built-in or user-configured provider URL, never one from a catalog response. */
export function directModelSource(
	providerId: string,
	base: Provider | undefined,
	config: ModelsJsonProvider | undefined,
): DirectModelSource | undefined {
	const baseUrl = config?.baseUrl ?? base?.baseUrl;
	if (!baseUrl || config?.oauth || providerId === "radius") return undefined;
	const apis = new Set((base?.getModels() ?? config?.models ?? []).map((model) => model.api));
	const api =
		config?.api ?? (providerId === "openrouter" ? "openai-completions" : apis.size === 1 ? [...apis][0] : undefined);
	switch (api) {
		case "openai-completions":
		case "openai-responses":
		case "openai-codex-responses":
		case "anthropic-messages":
		case "google-generative-ai":
		case "mistral-conversations":
			return { providerId, baseUrl: baseUrl.replace(/\/+$/u, ""), api };
		default:
			return undefined;
	}
}

function listUrl(source: DirectModelSource): URL {
	const url = new URL(source.baseUrl);
	if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
		throw new Error("Invalid provider base URL");
	}
	let path = url.pathname.replace(/\/+$/u, "");
	if (source.api === "openai-codex-responses") {
		path = `${path.replace(/\/codex(?:\/responses)?$/u, "")}/codex`;
		url.searchParams.set("client_version", VERSION);
	}
	if ((source.api === "anthropic-messages" || source.api === "mistral-conversations") && !path.endsWith("/v1")) {
		path += "/v1";
	}
	if (source.api === "google-generative-ai" && !/\/v\d+(beta\d*)?$/u.test(path)) path += "/v1beta";
	url.pathname = path + (source.providerId === "openrouter" ? "/models/user" : "/models");
	return url;
}

function listHeaders(source: DirectModelSource, auth: ModelAuth): Headers {
	const headers = new Headers({ accept: "application/json" });
	if (source.api === "anthropic-messages") headers.set("anthropic-version", "2023-06-01");
	if (auth.apiKey) {
		if (source.api === "google-generative-ai") {
			headers.set("x-goog-api-key", auth.apiKey);
		} else if (source.api === "anthropic-messages" && !auth.apiKey.includes("sk-ant-oat")) {
			headers.set("x-api-key", auth.apiKey);
		} else {
			headers.set("authorization", `Bearer ${auth.apiKey}`);
		}
		if (source.api === "openai-codex-responses") {
			headers.set("originator", "pi");
			headers.set("chatgpt-account-id", getOpenAICodexAccountId(auth.apiKey));
		}
	}
	for (const [key, value] of Object.entries(auth.headers ?? {})) {
		if (value === null) headers.delete(key);
		else headers.set(key, value);
	}
	if (!auth.apiKey && !headers.has("authorization") && !headers.has("x-api-key") && !headers.has("x-goog-api-key")) {
		throw new Error("Direct model sync requires API key authentication");
	}
	return headers;
}

function record(value: unknown): Record<string, unknown> {
	return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function limit(value: unknown): number | undefined {
	return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

function label(value: unknown): string | undefined {
	return typeof value === "string" && value.trim() && !/\p{Cc}/u.test(value) ? value.trim() : undefined;
}

// Some OpenAI-compatible endpoints mix chat models with embeddings, speech and image generators.
const NON_CHAT_MODEL =
	/(?:^|[/:._-])(?:embeddings?|embed|rerank(?:er)?|moderation|whisper|tts|transcribe|realtime|audio|dall-e|image|imagen|video|veo|sora)(?:$|[/:._-])/iu;

function thinkingLevels(item: Record<string, unknown>): ModelsJsonModel["thinkingLevelMap"] {
	const enabled = record(item.effort).supported_levels;
	const levels = item.supported_reasoning_levels ?? enabled;
	if (!Array.isArray(levels) && !item.thinkingLevelMap) return undefined;
	const supported = new Set(
		Array.isArray(levels)
			? levels.map((level) => (typeof level === "string" ? level : record(level).effort))
			: Object.values(record(item.thinkingLevelMap)),
	);
	if (!THINKING_LEVELS.some((level) => supported.has(level))) return undefined;
	// DeepSeek lists the enabled effort levels separately from the "none" toggle.
	const map: ModelsJsonModel["thinkingLevelMap"] = {
		off: Array.isArray(enabled) || supported.has("none") ? "none" : null,
	};
	for (const level of THINKING_LEVELS) map[level] = supported.has(level) ? level : null;
	return map;
}

/** Allowlist data fields on both network and disk reads. In particular, never accept headers, API or URL. */
function readModel(raw: unknown, format?: "google" | "chatgpt"): ModelsJsonModel | undefined {
	const item = record(raw);
	const google = format === "google";
	if (format === "chatgpt" && item.visibility !== "list") return undefined;
	const id = google ? label(item.name)?.replace(/^models\//u, "") : label(format === "chatgpt" ? item.slug : item.id);
	if (!id || NON_CHAT_MODEL.test(id) || item.lifecycle === "retired") return undefined;
	const methods = item.supportedGenerationMethods;
	if (Array.isArray(methods) && !methods.includes("generateContent")) return undefined;
	const capabilities = record(item.capabilities);
	if (capabilities.completion_chat === false || capabilities.function_calling === false) return undefined;
	const top = record(item.top_provider);
	const input = item.input ?? item.input_modalities ?? record(item.architecture).input_modalities;
	const thinkingLevelMap = thinkingLevels(item);
	return {
		id,
		name: label(item.display_name ?? item.displayName ?? (google ? undefined : item.name)),
		contextWindow: limit(
			item.contextWindow ??
				item.context_window ??
				top.context_length ??
				item.context_length ??
				item.max_input_tokens ??
				item.inputTokenLimit ??
				item.max_context_length,
		),
		maxTokens: limit(
			item.maxTokens ??
				top.max_completion_tokens ??
				item.max_output_tokens ??
				item.max_tokens ??
				item.outputTokenLimit,
		),
		reasoning: item.reasoning === true || record(capabilities.thinking).supported === true || !!thinkingLevelMap,
		thinkingLevelMap,
		input:
			record(capabilities.image_input).supported === true || (Array.isArray(input) && input.includes("image"))
				? ["text", "image"]
				: ["text"],
	};
}

export class ModelListRequestError extends Error {
	readonly status: number;

	constructor(status: number) {
		super(`Model list request failed (HTTP ${status})`);
		this.status = status;
	}
}

export async function fetchDirectModels(
	source: DirectModelSource,
	auth: ModelAuth,
	signal: AbortSignal,
): Promise<ModelsJsonModel[]> {
	const url = listUrl(source);
	let headers: Headers;
	try {
		headers = listHeaders(source, auth);
	} catch (error) {
		// Headers.set can include the offending secret in the error message.
		if (error instanceof TypeError) throw new Error("Invalid provider authentication or headers");
		throw error;
	}
	const models = new Map<string, ModelsJsonModel>();
	const google = source.api === "google-generative-ai";
	const cursors = new Set<string>();
	for (;;) {
		const response = await fetchWithRetry(url, { headers, signal, redirect: "error" }, { attemptTimeoutMs: 5_000 });
		if (!response.ok) {
			await response.body?.cancel();
			throw new ModelListRequestError(response.status);
		}
		const page = record(await response.json().catch(() => undefined));
		// /v1/models returns models[].slug for ChatGPT subscribers and data[].id for API keys.
		const chatgpt =
			source.api === "openai-codex-responses" || (source.providerId === "openai" && Array.isArray(page.models));
		const format = google ? "google" : chatgpt ? "chatgpt" : undefined;
		const items = format ? page.models : page.data;
		if (!Array.isArray(items)) throw new Error("Invalid model list response");
		for (const item of items) {
			const model = readModel(item, format);
			if (model) models.set(model.id, model);
		}
		if (google ? !page.nextPageToken : !page.has_more) break;
		const cursor = label(google ? page.nextPageToken : page.last_id);
		if (!cursor || cursors.has(cursor)) throw new Error("Invalid model list pagination");
		cursors.add(cursor);
		url.searchParams.set(google ? "pageToken" : "after_id", cursor);
	}
	if (!models.size) throw new Error("No chat models found, keeping the previous list");
	return [...models.values()];
}

function cachePath(modelsPath: string): string {
	return join(dirname(modelsPath), "models-direct.json");
}

// Keep endpoint changes isolated without writing URLs (which can contain secrets) to the cache.
function sourceKey(source: DirectModelSource): string {
	return createHash("sha256").update(JSON.stringify(source)).digest("hex");
}

function parseCache(content: string | undefined): Record<string, unknown> {
	try {
		return record(JSON.parse(content ?? "{}"));
	} catch {
		// A truncated cache must not prevent starting the agent or re-syncing.
		return {};
	}
}

export async function saveDirectModels(
	modelsPath: string,
	source: DirectModelSource,
	models: ModelsJsonModel[],
	signal: AbortSignal,
): Promise<void> {
	const storage = new FileAuthStorageBackend(cachePath(modelsPath));
	await storage.withLockAsync(
		async (content) => {
			const current = parseCache(content);
			return {
				result: undefined,
				next: JSON.stringify({ ...current, [source.providerId]: { source: sourceKey(source), models } }, null, 2),
			};
		},
		{ signal },
	);
}

export async function loadDirectModels(
	modelsPath: string | undefined,
	resolve: (providerId: string) => DirectModelSource | undefined,
	signal?: AbortSignal,
): Promise<Map<string, ModelsJsonModel[]>> {
	const result = new Map<string, ModelsJsonModel[]>();
	if (!modelsPath || !existsSync(cachePath(modelsPath))) return result;
	const storage = new FileAuthStorageBackend(cachePath(modelsPath));
	// The optional cache must not block startup when the directory is read-only.
	const content = await storage
		.withLockAsync(async (current) => ({ result: current }), { signal })
		.catch(() => undefined);
	for (const [id, value] of Object.entries(parseCache(content))) {
		const entry = record(value);
		const source = resolve(id);
		if (!source || entry.source !== sourceKey(source) || !Array.isArray(entry.models)) continue;
		const models: ModelsJsonModel[] = [];
		for (const item of entry.models) {
			const model = readModel(item);
			if (model) models.push({ ...model, api: source.api, baseUrl: source.baseUrl });
		}
		result.set(id, models);
	}
	return result;
}
