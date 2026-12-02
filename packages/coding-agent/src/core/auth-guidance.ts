import { join } from "node:path";
import { getDocsPath } from "../config.ts";
import { uiText } from "../utils/ui-text.ts";

const UNKNOWN_PROVIDER = "unknown";

export function getProviderLoginHelp(): string {
	return [
		uiText("Use /login to log into a provider via OAuth or API key. See:"),
		`  ${join(getDocsPath(), "providers.md")}`,
		`  ${join(getDocsPath(), "models.md")}`,
	].join("\n");
}

export function formatNoModelsAvailableMessage(): string {
	return uiText`No models available. ${getProviderLoginHelp()}`;
}

export function formatNoModelSelectedMessage(): string {
	return uiText`No model selected.\n\n${getProviderLoginHelp()}\n\nThen use /model to select a model.`;
}

export function formatNoApiKeyFoundMessage(provider: string): string {
	const providerDisplay = provider === UNKNOWN_PROVIDER ? uiText("the selected model") : provider;
	return uiText`No API key found for ${providerDisplay}.\n\n${getProviderLoginHelp()}`;
}
