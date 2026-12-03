import { describe, expect, it, onTestFinished, vi } from "vitest";
import { createHarness } from "../harness.ts";
import { createInteractiveHarness } from "../interactive-harness.ts";

describe("overlapping startup and replacement session rebinds", () => {
	it("does not subscribe from the stale startup rebind", async () => {
		const { mode, runtime } = await createInteractiveHarness();
		const replacement = await createHarness();
		onTestFinished(replacement.cleanup);
		let resolveStartupBind!: () => void;
		let resolveReplacementBind!: () => void;

		const startupBind = new Promise<void>((resolve) => {
			resolveStartupBind = resolve;
		});
		const replacementBind = new Promise<void>((resolve) => {
			resolveReplacementBind = resolve;
		});

		const subscribeToAgent = vi.fn();
		const updateTerminalTitle = vi.fn();
		let bindCount = 0;

		mode["bindCurrentSessionExtensions"] = () => {
			bindCount += 1;
			return bindCount === 1 ? startupBind : replacementBind;
		};
		mode["subscribeToAgent"] = subscribeToAgent;
		mode["updateTerminalTitle"] = updateTerminalTitle;

		const startupRebind = mode["rebindCurrentSession"]();
		expect(bindCount).toBe(1);

		vi.spyOn(runtime, "session", "get").mockReturnValue(replacement.session);
		const replacementRebind = mode["rebindCurrentSession"]({
			renderBeforeBind: true,
		});

		expect(bindCount).toBe(2);
		expect(subscribeToAgent).toHaveBeenCalledTimes(1);

		resolveStartupBind();
		await startupRebind;

		expect(subscribeToAgent).toHaveBeenCalledTimes(1);
		expect(updateTerminalTitle).not.toHaveBeenCalled();

		resolveReplacementBind();
		await replacementRebind;

		expect(subscribeToAgent).toHaveBeenCalledTimes(1);
		expect(updateTerminalTitle).toHaveBeenCalledTimes(1);
	});
});
