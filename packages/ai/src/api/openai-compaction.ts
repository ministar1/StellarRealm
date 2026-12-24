import type { ResponseCompactParams, ResponseInput } from "openai/resources/responses/responses.js";
import type { Api, Model, OpenAICompaction, SimpleStreamOptions, TranscriptContext, Usage } from "../types.ts";
import { headersToRecord } from "../utils/headers.ts";
import { retryProviderRequest } from "../utils/provider-retry.ts";
import { type AzureEndpointOptions, resolveAzureBaseUrl } from "./azure-openai-config.ts";

function endpoint(model: Model<Api>, options?: AzureEndpointOptions): string {
	const raw = model.api === "azure-openai-responses" ? resolveAzureBaseUrl(model, options) : model.baseUrl;
	if (model.api === "openai-codex-responses" && !raw.trim()) return ""; // Built-in Codex endpoint.
	// A custom URL may carry credentials in userinfo or the query string.
	const url = new URL(raw);
	return url.origin + url.pathname.replace(/\/+$/, "");
}

function hasCompaction(output: unknown): output is ResponseInput {
	if (!Array.isArray(output)) return false;
	let found = false;
	for (const item of output) {
		if (!item || typeof item !== "object") return false;
		if (item.type !== "compaction") continue;
		if (typeof item.encrypted_content !== "string" || !item.encrypted_content.trim()) return false;
		found = true;
	}
	return found;
}

/** Older GPTs and other models served by a Responses-compatible endpoint cannot read these items. */
export function supportsOpenAICompaction(
	model: Model<Api>,
	checkpoint?: OpenAICompaction,
	azureEndpoint?: AzureEndpointOptions,
): boolean {
	if (
		model.api !== "openai-responses" &&
		model.api !== "openai-codex-responses" &&
		model.api !== "azure-openai-responses"
	) {
		return false;
	}
	const version = /^(?:openai\/)?gpt-(\d+)(?:\.(\d+))?(?:-|$)/i.exec(model.id);
	if (version) {
		const major = Number(version[1]);
		if (major < 5 || (major === 5 && Number(version[2] ?? 0) < 2)) return false;
	} else if (!/^(?:openai\/)?gpt-(?:daybreak|rosalind)-/i.test(model.id)) return false;
	if (checkpoint === undefined) return true;
	try {
		return (
			checkpoint.api === model.api &&
			checkpoint.provider === model.provider &&
			checkpoint.baseUrl === endpoint(model, azureEndpoint) &&
			hasCompaction(checkpoint.output)
		);
	} catch {
		// A missing Azure resource or invalid endpoint cannot own a saved checkpoint.
		return false;
	}
}

class InvalidCompactionResponse extends Error {}

/** Rebuild using the local summarizer only on definitive rejection, never for cancellation or transient failures. */
export function isOpenAICompactionUnsupported(error: unknown): boolean {
	if (error instanceof InvalidCompactionResponse) return true;
	if (!error || typeof error !== "object") return false;
	if ("code" in error && error.code === "context_length_exceeded") return true;
	return (
		"status" in error && typeof error.status === "number" && [400, 404, 405, 413, 422, 501].includes(error.status)
	);
}

// Keep the SDK and transport-specific request builders lazy, as for streaming.
async function prepareRequest(model: Model<Api>, context: TranscriptContext, options: SimpleStreamOptions) {
	switch (model.api) {
		case "openai-responses":
			return (await import("./openai-responses.ts")).prepareRequest(
				model as Model<"openai-responses">,
				context,
				options,
			);
		case "openai-codex-responses":
			return (await import("./openai-codex-responses.ts")).prepareCompaction(
				model as Model<"openai-codex-responses">,
				context,
				options,
			);
		case "azure-openai-responses":
			return (await import("./azure-openai-responses.ts")).prepareRequest(
				model as Model<"azure-openai-responses">,
				context,
				options,
			);
		default:
			throw new Error(`Unsupported Responses API: ${model.api}`);
	}
}

/** Request a standalone, stateless compacted window. Replay the complete output, including retained items. */
export async function compactOpenAI(
	model: Model<Api>,
	context: TranscriptContext,
	options: SimpleStreamOptions & { customInstructions?: string },
): Promise<{ compaction: OpenAICompaction; usage?: Usage }> {
	if (!supportsOpenAICompaction(model)) throw new Error(`Unsupported compaction model: ${model.id}`);
	options.signal?.throwIfAborted();
	const baseUrl = endpoint(model, options);
	const { client, params } = await prepareRequest(model, context, options);
	// The standalone endpoint rejects configuration_update. Normal generation supplies the active effort again.
	const body: ResponseCompactParams = {
		model: params.model ?? model.id,
		input: Array.isArray(params.input)
			? params.input.filter((item) => item.type !== "configuration_update")
			: params.input,
		prompt_cache_key: params.prompt_cache_key,
		instructions: options.customInstructions,
	};
	const payload = await options.onPayload?.(body, model);
	const { data, response } = await retryProviderRequest(
		() =>
			client.responses
				.compact(payload === undefined ? body : (payload as ResponseCompactParams), {
					...(options.signal ? { signal: options.signal } : {}),
					...(options.timeoutMs !== undefined ? { timeout: options.timeoutMs } : {}),
					maxRetries: 0,
				})
				.withResponse(),
		{
			maxRetries: options.maxRetries,
			maxRetryDelayMs: options.maxRetryDelayMs,
			signal: options.signal,
			onErrorResponse: (errorResponse) => options.onResponse?.(errorResponse, model),
		},
	);
	await options.onResponse?.({ status: response.status, headers: headersToRecord(response.headers) }, model);
	options.signal?.throwIfAborted();
	if (!hasCompaction(data?.output)) {
		throw new InvalidCompactionResponse("OpenAI returned no encrypted compaction item");
	}
	const { getResponsesUsage } = await import("./openai-responses-shared.ts");
	const usage = data.usage ? getResponsesUsage(model, data.usage) : undefined;
	return {
		compaction: {
			api: model.api,
			provider: model.provider,
			baseUrl,
			output: data.output,
			outputTokens: usage?.output,
		},
		usage,
	};
}
