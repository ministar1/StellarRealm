import type { AgentSession } from "../../../core/agent-session.ts";
import { computeCacheWaste } from "../../../core/cache-stats.ts";
import { formatCacheWarmingStatus } from "../../../core/cache-warmer.ts";
import { getUsageCostBreakdown } from "../../../core/usage-totals.ts";
import { uiText } from "../../../utils/ui-text.ts";
import { theme } from "../theme/theme.ts";
import { formatTokens } from "./footer.ts";
import { ThemedText } from "./themed-text.ts";

interface InfoSection {
	title: string;
	rows: [string, string | number][];
}

function sessionInfoSections(session: AgentSession): InfoSection[] {
	const stats = session.getSessionStats();
	const name = session.sessionManager.getSessionName();
	const identity: InfoSection = { title: uiText("Session Info"), rows: [] };
	if (name) identity.rows.push([uiText("Name:"), name]);
	identity.rows.push([uiText("File:"), stats.sessionFile ?? uiText("In-memory")], [uiText("ID:"), stats.sessionId]);

	const messages: InfoSection = {
		title: uiText("Messages"),
		rows: [
			[uiText("Total:"), stats.totalMessages],
			[uiText("User:"), stats.userMessages],
			[uiText("Assistant:"), stats.assistantMessages],
			[uiText("Tools:"), uiText`${stats.toolCalls} calls, ${stats.toolResults} results`],
		],
	};
	const { input, cacheRead, cacheWrite, output, total } = stats.tokens;
	const promptTokens = input + cacheRead + cacheWrite;
	const tokens: InfoSection = { title: uiText("Tokens"), rows: [[uiText("Input:"), promptTokens.toLocaleString()]] };
	if (promptTokens > 0 && (cacheRead > 0 || cacheWrite > 0)) {
		const hitRate = ((cacheRead / promptTokens) * 100).toFixed(1);
		const written = cacheWrite > 0 ? ` ${uiText`(${cacheWrite.toLocaleString()} written to cache)`}` : "";
		tokens.rows.push(
			[uiText("Cached:"), `${cacheRead.toLocaleString()} (${hitRate}%)`],
			[uiText("Uncached:"), `${(input + cacheWrite).toLocaleString()}${written}`],
		);
	}
	tokens.rows.push([uiText("Output:"), output.toLocaleString()], [uiText("Total:"), total.toLocaleString()]);

	const status = session.cacheWarmingStatus;
	const warming: InfoSection = {
		title: uiText("Cache Warming"),
		rows: [
			[uiText("Mode:"), uiText(session.settingsManager.getCacheWarmingMode())],
			[
				uiText("Status:"),
				status ? formatCacheWarmingStatus(status) : uiText("Inactive (cache warming unavailable)"),
			],
		],
	};
	if (status?.decision?.economicsAvailable) {
		warming.rows.push(
			[uiText("Cache miss penalty:"), `$${status.decision.missCost.toFixed(3)}`],
			[uiText("Refresh cost:"), `$${status.decision.warmCost.toFixed(3)}`],
		);
	}

	const sections = [identity, messages, tokens, warming];
	const entries = session.sessionManager.getEntries();
	const waste = computeCacheWaste(entries, session.modelRuntime);
	if (stats.cost > 0 || waste.missedTokens > 0) {
		const cost: InfoSection = { title: uiText("Cost"), rows: [[uiText("Total:"), `$${stats.cost.toFixed(3)}`]] };
		// A single billed model can differ from the selected one (e.g. OpenRouter auto).
		const breakdown = getUsageCostBreakdown(entries);
		if (breakdown.length > 1 || breakdown[0]?.key !== `${session.model?.provider}/${session.model?.id}`) {
			for (const entry of breakdown) {
				cost.rows.push([
					`${entry.key}:`,
					`$${entry.cost.toFixed(3)} ${uiText`(${formatTokens(entry.tokens)} tokens)`}`,
				]);
			}
		}
		if (waste.missedTokens > 0) {
			const misses = waste.missCount === 1 ? uiText("1 miss") : uiText`${waste.missCount} misses`;
			const detail = uiText`${waste.missedTokens.toLocaleString()} tokens, ${misses}`;
			cost.rows.push([
				uiText("Cache Re-billed:"),
				waste.missedCost >= 0.0001 ? `$${waste.missedCost.toFixed(3)} (${detail})` : detail,
			]);
		}
		sections.push(cost);
	}
	return sections;
}

export class SessionInfoComponent extends ThemedText {
	readonly sections: InfoSection[];

	constructor(session: AgentSession) {
		const sections = sessionInfoSections(session);
		super(
			() =>
				sections
					.map(({ title, rows }) =>
						[theme.bold(title), ...rows.map(([label, value]) => `${theme.fg("dim", label)} ${value}`)].join("\n"),
					)
					.join("\n\n"),
			1,
			0,
		);
		this.sections = sections;
	}
}
