import { join } from "node:path";
import { fetchDirectModels, ModelListRequestError, saveDirectModels } from "./direct-models.ts";
import { ModelRuntime } from "./model-runtime.ts";
import { isOfflineModeEnabled } from "./package-manager.ts";

type SyncResult =
	| { provider: string; status: "synced"; total: number; added: number }
	| { provider: string; status: "failed"; reason: string; httpStatus?: number }
	| { provider: string; status: "skipped"; reason: string };

/** Use only global provider definitions and their credentials, independent of project extensions. */
export async function syncProviderModels(agentDir: string, providerId?: string): Promise<SyncResult[]> {
	if (isOfflineModeEnabled()) throw new Error("Direct model sync is unavailable in offline mode");
	const modelsPath = join(agentDir, "models.json");
	const signal = AbortSignal.timeout(15_000);
	const runtime = await ModelRuntime.create({
		authPath: join(agentDir, "auth.json"),
		modelsPath,
		allowModelNetwork: false,
		signal,
	});
	const error = runtime.getError();
	if (error) throw new Error(error);
	if (providerId && !runtime.getProvider(providerId)) throw new Error(`Unknown provider "${providerId}"`);
	const ids = providerId
		? [providerId]
		: runtime
				.getProviders()
				.map(({ id }) => id)
				.filter((id) => runtime.hasConfiguredAuth(id));
	try {
		return await Promise.all(
			ids.map(async (provider): Promise<SyncResult> => {
				const source = runtime.getDirectModelSource(provider);
				const supportsLogin =
					provider === "openrouter" ||
					(provider === "openai" && source?.api === "openai-responses") ||
					(provider === "openai-codex" && source?.api === "openai-codex-responses");
				if (!source || (runtime.isUsingOAuth(provider) && !supportsLogin)) {
					const reason = !source
						? "unsupported provider API or missing baseUrl/api"
						: "unsupported login, use an API key or refresh the regular catalog";
					return { provider, status: "skipped", reason };
				}
				try {
					const resolution = await runtime.getAuth(provider, { signal });
					if (!resolution) throw new Error("No credentials configured");
					const models = await fetchDirectModels(source, resolution.auth, signal);
					const known = new Set(runtime.getAllModels(provider).map((model) => model.id));
					const added = models.filter((model) => !known.has(model.id)).length;
					await saveDirectModels(modelsPath, source, models, signal);
					return { provider, status: "synced", total: models.length, added };
				} catch (cause) {
					return {
						provider,
						status: "failed",
						httpStatus: cause instanceof ModelListRequestError ? cause.status : undefined,
						reason: cause instanceof Error ? cause.message : "Model sync failed",
					};
				}
			}),
		);
	} finally {
		await runtime.settleCredentialWrites();
	}
}
