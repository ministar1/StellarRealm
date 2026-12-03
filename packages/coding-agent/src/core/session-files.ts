import { createHash } from "node:crypto";
import { createReadStream, mkdirSync, writeFileSync } from "node:fs";
import { lstat, readdir, readFile, rmdir, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import { getAgentDir, getSessionsDir } from "../config.ts";
import { getPathComparisonKey, pathsEqual } from "../utils/paths.ts";

/** Archive markers leave the session and its parent/fork links at their original paths. */
export function sessionFileNames(entries: string[], archived = false): string[] {
	const names = new Set(entries);
	return entries.filter((name) => name.endsWith(".jsonl") && names.has(`${name}.archived`) === archived);
}

const managedName =
	/\bsr-attachment-[a-z0-9]{6}(?=[\\/])|\bpi-clipboard-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.(?:png|jpe?g|gif|webp|bmp)\b/gi;
const knownRoots = new Set<string>();

/** Custom session directories are otherwise undiscoverable when a fork shares a managed file. */
export function registerAttachmentSession(file: string, line: string): void {
	if (!/sr-attachment-|pi-clipboard-/i.test(line)) return;
	if (!portableText(line).includes(`${portableText(tmpdir()).replace(/\/$/, "")}/`)) return;
	const dir = dirname(file);
	if (pathsEqual(dirname(dir), getSessionsDir())) return;
	const registry = join(getAgentDir(), "attachment-session-dirs");
	const key = join(registry, createHash("sha256").update(getPathComparisonKey(dir)).digest("hex"));
	if (knownRoots.has(key)) return;
	mkdirSync(registry, { recursive: true, mode: 0o700 });
	try {
		writeFileSync(key, dir, { mode: 0o600, flag: "wx" });
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
	}
	knownRoots.add(key);
}

function absent(error: unknown): boolean {
	return (error as NodeJS.ErrnoException).code === "ENOENT";
}

async function directoryEntries(dir: string) {
	try {
		return await readdir(dir, { withFileTypes: true });
	} catch (error) {
		if (absent(error)) return [];
		throw error;
	}
}

async function sessionDirectories(sessionFile: string) {
	const dirs = new Set([dirname(sessionFile)]);
	const root = getSessionsDir();
	for (const entry of await directoryEntries(root)) {
		if (entry.isDirectory() || entry.isSymbolicLink()) dirs.add(join(root, entry.name));
	}
	const registry = join(getAgentDir(), "attachment-session-dirs");
	for (const entry of await directoryEntries(registry)) {
		if (!entry.isFile() || !/^[a-f0-9]{64}$/.test(entry.name)) continue;
		const dir = await readFile(join(registry, entry.name), "utf8");
		if (!isAbsolute(dir)) throw new Error("无法读取附件引用的会话目录");
		dirs.add(dir);
	}
	return dirs;
}

function portableText(value: string): string {
	const normalized = value.replace(/\\+/g, "/");
	return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

/** Read one JSONL line at a time, including entries outside the active branch. */
async function visitAttachmentLines(file: string, visit: (line: string) => void | Promise<void>): Promise<void> {
	const stream = createReadStream(file, { encoding: "utf8" });
	try {
		for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
			if (/sr-attachment-|pi-clipboard-/i.test(line)) await visit(line);
		}
	} finally {
		stream.destroy();
	}
}

/** Recognize only files created by the web uploader or terminal clipboard handler. */
async function managedFile(name: string): Promise<string | undefined> {
	const path = join(tmpdir(), name);
	const info = await lstat(path).catch((error) => {
		if (!absent(error)) throw error;
	});
	if (!info || info.isSymbolicLink() || (process.getuid && info.uid !== process.getuid())) return;
	if (name.startsWith("pi-clipboard-") && info.isFile()) return path;
	if (name.startsWith("sr-attachment-") && info.isDirectory()) {
		const entries = await directoryEntries(path);
		if (entries.length === 1 && entries[0].isFile() && entries[0].name.startsWith("file-"))
			return join(path, entries[0].name);
	}
	return;
}

async function managedFiles(file: string): Promise<Map<string, string>> {
	const candidates = new Map<string, string>();
	await visitAttachmentLines(file, async (line) => {
		for (const match of line.matchAll(managedName)) {
			const name = match[0];
			const key = portableText(name);
			if (candidates.has(key)) continue;
			const path = await managedFile(name);
			if (path && portableText(line).includes(portableText(path))) candidates.set(key, path);
		}
	});
	return candidates;
}

export async function removeManagedFile(file: string): Promise<void> {
	await unlink(file).catch((error) => {
		if (!absent(error)) throw error;
	});
	const dir = dirname(file);
	if (!pathsEqual(dir, tmpdir())) {
		await rmdir(dir).catch((error: NodeJS.ErrnoException) => {
			if (!absent(error) && error.code !== "ENOTEMPTY") throw error;
		});
	}
}

async function cleanUnreferenced(names: Map<string, string>, deleted: string, liveText: string): Promise<void> {
	function retain(line: string) {
		for (const match of line.matchAll(managedName)) names.delete(portableText(match[0]));
	}
	retain(liveText);
	if (!names.size) return;
	for (const dir of await sessionDirectories(deleted)) {
		for (const entry of await directoryEntries(dir)) {
			if (!entry.name.endsWith(".jsonl")) continue;
			await visitAttachmentLines(join(dir, entry.name), retain).catch((error) => {
				if (!absent(error)) throw error;
			});
			if (!names.size) return;
		}
	}
	for (const path of names.values()) {
		const name = pathsEqual(dirname(path), tmpdir()) ? basename(path) : basename(dirname(path));
		if ((await managedFile(name)) === path) await removeManagedFile(path);
	}
}

export async function deleteSessionPermanently(file: string, liveText: string): Promise<void> {
	const candidates = await managedFiles(file);
	await unlink(file);
	await unlink(`${file}.archived`).catch((error) => {
		if (!absent(error)) throw error;
	});
	if (candidates.size) {
		try {
			await cleanUnreferenced(candidates, file, liveText);
		} catch (error) {
			throw new Error(`会话已删除，附件清理未完成：${error instanceof Error ? error.message : String(error)}`);
		}
	}
}
