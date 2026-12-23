import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createExtensionRuntime } from "../src/core/extensions/loader.ts";
import { DefaultResourceLoader, type ResourceLoader } from "../src/core/resource-loader.ts";
import { createAgentSession } from "../src/core/sdk.ts";
import { SessionManager } from "../src/core/session-manager.ts";
import { createSyntheticSourceInfo } from "../src/core/source-info.ts";
import visualPreview from "../src/extensions/visual-preview/index.ts";
import { createHarness } from "./suite/harness.ts";

describe("createAgentSession skills option", () => {
	let tempDir: string;
	let skillsDir: string;

	beforeEach(() => {
		tempDir = join(tmpdir(), `pi-sdk-test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
		skillsDir = join(tempDir, "skills", "test-skill");
		mkdirSync(skillsDir, { recursive: true });

		// Create a test skill in the pi skills directory
		writeFileSync(
			join(skillsDir, "SKILL.md"),
			`---
name: test-skill
description: A test skill for SDK tests.
---

# Test Skill

This is a test skill.
`,
		);
	});

	afterEach(() => {
		if (tempDir) {
			rmSync(tempDir, { recursive: true, force: true });
		}
	});

	it("should discover skills by default and expose them on session.skills", async () => {
		const { session } = await createAgentSession({
			cwd: tempDir,
			agentDir: tempDir,
			sessionManager: SessionManager.inMemory(),
		});

		// Skills should be discovered and exposed on the session
		expect(session.resourceLoader.getSkills().skills.length).toBeGreaterThan(0);
		expect(session.resourceLoader.getSkills().skills.some((s) => s.name === "test-skill")).toBe(true);
	});

	it.each([false, true])("loads bundled skills as fallbacks unless disabled (noSkills=%s)", async (noSkills) => {
		writeFileSync(
			join(tempDir, "skills", "web-testing.md"),
			"---\nname: web-testing\ndescription: Local workflow\n---\n",
		);
		const resourceLoader = new DefaultResourceLoader({
			cwd: tempDir,
			agentDir: tempDir,
			noSkills,
			extensionFactories: [{ name: "visual-preview", builtin: true, factory: visualPreview }],
		});
		await resourceLoader.reload();
		const harness = await createHarness({ resourceLoader });
		try {
			await harness.session.bindExtensions({});
			harness.session.setProjectPlugin("pdf", true);
			const { skills, diagnostics } = resourceLoader.getSkills();
			expect(diagnostics).toEqual([]);
			expect(skills.find((skill) => skill.name === "web-testing")?.description).toBe(
				noSkills ? undefined : "Local workflow",
			);
			expect(harness.session.systemPrompt.includes("<name>pdf-review</name>")).toBe(!noSkills);
		} finally {
			harness.cleanup();
		}
	});

	it("removes disabled plugin declarations, rules and skills from requests on the same branch", async () => {
		const resourceLoader = new DefaultResourceLoader({
			cwd: tempDir,
			agentDir: tempDir,
			extensionFactories: [{ name: "visual-preview", builtin: true, factory: visualPreview }],
		});
		await resourceLoader.reload();
		const { session, setResponses, cleanup } = await createHarness({ resourceLoader });
		try {
			await session.bindExtensions({});
			const requests: string[] = [];
			setResponses(
				["first", "second"].map((reply) => (context) => {
					requests.push(JSON.stringify(context));
					return fauxAssistantMessage(reply);
				}),
			);
			await session.prompt("one");
			expect(requests[0]).toContain("web-testing");
			expect(requests[0]).not.toMatch(/"name":"pdf"|For PDF layout|pdf-review/);
			session.setProjectPlugin("browser", false);
			session.setProjectPlugin("pdf", true);
			await session.prompt("two");
			expect(requests[1]).not.toMatch(/"name":"browser"|Verify affected web behavior|web-testing/);
			expect(requests[1]).toContain("pdf-review");
			await session.reload();
			session.setActiveToolsByName(["read", "browser", "pdf"]);
			expect(session.systemPrompt).toContain("<name>pdf-review</name>");
			expect(session.systemPrompt).not.toContain("<name>web-testing</name>");
			expect(resourceLoader.getSkills().skills.map((skill) => skill.name)).toEqual(["test-skill", "pdf-review"]);
		} finally {
			cleanup();
		}
	});

	it("should have empty skills when resource loader returns none (--no-skills)", async () => {
		const resourceLoader: ResourceLoader = {
			getExtensions: () => ({ extensions: [], errors: [], runtime: createExtensionRuntime() }),
			getSkills: () => ({ skills: [], diagnostics: [] }),
			getPrompts: () => ({ prompts: [], diagnostics: [] }),
			getThemes: () => ({ themes: [], diagnostics: [] }),
			getAgentsFiles: () => ({ agentsFiles: [] }),
			getSystemPrompt: () => undefined,
			getSystemPromptSource: () => undefined,
			getAppendSystemPrompt: () => [],
			getAppendSystemPromptSources: () => [],
			extendResources: () => {},
			reload: async () => {},
		};

		const { session } = await createAgentSession({
			cwd: tempDir,
			agentDir: tempDir,
			sessionManager: SessionManager.inMemory(),
			resourceLoader,
		});

		expect(session.resourceLoader.getSkills().skills).toEqual([]);
		expect(session.resourceLoader.getSkills().diagnostics).toEqual([]);
	});

	it("should use provided skills when resource loader supplies them", async () => {
		const customSkill = {
			name: "custom-skill",
			description: "A custom skill",
			filePath: "/fake/path/SKILL.md",
			baseDir: "/fake/path",
			sourceInfo: createSyntheticSourceInfo("/fake/path/SKILL.md", { source: "sdk" }),
			disableModelInvocation: false,
		};

		const resourceLoader: ResourceLoader = {
			getExtensions: () => ({ extensions: [], errors: [], runtime: createExtensionRuntime() }),
			getSkills: () => ({ skills: [customSkill], diagnostics: [] }),
			getPrompts: () => ({ prompts: [], diagnostics: [] }),
			getThemes: () => ({ themes: [], diagnostics: [] }),
			getAgentsFiles: () => ({ agentsFiles: [] }),
			getSystemPrompt: () => undefined,
			getSystemPromptSource: () => undefined,
			getAppendSystemPrompt: () => [],
			getAppendSystemPromptSources: () => [],
			extendResources: () => {},
			reload: async () => {},
		};

		const { session } = await createAgentSession({
			cwd: tempDir,
			agentDir: tempDir,
			sessionManager: SessionManager.inMemory(),
			resourceLoader,
		});

		expect(session.resourceLoader.getSkills().skills).toEqual([customSkill]);
		expect(session.resourceLoader.getSkills().diagnostics).toEqual([]);
	});
});
