import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import { getBundledInteractiveAssetPath, getExportTemplateDir } from "../../config.ts";
import { withInteractiveLocale } from "../../utils/ui-text.ts";
import { dialogText, type WebTerminal } from "./web-terminal.ts";

const files = [
	["/", "web.html", "text/html; charset=utf-8"],
	["/web.css", "web.css", "text/css; charset=utf-8"],
	["/web.js", "web.js", "text/javascript; charset=utf-8"],
	["/web-settings.js", "web-settings.js", "text/javascript; charset=utf-8"],
	["/stellarrealm.png", "stellarrealm.png", "image/png"],
] as const;

async function input(req: IncomingMessage, res: ServerResponse, terminal: WebTerminal): Promise<void> {
	const chunks: Buffer[] = [];
	let bytes = 0;
	for await (const chunk of req) {
		bytes += chunk.length;
		if (bytes > 16 * 1024 * 1024) {
			res.writeHead(413).end();
			return;
		}
		chunks.push(chunk);
	}
	let body: unknown;
	try {
		body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
	} catch {
		res.writeHead(400).end();
		return;
	}
	const { parseAction } = await import("./session-view.ts");
	const action = parseAction(body);
	if (!action || !body || typeof body !== "object" || !("session" in body)) {
		res.writeHead(400).end();
		return;
	}
	const workspace = terminal.workspace;
	// A click names its destination explicitly. The previous selection may already have reached the server
	// while the browser is still displaying its older frame.
	if (action.type === "focusSession") {
		const next = workspace.findSession(action.value);
		if (
			typeof body.session !== "string" ||
			!workspace.findSession(body.session) ||
			!next ||
			workspace.isManaging(next.session?.manager().getSessionFile(), next.cwd)
		) {
			res.writeHead(409).end();
		} else {
			withInteractiveLocale(terminal.locale, () => workspace.focus(next));
			res.writeHead(204).end();
		}
		return;
	}
	const foreground = workspace.active;
	// Pending composer writes belong to their original session even after navigation.
	const message =
		(action.type === "submit" || action.type === "followUp" || action.type === "steer") &&
		!action.value.trimStart().startsWith("/");
	const composerWrite =
		message || ["draft", "attach", "attachImagePath", "removeAttachment", "stop"].includes(action.type);
	const target = composerWrite && typeof body.session === "string" ? workspace.findSession(body.session) : foreground;
	const view = target && workspace.source(target);
	const navigation =
		action.type === "resume" || action.type === "project" || (action.type === "command" && action.value === "/new");
	const knownSource = navigation && typeof body.session === "string" && workspace.findSession(body.session);
	if (!target || (body.session !== (workspace.id(target) ?? null) && !knownSource)) {
		res.writeHead(409).end();
		return;
	}
	if (composerWrite && workspace.isManaging(target.session?.manager().getSessionFile(), target.cwd)) {
		res.writeHead(409).end();
		return;
	}
	try {
		if (!view) {
			res.writeHead(action.type === "keys" && target.receive(action.value) ? 204 : 409).end();
		} else {
			const completion = action.type === "complete" ? new AbortController() : undefined;
			if (completion) res.once("close", () => completion.abort());
			const result = await withInteractiveLocale(terminal.locale, () =>
				view.action(
					action,
					"dialog" in body && typeof body.dialog === "number" ? body.dialog : undefined,
					completion?.signal,
					target,
				),
			);
			if (result === false) res.writeHead(409).end();
			else if (result === undefined) res.writeHead(204).end();
			else res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(result));
		}
	} catch (error) {
		res.writeHead(422, { "Content-Type": "text/plain; charset=utf-8" }).end(
			error instanceof Error ? error.message : String(error),
		);
	}
}

export interface WebView {
	url: string;
	firstState: Promise<void>;
	close(): Promise<void>;
}

export async function serveWebTerminal(
	terminal: WebTerminal,
	port: number,
	onDisconnect?: () => void,
): Promise<WebView> {
	if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Invalid web port");
	const token = randomBytes(32).toString("base64url");
	const assets = new Map<string, { type: string; bytes: Buffer }>(
		files.map(([route, name, type]) => [route, { type, bytes: readFileSync(getBundledInteractiveAssetPath(name)) }]),
	);
	assets.set("/marked.js", {
		type: "text/javascript; charset=utf-8",
		bytes: readFileSync(join(getExportTemplateDir(), "vendor", "marked.min.js")),
	});
	let host = "";
	let version = 0;
	let startup: readonly string[] = [];
	let cached: string | undefined;
	const firstState = Promise.withResolvers<void>();
	const waiters = new Set<() => void>();
	// Each document renews its lease with the existing long poll. A crash (no pagehide)
	// also releases it, while refreshes and other open tabs keep the desktop app alive.
	const tabs = new Map<string, NodeJS.Timeout>();
	let shutdownTimer: NodeJS.Timeout | undefined;
	function leave(tab: string) {
		clearTimeout(tabs.get(tab));
		if (tabs.delete(tab) && !tabs.size && onDisconnect) shutdownTimer = setTimeout(onDisconnect, 3000);
	}
	function visit(tab: string) {
		clearTimeout(shutdownTimer);
		clearTimeout(tabs.get(tab));
		const lease = setTimeout(() => leave(tab), 60_000);
		tabs.set(tab, lease);
		return lease;
	}
	function sendState(res: ServerResponse) {
		const active = terminal.workspace.active;
		cached ??= JSON.stringify({
			version,
			...withInteractiveLocale(
				terminal.locale,
				() =>
					terminal.workspace.source(active)?.state(active) ?? {
						id: null,
						dialog: startup.length ? { id: 0, text: dialogText(startup) } : undefined,
					},
			),
			projects: terminal.workspace.sidebar(),
			defaultDirectory: terminal.workspace.defaultDirectory,
		});
		res.writeHead(200, { "Content-Type": "application/json", ETag: `"${version}"` }).end(cached);
		firstState.resolve();
	}
	const server = createServer((req, res) => {
		res.setHeader("Cache-Control", "no-store");
		res.setHeader("X-Content-Type-Options", "nosniff");
		res.setHeader("Referrer-Policy", "no-referrer");
		res.setHeader(
			"Content-Security-Policy",
			"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
		);
		if (req.headers.host !== host || (req.headers.origin !== undefined && req.headers.origin !== `http://${host}`)) {
			res.writeHead(403).end();
			return;
		}
		const path = req.url ?? "/";
		const tab = req.headers["x-sr-tab"];
		const asset = assets.get(path);
		if (req.method === "GET" && asset) {
			res.writeHead(200, { "Content-Type": asset.type }).end(asset.bytes);
		} else if (req.method === "GET" && path === "/health") {
			res.writeHead(200, { "Content-Type": "application/json" }).end('{"ok":true,"name":"sr-web"}');
		} else if (req.headers.authorization !== `Bearer ${token}`) {
			res.writeHead(401).end();
		} else if (req.method === "POST" && path === "/tab/close") {
			if (typeof tab === "string") leave(tab);
			res.writeHead(204).end();
		} else if (req.method === "GET" && path === "/history") {
			const active = terminal.workspace.active;
			const history =
				active.session?.history() ??
				(active.draft && {
					id: active.draft.id,
					leaf: null,
					hideThinking: true,
					showImages: false,
					messages: [],
				});
			if (!history) res.writeHead(409).end();
			else res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(history));
		} else if (req.method === "GET" && path === "/state") {
			if (onDisconnect && typeof tab === "string" && /^[a-f0-9-]{36}$/i.test(tab)) {
				const lease = visit(tab);
				res.once("close", () => {
					if (!res.writableEnded && tabs.get(tab) === lease) leave(tab);
				});
			}
			if (req.headers["if-none-match"] !== `"${version}"`) return sendState(res);
			function cleanup() {
				clearTimeout(timer);
				waiters.delete(changed);
			}
			function changed() {
				cleanup();
				sendState(res);
			}
			const timer = setTimeout(() => {
				cleanup();
				res.writeHead(304).end();
			}, 20000);
			waiters.add(changed);
			res.once("close", cleanup);
		} else if (req.method === "POST" && path === "/action" && req.headers["content-type"] === "application/json") {
			void input(req, res, terminal).catch(() => res.destroy());
		} else res.writeHead(404).end();
	});
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(port, "127.0.0.1", () => {
			server.off("error", reject);
			resolve();
		});
	});
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("Web listener has no TCP address");
	host = `127.0.0.1:${address.port}`;
	if (onDisconnect) shutdownTimer = setTimeout(onDisconnect, 60_000);
	terminal.workspace.changed = () => {
		cached = undefined;
		version++;
		for (const changed of waiters) changed();
	};
	terminal.frame = (lines) => {
		startup = terminal.workspace.active.session || terminal.workspace.active.draft ? [] : lines;
		terminal.workspace.changed?.();
	};
	terminal.workspace.track(terminal.workspace.active);
	return {
		url: `http://${host}/#${token}`,
		firstState: firstState.promise,
		close() {
			clearTimeout(shutdownTimer);
			for (const timer of tabs.values()) clearTimeout(timer);
			tabs.clear();
			terminal.frame = undefined;
			terminal.workspace.changed = undefined;
			terminal.workspace.lifetime.resolve();
			return new Promise<void>((resolve) => {
				server.close(() => resolve());
				server.closeAllConnections();
			});
		},
	};
}
