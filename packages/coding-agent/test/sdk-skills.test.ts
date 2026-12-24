import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	fauxAssistantMessage,
	fauxToolCall,
	getCurrentSystemPrompt,
	getCurrentTools,
	type TranscriptContext,
} from "@earendil-works/pi-ai";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createExtensionRuntime } from "../src/core/extensions/loader.ts";
import { DefaultResourceLoader, type ResourceLoader } from "../src/core/resource-loader.ts";
import { createAgentSession } from "../src/core/sdk.ts";
import { SessionManager } from "../src/core/session-manager.ts";
import { createSyntheticSourceInfo } from "../src/core/source-info.ts";
import toolSearch from "../src/extensions/tool-search/index.ts";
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

	it.each([
		{ tool: "browser", skill: "web-testing", other: "pdf" },
		{ tool: "pdf", skill: "pdf-review", other: "browser" },
	] as const)(
		"loads only $tool and its bundled skill on search or explicit invocation",
		async ({ tool, skill, other }) => {
			const resourceLoader = new DefaultResourceLoader({
				cwd: tempDir,
				agentDir: tempDir,
				extensionFactories: [
					{ name: "visual-preview", builtin: true, factory: visualPreview },
					{ name: "tool-search", builtin: true, factory: toolSearch },
				],
			});
			await resourceLoader.reload();
			const { session, setResponses, cleanup } = await createHarness({ resourceLoader });
			try {
				await session.bindExtensions({});
				const requests: TranscriptContext[] = [];
				const record = (context: TranscriptContext) => {
					requests.push(context);
					return requests.length === 1
						? fauxAssistantMessage(fauxToolCall("tool_search", { query: tool, limit: 1 }), {
								stopReason: "toolUse",
							})
						: fauxAssistantMessage("Done.");
				};
				setResponses([record, record, record, record]);
				await session.prompt(`Use ${tool}.`);
				await session.prompt("Check again.");
				const names = (request: TranscriptContext) => getCurrentTools(request.messages).map((tool) => tool.name);
				expect(names(requests[0])).toContain("tool_search");
				expect(names(requests[0])).not.toContain(tool);
				const initialPrompt = getCurrentSystemPrompt(requests[0].messages);
				expect(initialPrompt).toContain(`tool_search with query "${tool}"`);
				expect(initialPrompt).not.toMatch(/web-testing|pdf-review|Verify affected web behavior|For PDF layout/);
				for (const request of requests.slice(1)) {
					expect(names(request)).toContain(tool);
					expect(names(request)).not.toContain(other);
					expect(getCurrentSystemPrompt(request.messages)).toContain(skill);
					expect(getCurrentSystemPrompt(request.messages)).toContain(`tool_search with query "${other}"`);
				}
				const searched = session.sessionManager.getLeafId()!;
				session.setProjectPlugin(other, true);
				session.setProjectPlugin(tool, true);
				session.setProjectPlugin(tool, "auto");
				expect(session.getActiveToolNames()).not.toContain(tool);
				await session.prompt(`/skill:${skill} Check again.`);
				expect(names(requests[3])).toContain(tool);
				// The other tool was always on. Returning it to Auto should not count as discovery.
				const explicit = session.sessionManager.getLeafId()!;
				session.setProjectPlugin(other, "auto");
				await session.navigateTree(searched, { summarize: false });
				await session.navigateTree(explicit, { summarize: false });
				expect(session.getActiveToolNames()).toContain(tool);
				expect(session.getActiveToolNames()).not.toContain(other);
				session.settingsManager.setProjectTrusted(false);
				session.setProjectPlugin(tool, true);
				expect(session.getCallableToolNames()).not.toContain(tool);
			} finally {
				cleanup();
			}
		},
	);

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
			session.setProjectPlugin("pdf", false);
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
