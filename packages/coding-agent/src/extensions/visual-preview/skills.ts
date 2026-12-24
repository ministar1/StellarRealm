import { join } from "node:path";
import { getDocsPath } from "../../config.ts";
import type { Skill } from "../../core/skills.ts";

export const previewToolNames = ["browser", "pdf"] as const;
type PreviewToolName = (typeof previewToolNames)[number];

export const previewSkillTools = new Map<string, PreviewToolName>([
	["web-testing", "browser"],
	["pdf-review", "pdf"],
]);

export const previewDiscoveryHints = {
	browser: 'For local web testing, call tool_search with query "browser" and limit 1.',
	pdf: 'For PDF review, call tool_search with query "pdf" and limit 1.',
} satisfies Record<PreviewToolName, string>;

export function previewSkillPath(name: string): string {
	return join(getDocsPath(), "skills", name, "SKILL.md");
}

export function getBundledPreviewTool(skill: Skill): PreviewToolName | undefined {
	return skill.sourceInfo?.source === "extension:builtin:visual-preview"
		? previewSkillTools.get(skill.name)
		: undefined;
}

/** A project or user skill with the same name is independent of the preview tools. */
export function filterPreviewSkills(skills: Skill[], getActiveTools: () => string[]): Skill[] {
	let active: string[] | undefined;
	return skills.filter((skill) => {
		const tool = getBundledPreviewTool(skill);
		if (!tool) return true;
		active ??= getActiveTools();
		return active.includes(tool);
	});
}
