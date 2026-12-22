import type { Skill } from "../../core/skills.ts";

export const previewSkillTools = new Map([
	["web-testing", "browser"],
	["pdf-review", "pdf"],
]);

/** A project or user skill with the same name is independent of the preview tools. */
export function filterPreviewSkills(skills: Skill[], getActiveTools: () => string[]): Skill[] {
	let active: string[] | undefined;
	return skills.filter((skill) => {
		if (skill.sourceInfo?.source !== "extension:builtin:visual-preview") return true;
		const tool = previewSkillTools.get(skill.name);
		if (!tool) return true;
		active ??= getActiveTools();
		return active.includes(tool);
	});
}
