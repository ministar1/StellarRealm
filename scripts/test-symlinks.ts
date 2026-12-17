import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Directory junctions work without Developer Mode. File links still need the privilege.
function canCreateFileSymlinks(): boolean {
	if (process.platform !== "win32") return true;
	const dir = mkdtempSync(join(tmpdir(), "pi-symlink-"));
	try {
		symlinkSync(join(dir, "target"), join(dir, "link"), "file");
		return true;
	} catch (error) {
		if (error instanceof Error && "code" in error && error.code === "EPERM") return false;
		throw error;
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

export const supportsFileSymlinks = canCreateFileSymlinks();
