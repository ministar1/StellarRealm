import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Terminal } from "@earendil-works/pi-tui";
import { getBundledInteractiveAssetPath } from "../../config.ts";
import { ansiLinesToHtml } from "../../core/export-html/ansi-to-html.ts";
import type { WebTerminal } from "./web-terminal.ts";

const files = new Map([
	["/", ["web.html", "text/html; charset=utf-8"]],
	["/web.css", ["web.css", "text/css; charset=utf-8"]],
	["/web.js", ["web.js", "text/javascript; charset=utf-8"]],
	["/stellarrealm.png", ["stellarrealm.png", "image/png"]],
]);

async function input(request: IncomingMessage, response: ServerResponse, terminal: WebTerminal): Promise<void> {
	const chunks: Buffer[] = [];
	let bytes = 0;
	for await (const chunk of request) {
		bytes += chunk.length;
		if (bytes > 2 * 1024 * 1024) {
			response.writeHead(413).end();
			return;
		}
		chunks.push(chunk);
	}
	let body: unknown;
	try {
		body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
	} catch {
		response.writeHead(400).end();
		return;
	}
	if (body && typeof body === "object") {
		if (
			"keys" in body &&
			Array.isArray(body.keys) &&
			body.keys.length <= 256 &&
			body.keys.every((k) => typeof k === "string")
		) {
			response.writeHead(terminal.receive(body.keys) ? 204 : 409).end();
			return;
		}
		if (
			"columns" in body &&
			"rows" in body &&
			typeof body.columns === "number" &&
			typeof body.rows === "number" &&
			Number.isInteger(body.columns) &&
			Number.isInteger(body.rows) &&
			body.columns >= 20 &&
			body.columns <= 500 &&
			body.rows >= 5 &&
			body.rows <= 180
		) {
			terminal.resize(body.columns, body.rows);
			response.writeHead(204).end();
			return;
		}
	}
	response.writeHead(400).end();
}

export interface WebView {
	url: string;
	close(): Promise<void>;
}

/** Serve rendered cells and accept terminal input. The HTTP layer has no access to the agent or its credentials. */
export async function serveWebTerminal(terminal: WebTerminal, port: number): Promise<WebView> {
	if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Invalid web port");
	const token = randomBytes(32).toString("base64url");
	const assets = new Map(
		[...files].map(
			([route, [filename, type]]) =>
				[route, { type, bytes: readFileSync(getBundledInteractiveAssetPath(filename)) }] as const,
		),
	);
	let host = "";
	let version = 0;
	let frame: Parameters<NonNullable<Terminal["present"]>> = [[], "fullscreen", null];
	let rendered: string | undefined;
	const waiters = new Set<() => void>();
	function sendFrame(res: ServerResponse) {
		const [lines, mode, cursor] = frame;
		rendered ??= JSON.stringify({
			version,
			mode,
			cursor,
			columns: terminal.columns,
			title: terminal.title,
			html: ansiLinesToHtml(lines, true),
		});
		res.writeHead(200, { "Content-Type": "application/json", ETag: `"${version}"` }).end(rendered);
	}
	const server = createServer((req, res) => {
		res.setHeader("Cache-Control", "no-store");
		res.setHeader("X-Content-Type-Options", "nosniff");
		res.setHeader("Referrer-Policy", "no-referrer");
		res.setHeader(
			"Content-Security-Policy",
			"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
		);
		if (req.headers.host !== host || (req.headers.origin !== undefined && req.headers.origin !== `http://${host}`)) {
			res.writeHead(403).end();
			return;
		}
		const path = req.url ?? "/";
		const asset = assets.get(path);
		if (req.method === "GET" && asset) {
			res.writeHead(200, { "Content-Type": asset.type }).end(asset.bytes);
		} else if (req.method === "GET" && path === "/health") {
			res.writeHead(200, { "Content-Type": "application/json" }).end('{"ok":true,"name":"sr-web"}');
		} else if (req.headers.authorization !== `Bearer ${token}`) {
			res.writeHead(401).end();
		} else if (req.method === "GET" && path === "/screen") {
			if (req.headers["if-none-match"] !== `"${version}"`) return sendFrame(res);
			function cleanup() {
				clearTimeout(timer);
				waiters.delete(changed);
			}
			function changed() {
				cleanup();
				sendFrame(res);
			}
			const timer = setTimeout(() => {
				cleanup();
				res.writeHead(304, { ETag: `"${version}"` }).end();
			}, 20000);
			waiters.add(changed);
			res.once("close", cleanup);
		} else if (req.method === "POST" && path === "/input" && req.headers["content-type"] === "application/json") {
			void input(req, res, terminal).catch(() => res.destroy());
		} else {
			res.writeHead(404).end();
		}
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
	terminal.present = (lines, mode, cursor) => {
		frame = [lines, mode, cursor];
		rendered = undefined;
		version++;
		for (const changed of waiters) changed();
	};
	return {
		url: `http://${host}/#${token}`,
		close() {
			terminal.present = undefined;
			return new Promise<void>((resolve) => {
				server.close(() => resolve());
				server.closeAllConnections();
			});
		},
	};
}
