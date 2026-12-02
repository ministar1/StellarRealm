import { resolve } from "node:path";
import { openBrowser } from "../../../packages/coding-agent/src/utils/open-browser.ts";

async function launch(): Promise<void> {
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
	const { setupCli } = await import("../../../packages/coding-agent/src/cli/setup.ts");
	setupCli();
	const { main } = await import("../../../packages/coding-agent/src/main.ts");
	try {
		await main(["--web", ...args], { web: { port, openBrowser: !serve } });
	} catch (error) {
		if (!reopen || !(error instanceof Error) || !("code" in error) || error.code !== "EADDRINUSE") throw error;
		const origin = `http://127.0.0.1:${port}`;
		const response = await fetch(`${origin}/health`, { redirect: "manual", signal: AbortSignal.timeout(1000) });
		if (!response.ok || (await response.json().catch(() => null))?.name !== "sr-web") {
			throw new Error(`${origin} is in use by another service`);
		}
		openBrowser(origin);
	}
}
await launch().catch((error: unknown) => {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 1;
});
