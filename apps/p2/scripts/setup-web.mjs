import { execFileSync, spawnSync } from "node:child_process";
import {
	constants,
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { pathToFileURL } from "node:url";
import { isWSL } from "../../../packages/coding-agent/src/utils/wsl.ts";

const name = "StellarRealm 网页版";
const description = "启动或打开本机的 StellarRealm 网页版";
const app = resolve(import.meta.dirname, "..");
const icon = (extension) => join(app, "public", "icons", `stellarrealm.${extension}`);
const fallback = "可在仓库根目录运行 npm --prefix apps/p2 start，再打开终端显示的网址。";
const collision = (path) => new Error(`已有同名文件，已保留：${path}`);

// PowerShell receives paths as JSON data, including from a UTF-8 WSL process.
function powershell(script, data) {
	const encoding = "[Console]::OutputEncoding = [Console]::InputEncoding = [Text.UTF8Encoding]::new($false)";
	return execFileSync(
		"powershell.exe",
		["-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference = 'Stop'\n${encoding}\n${script}`],
		{
			input: data === undefined ? "" : JSON.stringify(data),
			encoding: "utf8",
			windowsHide: true,
		},
	).trim();
}

// A Shell Link stores one Windows command line. Escape literal quotes and the backslashes preceding a closing quote.
function windowsArgument(value) {
	return `"${value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1")}"`;
}

export function writeWindowsShortcut(desktop, argv, distro) {
	const args = distro ? ["--distribution", distro, "--cd", app, "--exec", ...argv] : argv.slice(1);
	const windowsPath = (path) => distro ? execFileSync("wslpath", ["-w", path], { encoding: "utf8" }).trimEnd() : path;
	return powershell(
		`
$p = [Console]::In.ReadToEnd() | ConvertFrom-Json
$path = Join-Path $p.desktop ($p.name + '.lnk')
$link = (New-Object -ComObject WScript.Shell).CreateShortcut($path)
if ((Test-Path -LiteralPath $path) -and $link.Description -ne $p.description) { throw "Shortcut already exists: $path" }
$system = [Environment]::SystemDirectory
$program = if ($p.wsl) { Join-Path $system 'wsl.exe' } else { $p.node }
$link.WorkingDirectory = if ($p.wsl) { $system } else { $p.app }
$link.TargetPath = Join-Path $system 'wscript.exe'
$link.Arguments = '//nologo "' + $p.script + '" "' + $program + '" ' + $p.arguments
if (-not $link.IconLocation -or $link.IconLocation -eq ',0') { $link.IconLocation = $p.icon + ',0' }
$link.Description = $p.description
$link.Save()
$path`,
		{
			desktop,
			name,
			description,
			app,
			node: argv[0],
			arguments: args.map(windowsArgument).join(" "),
			script: windowsPath(join(app, "scripts", "launch-hidden.js")),
			icon: windowsPath(icon("ico")),
			wsl: Boolean(distro),
		},
	);
}

const desktopValue = (value) =>
	value.replaceAll("\\", "\\\\").replaceAll("\n", "\\n").replaceAll("\t", "\\t").replaceAll("\r", "\\r");
// Desktop Entry unescapes the value first, then parses Exec quotes and % field codes.
const desktopArgument = (value) => `"${value.replace(/["\\$`]/g, "\\$&").replaceAll("%", "%%")}"`;

function writeLinuxShortcut(desktop, staging, argv) {
	const path = join(desktop, "StellarRealm.desktop");
	const marker = "X-StellarRealm-WebLauncher=true";
	const file = join(staging, "launcher.desktop");
	writeFileSync(
		file,
		[
			"[Desktop Entry]",
			"Type=Application",
			`Name=${name}`,
			"Terminal=false",
			`Exec=${desktopValue(argv.map(desktopArgument).join(" "))}`,
			`Path=${desktopValue(app)}`,
			`Icon=${desktopValue(icon("png"))}`,
			marker,
			"",
		].join("\n"),
		{ mode: 0o755 },
	);
	if (existsSync(path)) {
		if (!readFileSync(path, "utf8").split(/\r?\n/).includes(marker)) throw collision(path);
		renameSync(file, path);
	} else {
		copyFileSync(file, path, constants.COPYFILE_EXCL);
	}
	// GNOME also uses a per-user trust attribute. Other desktops use the executable bit.
	spawnSync("gio", ["set", path, "metadata::trusted", "true"], { stdio: "ignore" });
	return path;
}

const shellArgument = (value) => `'${value.replaceAll("'", "'\\''")}'`;

function writeMacShortcut(desktop, staging, argv) {
	const path = join(desktop, `${name}.app`);
	const bundleId = "<string>org.stellarrealm.web-launcher</string>";
	const files = {
		"Contents/Info.plist": `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key>${bundleId}
<key>CFBundleExecutable</key><string>launch</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleName</key><string>${name}</string>
<key>CFBundleIconFile</key><string>stellarrealm.icns</string>
<key>LSUIElement</key><true/>
</dict></plist>\n`,
		"Contents/MacOS/launch": `#!/bin/sh\ncd ${shellArgument(app)} || exit 1\nexec ${argv.map(shellArgument).join(" ")}\n`,
		"Contents/Resources/stellarrealm.icns": readFileSync(icon("icns")),
	};
	const bundle = join(staging, "launcher.app");
	for (const [relative, content] of Object.entries(files)) {
		const file = join(bundle, relative);
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, content, {
			mode: relative.endsWith("launch") || relative.endsWith(".command") ? 0o755 : 0o644,
		});
	}
	if (existsSync(path)) {
		const plist = join(path, "Contents/Info.plist");
		if (!existsSync(plist) || !readFileSync(plist, "utf8").includes(bundleId)) throw collision(path);
		for (const relative of Object.keys(files)) {
			const destination = join(path, relative);
			mkdirSync(dirname(destination), { recursive: true });
			renameSync(join(bundle, relative), destination);
		}
	} else {
		renameSync(bundle, path);
	}
	return path;
}

export function writeUnixShortcut(platform, desktop, argv) {
	const staging = mkdtempSync(join(desktop, ".stellarrealm-"));
	try {
		return platform === "darwin"
			? writeMacShortcut(desktop, staging, argv)
			: writeLinuxShortcut(desktop, staging, argv);
	} finally {
		rmSync(staging, { recursive: true, force: true });
	}
}

function desktopDirectory(platform) {
	if (platform === "win32" || platform === "wsl") {
		if (platform === "wsl" && !process.env.WSL_DISTRO_NAME) return;
		try {
			return powershell(
				"if ([Environment]::UserInteractive) { $d = [Environment]::GetFolderPath('DesktopDirectory'); if ([IO.Directory]::Exists($d)) { $d } }",
			);
		} catch (error) {
			if (platform !== "wsl") throw error;
			return; // Windows interop is disabled or unavailable in this distribution.
		}
	}
	if (platform === "darwin") {
		if (spawnSync("/bin/launchctl", ["print", `gui/${process.getuid()}`], { stdio: "ignore" }).status !== 0) return;
		const dir = execFileSync("/usr/bin/osascript", ["-e", "POSIX path of (path to desktop folder)"], {
			encoding: "utf8",
		}).trimEnd();
		return statSync(dir, { throwIfNoEntry: false })?.isDirectory() ? dir : undefined;
	}
	if (platform !== "linux" || !(process.env.DISPLAY || process.env.WAYLAND_DISPLAY)) return;
	const xdg = spawnSync("xdg-user-dir", ["DESKTOP"], { encoding: "utf8" });
	const dir = xdg.error?.code === "ENOENT" ? join(homedir(), "Desktop") : xdg.stdout?.trimEnd();
	if (dir && resolve(dir) !== homedir() && statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return dir;
}

async function setup() {
	const args = process.argv.slice(2);
	if (args.length > 1 || (args.length && !["--create-shortcut", "--help"].includes(args[0]))) {
		throw new Error("Usage: npm run setup:web -- [--create-shortcut]");
	}
	if (args[0] === "--help") return console.log("npm run setup:web [-- --create-shortcut]");
	if (process.env.SSH_CONNECTION || process.env.SSH_CLIENT || process.env.SSH_TTY || process.env.CI) {
		return console.log(`已跳过远程或 CI 环境的桌面设置。${fallback}`);
	}
	if (!args.length) {
		if (!process.stdin.isTTY || !process.stdout.isTTY) return console.log(`已跳过非交互式桌面设置。${fallback}`);
		const prompt = createInterface({ input: process.stdin, output: process.stdout });
		try {
			const answer = await prompt.question("要在这台电脑的桌面创建 StellarRealm 网页版快捷方式吗？[y/N] ");
			if (!/^(y|yes|是)$/i.test(answer.trim())) return console.log("已跳过。");
		} finally {
			prompt.close();
		}
	}
	const platform = isWSL() ? "wsl" : process.platform;
	const desktop = desktopDirectory(platform);
	if (!desktop) return console.log(`未检测到可用的图形桌面。${fallback}`);
	const argv = [process.execPath, "--import", "./src/source.ts", "./scripts/launch-web.ts"];
	if (process.env.PORT) {
		const port = Number(process.env.PORT);
		if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be between 1 and 65535");
		argv.push(String(port));
	}
	const shortcut =
		platform === "win32" || platform === "wsl"
			? writeWindowsShortcut(desktop, argv, platform === "wsl" ? process.env.WSL_DISTRO_NAME : undefined)
			: writeUnixShortcut(platform, desktop, argv);
	console.log(`桌面快捷方式已就绪：${shortcut}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	await setup().catch((error) => {
		console.error(error.stderr?.toString().trim() || error.message);
		process.exitCode = 1;
	});
}
