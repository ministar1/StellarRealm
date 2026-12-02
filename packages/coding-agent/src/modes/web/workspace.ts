import { execFile } from "node:child_process";
import { lstat, mkdtemp, open, readdir, readlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export async function browseDirectory(project: string, value: string) {
	const cwd = resolve(project, value || ".");
	const entries = await readdir(cwd, { withFileTypes: true });
	const directories = entries
		.filter((entry) => entry.isDirectory())
		.map((entry) => ({ name: entry.name, path: join(cwd, entry.name) }));
	return { cwd, parent: dirname(cwd), directories: directories.sort((a, b) => a.name.localeCompare(b.name)) };
}

export async function saveAttachment(name: string, data: string) {
	const suffix = basename(name)
		.replace(/[<>:"/\\|?*\p{Cc}]/gu, "_")
		.slice(-110);
	const directory = await mkdtemp(join(tmpdir(), "sr-attachment-"));
	const file = join(directory, `file-${suffix || "attachment"}`);
	await writeFile(file, Buffer.from(data, "base64"), { mode: 0o600 });
	return file;
}

async function git(cwd: string, args: string[]) {
	const { stdout } = await run(
		"git",
		["--no-optional-locks", "--literal-pathspecs", "-c", "core.fsmonitor=false", ...args],
		{ cwd, windowsHide: true, timeout: 10000, maxBuffer: 4 * 1024 * 1024, encoding: "utf8" },
	);
	return stdout;
}

/** Paths in porcelain v1 are relative to the repository root, even when sr starts in a subdirectory. */
export async function workspaceChanges(cwd: string, file?: string) {
	const status = await git(cwd, [
		"status",
		"--porcelain=v1",
		"-z",
		"--untracked-files=all",
		"--no-renames",
		"--",
		".",
	]);
	const changes = status
		.split("\0")
		.filter(Boolean)
		.map((record) => ({ status: record.slice(0, 2), path: record.slice(3) }));
	if (file === undefined) return changes;
	const entry = changes.find((change) => change.path === file);
	if (!entry) throw new Error("文件改动已更新");
	const root = (await git(cwd, ["rev-parse", "--show-toplevel"])).trimEnd();
	if (entry.status === "??") {
		const path = join(root, entry.path);
		const info = await lstat(path);
		if (info.isSymbolicLink()) return [{ label: "新增链接", text: await readlink(path) }];
		if (!info.isFile()) return [];
		const handle = await open(path, "r");
		try {
			const buffer = Buffer.alloc(256 * 1024);
			const { bytesRead } = await handle.read(buffer);
			const bytes = buffer.subarray(0, bytesRead);
			return [
				{
					label: "未跟踪",
					text: bytes.includes(0) ? "二进制文件" : bytes.toString("utf8") + (info.size > bytesRead ? "\n…" : ""),
				},
			];
		} finally {
			await handle.close();
		}
	}
	const args = ["--no-color", "--no-ext-diff", "--no-textconv", "--", entry.path];
	const parts = [];
	if (entry.status[0] !== " ") parts.push({ label: "已暂存", text: await git(root, ["diff", "--cached", ...args]) });
	if (entry.status[1] !== " ") parts.push({ label: "未暂存", text: await git(root, ["diff", ...args]) });
	return parts;
}
