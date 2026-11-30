#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const source = new URL("../../packages/coding-agent/src/", import.meta.url);
const cli = fileURLToPath(new URL("cli.ts", source));
const resolver = new URL("experimental/source-resolver.ts", source);
const result = spawnSync(process.execPath, ["--import", resolver.href, cli, ...process.argv.slice(2)], {
	stdio: "inherit",
});
if (result.error) throw result.error;
if (result.signal) process.kill(process.pid, result.signal);
else process.exitCode = result.status;
