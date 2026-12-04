#!/usr/bin/env node

// Checks that the released StellarRealm client can use the generated model catalog.
//
// Problem: pi.dev serves each published catalog to every released pi at or above
// MINIMUM_PI_VERSION. Released clients use it right away, without updating pi.
// If the catalog needs code they don't have, they break.
//
// Example: a catalog moved the kimi-coding models from anthropic-messages to
// openai-completions. pi 1.2.0's kimi-coding provider only implements
// anthropic-messages, so 1.2.0 sent requests to the wrong API and they failed.
//
// Check: build the model list a released client would end up with (its built-in
// models, overlaid by the new catalog), and compile the release's pi-ai source
// against it. pi-ai's types tie each provider to the APIs it implements, so a
// model with an API its provider lacks is a type error.
//
// StellarRealm releases from Git tags. Use the latest stable tag's source and
// pinned model catalog. Tags older than MINIMUM_PI_VERSION do not receive this catalog.
//
// Usage: npm run check:model-catalog-compat -- [--catalog <file>]
//   --catalog <file>  catalog to check (default: .artifacts/model-catalog/models.all.json,
//                     written by `npm run generate:model-catalog`)

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { MINIMUM_PI_VERSION } from "./model-catalog-minimum-version.mjs";
import { compareModelCatalogPiVersions } from "./model-catalog-protocol.ts";
import { execNpmSync } from "./npm-command.mjs";
import { fetchModelCatalogRevision } from "./update-model-catalog-pin.mjs";

/**
 * Return the models a released client ends up with for each provider it ships:
 * its built-in models, overlaid by the catalog's models with the same type and
 * id. Like mergeModels() in remote-catalog-provider.ts, models missing from the
 * catalog keep their built-in data. The release's hydrator selects the providers it ships.
 */
function mergeReleaseCatalog(builtin, catalog) {
	const merged = {};
	for (const [provider, builtinModels] of Object.entries(builtin)) {
		const models = new Map(builtinModels.map((model) => [`${model.type}:${model.id}`, model]));
		for (const model of catalog[provider] ?? []) models.set(`${model.type}:${model.id}`, model);
		merged[provider] = [...models.values()];
	}
	return merged;
}

function run(command, args, cwd) {
	const result = spawnSync(command, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
	if (result.error) throw result.error;
	if (result.status !== 0) {
		const output = [result.stdout, result.stderr].filter(Boolean).join("\n").trim();
		throw new Error(`Command failed: ${[command, ...args].join(" ")}\n${output}`);
	}
	return result.stdout;
}

async function main() {
	const root = join(dirname(fileURLToPath(import.meta.url)), "..");
	const { values } = parseArgs({ options: { catalog: { type: "string" } } });
	const catalogPath = resolve(values.catalog ?? join(root, ".artifacts/model-catalog/models.all.json"));

	const tag = run("git", ["tag", "--list", "v*.*.*", "--sort=-v:refname"], root)
		.split(/\r?\n/)
		.find((name) => /^v\d+\.\d+\.\d+$/.test(name));
	if (!tag) {
		throw new Error("No stable release tag found. Fetch the repository's release tags before checking compatibility.");
	}
	const release = tag.slice(1);
	if (compareModelCatalogPiVersions(release, MINIMUM_PI_VERSION) < 0) {
		console.log(
			`Skipped: the latest release ${release} is older than MINIMUM_PI_VERSION ${MINIMUM_PI_VERSION}, so no released pi receives this catalog.`,
		);
		return;
	}

	const temporaryDir = mkdtempSync(join(tmpdir(), "pi-model-catalog-compat-"));
	const releaseDir = join(temporaryDir, "release");
	try {
		console.log(`Checking the model catalog against StellarRealm ${tag}...`);
		// The release's source code.
		const archive = join(temporaryDir, "release.tar");
		run("git", ["archive", "--prefix=release/", "--output", archive, `refs/tags/${tag}`], root);
		run("tar", ["xf", archive, "-C", temporaryDir], root);

		const { revision } = JSON.parse(readFileSync(join(releaseDir, "nix/model-catalog.json"), "utf8"));
		const builtin = JSON.parse((await fetchModelCatalogRevision(revision)).toString("utf8"));
		const catalog = JSON.parse(readFileSync(catalogPath, "utf8"));
		const mergedPath = join(temporaryDir, "models.all.json");
		writeFileSync(mergedPath, JSON.stringify(mergeReleaseCatalog(builtin, catalog)));

		console.log("Installing the release's dependencies...");
		execNpmSync(["ci", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: releaseDir, stdio: "inherit" });
		// pi-ai's types depend on the declarations of its workspace dependencies.
		const { dependencies } = JSON.parse(readFileSync(join(releaseDir, "packages/ai/package.json"), "utf8"));
		for (const name of Object.keys(dependencies).filter((name) => name.startsWith("@earendil-works/"))) {
			execNpmSync(["run", "build", "--workspace", name], { cwd: releaseDir, stdio: "inherit" });
		}

		console.log("Type-checking the release's pi-ai with the merged models...");
		run(process.execPath, ["packages/ai/scripts/hydrate-model-catalog.ts", mergedPath], releaseDir);
		try {
			run(process.execPath, ["node_modules/typescript/bin/tsc", "-p", "packages/ai/tsconfig.build.json", "--noEmit"], releaseDir);
		} catch (error) {
			throw new Error(
				[
					error.message,
					"",
					`The model catalog does not type-check against pi ${release}'s pi-ai (errors above).`,
					`pi.dev serves it to released pi >= ${MINIMUM_PI_VERSION}, so those clients would receive models`,
					"their code cannot handle, e.g. a model whose api its provider does not implement.",
					"If the change is intended, set MINIMUM_PI_VERSION in scripts/model-catalog-minimum-version.mjs",
					"to the next release in the same commit.",
				].join("\n"),
			);
		}
		console.log(`The model catalog is compatible with StellarRealm ${tag}.`);
	} finally {
		rmSync(temporaryDir, { recursive: true, force: true });
	}
}

try {
	await main();
} catch (error) {
	console.error(error instanceof Error ? error.message : String(error));
	process.exitCode = 1;
}
