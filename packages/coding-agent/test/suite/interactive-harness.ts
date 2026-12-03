import { onTestFinished } from "vitest";
import { VirtualTerminal } from "../../../tui/test/virtual-terminal.ts";
import { AgentSessionRuntime } from "../../src/core/agent-session-runtime.ts";
import { InteractiveMode, type InteractiveModeOptions } from "../../src/modes/interactive/interactive-mode.ts";
import { initTheme } from "../../src/modes/interactive/theme/theme.ts";
import { createHarness, type HarnessOptions } from "./harness.ts";

/** Exercise the real interactive state and render into a terminal owned by the test. */
export async function createInteractiveHarness(options: HarnessOptions = {}, modeOptions: InteractiveModeOptions = {}) {
	const harness = await createHarness(options);
	let mode: InteractiveMode | undefined;
	onTestFinished(() => {
		try {
			mode?.stop();
		} finally {
			harness.cleanup();
		}
	});

	const { session, settingsManager, tempDir } = harness;
	const runtime = new AgentSessionRuntime(
		session,
		{
			cwd: session.sessionManager.getCwd(),
			agentDir: tempDir,
			modelRuntime: session.modelRuntime,
			settingsManager,
			resourceLoader: session.resourceLoader,
			diagnostics: [],
		},
		async () => {
			throw new Error("This test runtime does not create replacement sessions");
		},
	);
	initTheme("dark");
	mode = new InteractiveMode(runtime, { ...modeOptions, terminal: new VirtualTerminal() });
	return { ...harness, mode, runtime };
}
