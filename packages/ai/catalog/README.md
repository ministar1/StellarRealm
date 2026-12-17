# Model catalog

After editing catalog definitions, run `npm run generate:models` from the repository root (or `npm run generate-models` in `packages/ai`). The generator fetches the sources and writes:

- `src/providers/data/<provider>.json`: model values, grouped by API (gitignored)
- `src/providers/<provider>.models.ts` and `src/models.generated.ts`: typed wrappers (committed)

To refresh only the ignored data, run `npm run hydrate:model-data` from the root. The main CI build uses the snapshot pinned in [`build:ci`](../../../package.json). The separate [catalog workflow](../../../.github/workflows/check-model-catalog.yml) checks live data and uploads the generated JSON as a workflow artifact.

## Layout

| Path | Contents |
| --- | --- |
| `sources/` | Upstream fetchers. `models-dev.ts` normalizes the [models.dev v2](https://models.dev/experimental/v2.0/api.json) catalog; OpenRouter, Vercel AI Gateway, NVIDIA NIM, and Radius have their own modules. All sources are fetched before anything is built. |
| `providers/<id>.ts` | One file per built-in provider: where its models come from, its API and base URL, compat defaults, corrections, and models upstream does not list. Register new files in `providers/index.ts`. |
| `families/` | Facts about a model family that hold on every host, such as Claude effort levels or GPT-6 thinking levels. They apply to every provider's models. |
| `define.ts` | `defineProvider()` and the helpers provider files use. |
| `build.ts` | Runs the provider definitions in a fixed order. |

## Build order

For each provider:

1. `models(ctx)` returns its chat models: upstream entries mapped to pi models, data corrections (limits, prices), and authored models. `ctx.providerModels(id)` returns another provider's models from this step, e.g. Azure derives from OpenAI.
2. `compat` defaults for each API are merged under each model's own compat. Then the shared rules run: models.dev effort levels for APIs that send them natively, and the rules in `families/`.
3. `finalize(model, ctx)` applies provider-specific behavior. It runs after the shared rules, so its values win.
4. Image input limits get the default resize profile, then `finalizeAll(models, ctx)` runs cross-model logic such as Anthropic's allowed fallback models.

## Adding a provider

Most providers are a models.dev provider served on one API:

```ts
import { defineProvider, modelsDevModels } from "../define.ts";

export default defineProvider({
	id: "example",
	models: (ctx) =>
		modelsDevModels(ctx, "example", { api: "openai-completions", baseUrl: "https://api.example.com/v1" }),
	compat: { "openai-completions": { supportsStore: false } },
});
```

`modelsDevModels()` keeps tool-capable chat models and maps names, input modalities, costs (including context tiers), and limits. Use its `include` and `map` options for provider-specific filtering and fields. Keep local corrections small and say why they exist.

Map image generation to `ImageModel` and decision models to `ClassifierModel`. IDs must be unique within a provider and model type. For the rest of the integration, follow the [provider checklist](../../../.pi/skills/add-llm-provider.md).

## Released clients

pi.dev serves each published catalog to every released pi at or above `MINIMUM_PI_VERSION` (`scripts/model-catalog-minimum-version.mjs` in the repository root). Released clients use it within hours, without updating pi, and combine it with their own code's defaults, such as `detectCompat()` in `src/api/openai-completions.ts`.

A catalog change must therefore work with the latest release's code, not only with the code in the same commit. Example: a new code default makes `supportsDeveloperRole: false` redundant for a provider, so the line is removed from the catalog. Released clients still default to `true` and start sending the `developer` role, which the provider rejects.

If a catalog change needs new code, either keep the catalog working with old code (add explicit values; remove nothing old clients rely on), or set `MINIMUM_PI_VERSION` to the next release in the same commit. Clients below the minimum keep the last catalog published for them and receive no further catalog updates. `npm run check:model-catalog-compat` only catches type errors against the latest release, not changed behavior.

## Checking changes

Run from the repository root:

```sh
npm run generate:model-catalog
npm run check:model-catalog
npm run check:model-catalog-compat
```

These commands write JSON to `.artifacts/model-catalog`, validate it without publishing, then check compatibility with the latest stable `vX.Y.Z` tag. The last step overlays the generated catalog on the model data pinned in that tag's `nix/model-catalog.json` and type-checks the tagged source when the tag meets the minimum version.

`npm run diff:model-catalog -- [provider ...]` from the repository root generates the catalog at `HEAD` and in the worktree and prints the JSON differences.
