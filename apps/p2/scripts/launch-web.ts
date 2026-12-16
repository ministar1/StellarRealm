import "../src/source.ts";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { WebTerminal } from "../../../packages/coding-agent/src/modes/web/web-terminal.ts";
import { openBrowser } from "../../../packages/coding-agent/src/utils/open-browser.ts";

async function launch(): Promise<void> {
	// Older shortcuts preload the resolver relative to apps/p2. Workers would resolve it again
	// after chdir(), so restart once without that flag. The import above is relative to this file.
	if (process.execArgv[0] === "--import" && process.execArgv[1] === "./src/source.ts") {
		const result = spawnSync(process.execPath, [...process.execArgv.slice(2), ...process.argv.slice(1)], {
			stdio: "inherit",
			windowsHide: true,
		});
		if (result.error) throw result.error;
		if (result.signal) process.kill(process.pid, result.signal);
		else process.exitCode = result.status;
		return;
	}

	const args = process.argv.slice(2);
	const serve = args[0] === "--serve";
	if (serve) args.shift();
	// Installed desktop shortcuts may supply their saved port as the first argument.
	const savedPort = args[0] && /^\d+$/.test(args[0]) ? args.shift() : process.env.PORT;
	const reopen = !serve && args.length === 0;
	const port = Number(savedPort ?? (serve || reopen ? 8788 : 0));
	if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Invalid PORT");
	const projectArg = args.indexOf("--project");
	const root = resolve(import.meta.dirname, "../../..");
	const from = process.env.INIT_CWD ?? process.cwd();
	let project = resolve(from) === resolve(root, "apps/p2") ? root : from;
	if (projectArg !== -1) {
		const value = args[projectArg + 1];
		if (!value || value.startsWith("--")) throw new Error("--project requires a directory");
		project = resolve(from, value);
		args.splice(projectArg, 2);
	}
	process.chdir(project);
	const desktop = !serve && !args.some((arg) => ["--help", "-h", "--version", "-v", "--list-models", "--export"].includes(arg));
	let terminal: WebTerminal | undefined;
	try {
		if (desktop) {
			// Bind before loading the agent so the browser and the runtime start concurrently.
			const { WebTerminal } = await import("../../../packages/coding-agent/src/modes/web/web-terminal.ts");
			terminal = new WebTerminal(false);
			try {
				openBrowser(await terminal.open(port, true));
			} catch (error) {
				if (!reopen || !(error instanceof Error) || !("code" in error) || error.code !== "EADDRINUSE") throw error;
				const origin = `http://127.0.0.1:${port}`;
				const response = await fetch(`${origin}/health`, { redirect: "manual", signal: AbortSignal.timeout(1000) });
				if (!response.ok || (await response.json().catch(() => null))?.name !== "sr-web")
					throw new Error(`${origin} is in use by another service`);
				openBrowser(origin);
				return;
			}
		}
		const { setupCli } = await import("../../../packages/coding-agent/src/cli/setup.ts");
		setupCli();
		// Give the static page a chance to render before the synchronous part of the CLI module load.
		// A slow or unopened browser must not hold up agent initialization.
		if (terminal) await Promise.race([terminal.waitForBrowser(), delay(200, undefined, { ref: false })]);
		const { main } = await import("../../../packages/coding-agent/src/main.ts");
		await main(["--web", ...args], { web: { port, openBrowser: false, terminal } });
	} finally {
		await terminal?.close();
	}
}
await launch().catch((error: unknown) => {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 1;
});
