import { describe, expect, it } from "vitest";
import { createInteractiveHarness } from "../interactive-harness.ts";

describe("issue #7829 invalid settings warning", () => {
	it("renders startup diagnostics inside the transcript", async () => {
		const { mode } = await createInteractiveHarness(
			{ settings: { notices: { updates: false } } },
			{
				startupDiagnostics: [
					{ type: "warning", message: "Invalid settings file /tmp/settings.json: malformed JSON" },
				],
			},
		);
		const previousOffline = process.env.PI_OFFLINE;
		process.env.PI_OFFLINE = "1";
		try {
			mode.init = async () => {};
			mode["checkTmuxKeyboardSetup"] = async () => undefined;
			const endOfInput = new Error("End of test input");
			mode.getUserInput = async () => {
				throw endOfInput;
			};

			await expect(mode.run()).rejects.toBe(endOfInput);

			expect(mode["chatContainer"].render(120).join("\n")).toContain(
				"Warning: Invalid settings file /tmp/settings.json: malformed JSON",
			);
		} finally {
			if (previousOffline === undefined) delete process.env.PI_OFFLINE;
			else process.env.PI_OFFLINE = previousOffline;
		}
	});
});
