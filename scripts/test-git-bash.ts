import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";

// Git for Windows reports <root>/usr/bin/sh.exe, including for custom installations.
export function gitBash(): string {
	const shell = execFileSync("git", ["var", "GIT_SHELL_PATH"], { encoding: "utf8" }).trim();
	return join(dirname(shell), "..", "..", "bin", "bash.exe");
}
