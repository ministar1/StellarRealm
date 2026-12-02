import { openBrowser } from "../src/hosts/tui-clipboard.ts";
import { isWSL } from "../src/hosts/tui-wsl.ts";

function openWeb(origin: string): void {
	console.log(`StellarRealm: ${origin}`);
	openBrowser(origin, isWSL() ? "win32" : process.platform);
}

async function openIfRunning(origin: string): Promise<boolean> {
	const response = await fetch(`${origin}/health`, {
		redirect: "manual",
		signal: AbortSignal.timeout(1500),
	}).catch(() => undefined);
	if (!response) return false;
	const health = response.ok && (await response.json().catch(() => null));
	if (health?.ok !== true || health.name !== "p2") {
		throw new Error(`${origin} is already in use by another service. Choose a different PORT.`);
	}
	openWeb(origin);
	return true;
}

async function launch(): Promise<void> {
	// A shortcut can remember the PORT from setup. Otherwise use the current environment.
	const port = Number(process.argv[2] ?? (process.env.PORT || 8788));
	if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be between 1 and 65535");
	const origin = `http://127.0.0.1:${port}`;
	if (await openIfRunning(origin)) return;
	process.env.PORT = String(port);
	const { runServerCli } = await import("../src/hosts/server.ts");
	try {
		await runServerCli(openWeb);
	} catch (error) {
		// Two simultaneous clicks can both probe before the first server takes its process lock.
		if (!(await openIfRunning(origin))) throw error;
	}
}

await launch().catch((error: unknown) => {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 1;
});
