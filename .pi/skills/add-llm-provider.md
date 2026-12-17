---
name: add-llm-provider
description: Add a built-in LLM provider across pi-ai, the model catalog and coding-agent.
---

# Add a built-in provider

For an extension, follow the [custom provider guide](../../packages/coding-agent/docs/custom-provider.md). For built-in support, start in `packages/ai`. Use [DeepSeek](../../packages/ai/src/providers/deepseek.ts) as an example of reusing an API.

## Catalog and registration

- Add the ID to `KnownProvider` in `src/types.ts`. Define the provider in `catalog/providers/<id>.ts` and register it in `catalog/providers/index.ts`. Follow the [catalog guide](../../packages/ai/catalog/README.md) for build order and compatibility.
- Map chat, image and classifier models to their respective types. IDs are unique within each provider and model type. Keep provider-specific limits, pricing and compatibility fixes in the provider definition.
- Run `npm run generate-models` from `packages/ai`. Commit the typed wrappers, including `src/providers/<id>.models.ts` and `src/models.generated.ts`. The data in `src/providers/data/` stays local.
- In `src/providers/<id>.ts`, use `createProvider` with the generated models and lazy API wrapper. Register the factory in `src/providers/all.ts`. Use `envApiKeyAuth`, ambient credentials or `lazyOAuth` as applicable. Keep `getEnvApiKey` in `src/env-api-keys.ts` consistent.

## Only for a new API

Add its ID and options to `KnownApi` and `ApiOptionsMap`. Implement `stream` and `streamSimple` in `src/api/<api-id>.ts` with options extending `StreamOptions`. Use `getInitialSystemMessage`, `getCurrentTools` and `resolveTranscript` for the transcript. Follow `AssistantMessageEvent` for streaming, usage and termination.

Expose a lazy wrapper in `src/api/<api-id>.lazy.ts` so importing the provider does not load its SDK. Register it in `src/compat.ts` and re-export public option types in `src/index.ts`.

## CLI and verification

In `packages/coding-agent`, check `defaultModelPerProvider` in `src/core/model-resolver.ts`, help in `src/cli/args.ts` and setup in [providers.md](../../packages/coding-agent/docs/providers.md). Document the auth key, environment variables and options in the relevant provider tables and record user-visible changes in the affected changelogs.

Follow [AGENTS.md](../../AGENTS.md) for checks and test scope. Use the existing provider, streaming and cross-provider handoff suites with representative models. For a new API also check cancellation, usage, context limits, Unicode, empty messages and tool/image results. Report which live checks lacked credentials.
