import { isAbsolute, relative, resolve, sep } from "node:path";
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import type { AssistantMessage } from "@earendil-works/pi-ai/compat";
import { type Component, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { AgentSession } from "../../../core/agent-session.ts";
import { areExperimentalFeaturesEnabled } from "../../../core/experimental.ts";
import type { ContextUsage } from "../../../core/extensions/types.ts";
import type { ReadonlyFooterDataProvider } from "../../../core/footer-data-provider.ts";
import { isUnknownModel } from "../../../core/model-resolver.ts";
import { addUsageToTotals, createUsageTotals, type UsageTotals } from "../../../core/usage-totals.ts";
import { theme } from "../theme/theme.ts";

/**
 * Sanitize text for display in a single-line status.
 * Removes newlines, tabs, carriage returns, and other control characters.
 */
function sanitizeStatusText(text: string): string {
	// Replace newlines, tabs, carriage returns with space, then collapse multiple spaces
	return text
		.replace(/[\r\n\t]/g, " ")
		.replace(/ +/g, " ")
		.trim();
}

/**
 * Format token counts for compact footer display.
 */
export function formatTokens(count: number): string {
	if (count < 1000) return count.toString();
	if (count < 10000) return `${(count / 1000).toFixed(1)}k`;
	if (count < 1000000) return `${Math.round(count / 1000)}k`;
	if (count < 10000000) return `${(count / 1000000).toFixed(1)}M`;
	return `${Math.round(count / 1000000)}M`;
}

export function formatCwdForFooter(cwd: string, home: string | undefined): string {
	if (!home) return cwd;

	const resolvedCwd = resolve(cwd);
	const resolvedHome = resolve(home);
	const relativeToHome = relative(resolvedHome, resolvedCwd);
	const isInsideHome =
		relativeToHome === "" ||
		(relativeToHome !== ".." && !relativeToHome.startsWith(`..${sep}`) && !isAbsolute(relativeToHome));

	if (!isInsideHome) return cwd;
	return relativeToHome === "" ? "~" : `~${sep}${relativeToHome}`;
}

interface SessionStats {
	session: AgentSession;
	sessionId: string;
	leafId: string | null;
	entryCount: number;
	limitsModel: unknown;
	usageTotals: UsageTotals;
	latestCacheHitRate: number | undefined;
	latestResponse: AssistantMessage | undefined;
	toolCalls: number;
	contextUsage: ContextUsage | undefined;
}

const thinkingLabels: Record<ThinkingLevel, string> = {
	off: "关闭",
	minimal: "极低",
	low: "低",
	medium: "中",
	high: "高",
	xhigh: "极高",
	max: "最高",
};

/** Fill each row from its right edge, with the highest-priority field first. */
function statusRows(width: number, fields: string[]): string[] {
	const rows: string[] = [];
	let row = "";
	for (const field of fields) {
		const part = truncateToWidth(field.replace(/[\r\n\t]/g, " "), width, "…");
		if (row && visibleWidth(part) + 3 + visibleWidth(row) > width) {
			rows.push(row);
			row = "";
		}
		row = row ? `${part} · ${row}` : part;
	}
	if (row) rows.push(row);
	return rows.map((line) => " ".repeat(width - visibleWidth(line)) + theme.fg("dim", line));
}

function formatResponseSpeed(message: AssistantMessage | undefined): string {
	const first = message?.timeToFirstTokenMs;
	const total = message?.durationMs;
	const usage = message?.usage;
	if (first == null || first < 0 || total == null || !usage || !Number.isFinite(usage.output) || usage.output < 0) {
		return "—";
	}
	// Providers use an all-zero usage record when they did not report token counts.
	if (usage.output === 0 && usage.totalTokens === 0) return "—";
	const durationMs = total - first;
	if (!Number.isFinite(durationMs) || durationMs <= 0) return "—";
	return ((usage.output * 1000) / durationMs).toFixed(1);
}

/**
 * Footer component that shows pwd, token stats, and context usage.
 * Computes token/context stats from session, gets git branch and extension statuses from provider.
 */
export class FooterComponent implements Component {
	private autoCompactEnabled = true;
	private session: AgentSession;
	private footerData: ReadonlyFooterDataProvider;
	private sessionStats?: SessionStats;

	constructor(session: AgentSession, footerData: ReadonlyFooterDataProvider) {
		this.session = session;
		this.footerData = footerData;
	}

	setSession(session: AgentSession): void {
		this.session = session;
	}

	setAutoCompactEnabled(enabled: boolean): void {
		this.autoCompactEnabled = enabled;
	}

	/**
	 * No-op: git branch caching now handled by provider.
	 * Kept for compatibility with existing call sites in interactive-mode.
	 */
	invalidate(): void {
		// No-op: git branch is cached/invalidated by provider
	}

	/**
	 * Clean up resources.
	 * Git watcher cleanup now handled by provider.
	 */
	dispose(): void {
		// Git watcher cleanup handled by provider
	}

	/**
	 * Usage totals and context usage scan the whole session, and the footer renders on every frame.
	 * Entries are append-only and every append moves the leaf, so the results only change with the
	 * session, leaf, entry count, or the model whose context window applies.
	 */
	private getSessionStats(): SessionStats {
		const sessionManager = this.session.sessionManager;
		const entryCount = sessionManager.getEntryCount();
		const sessionId = sessionManager.getSessionId();
		const leafId = sessionManager.getLeafId();
		const limitsModel = this.session.routedModel?.model ?? this.session.model;
		const cached = this.sessionStats;
		if (
			cached &&
			cached.session === this.session &&
			cached.sessionId === sessionId &&
			cached.leafId === leafId &&
			cached.entryCount === entryCount &&
			cached.limitsModel === limitsModel
		) {
			return cached;
		}

		// Calculate cumulative usage from ALL session entries (not just post-compaction messages)
		const usageTotals = createUsageTotals();
		for (const entry of sessionManager.getEntries()) {
			if (entry.type === "usage") {
				addUsageToTotals(usageTotals, entry.usage);
			} else if (
				entry.type === "message" &&
				(entry.message.role === "assistant" || entry.message.role === "toolResult") &&
				entry.message.usage
			) {
				addUsageToTotals(usageTotals, entry.message.usage);
			} else if ((entry.type === "branch_summary" || entry.type === "compaction") && entry.usage) {
				addUsageToTotals(usageTotals, entry.usage);
			}
		}

		// A conversation follows the active branch, including messages before compaction.
		let latestResponse: AssistantMessage | undefined;
		let toolCalls = 0;
		for (const entry of sessionManager.getBranch()) {
			if (entry.type !== "message" || entry.message.role !== "assistant") continue;
			latestResponse = entry.message;
			for (const block of entry.message.content) {
				if (block.type === "toolCall") toolCalls++;
			}
		}
		const usage = latestResponse?.usage;
		const promptTokens = usage ? usage.input + usage.cacheRead + usage.cacheWrite : 0;
		const latestCacheHitRate = usage && promptTokens > 0 ? (usage.cacheRead / promptTokens) * 100 : undefined;

		// Calculate context usage from session (handles compaction correctly).
		// After compaction, tokens are unknown until the next LLM response.
		const contextUsage = this.session.getContextUsage();
		this.sessionStats = {
			session: this.session,
			sessionId,
			leafId,
			entryCount,
			limitsModel,
			usageTotals,
			latestCacheHitRate,
			latestResponse,
			toolCalls,
			contextUsage,
		};
		return this.sessionStats;
	}

	private getCwd(): string {
		return formatCwdForFooter(this.session.sessionManager.getCwd(), process.env.HOME || process.env.USERPROFILE);
	}

	private getCostText(cost: number, subscriptionSuffix: string): string | undefined {
		const provider = this.session.state.model?.provider;
		// Kimi Coding is subscription-backed despite using API-key authentication.
		const subscription =
			provider && (provider === "kimi-coding" || this.session.modelRuntime.isUsingSubscription(provider));
		if (!cost && !subscription) return undefined;
		return `$${cost.toFixed(3)}${subscription ? subscriptionSuffix : ""}`;
	}

	private getExtensionStatusLine(): string {
		return Array.from(this.footerData.getExtensionStatuses())
			.sort(([a], [b]) => a.localeCompare(b))
			.map(([, text]) => sanitizeStatusText(text))
			.join(" ");
	}

	renderStatusBar(width: number): string[] {
		if (width <= 0) return [];
		const { latestResponse, toolCalls, contextUsage, usageTotals, latestCacheHitRate } = this.getSessionStats();
		const rate = `${formatResponseSpeed(latestResponse)} tok/s`;
		const speed = `输出速度 ${rate}`;
		if (visibleWidth(speed) > width) {
			const compactRate = visibleWidth(rate) <= width ? rate : width >= 5 ? "tok/s" : "—";
			return statusRows(width, [compactRate]);
		}

		const first = latestResponse?.timeToFirstTokenMs;
		let latency = "—";
		if (first !== undefined && Number.isFinite(first) && first > 0) {
			latency = first < 1000 ? `${first} 毫秒` : `${(first / 1000).toFixed(2)} 秒`;
		}
		const { model: selected, thinkingLevel } = this.session.state;
		const model = isUnknownModel(selected) ? undefined : selected;
		const thinking = model ? (thinkingLabels[model.reasoning ? thinkingLevel : "off"] ?? "—") : "—";
		const percent = contextUsage?.percent;
		const contextWindow = contextUsage?.contextWindow ?? model?.contextWindow;
		const used = contextUsage?.tokens;
		let context = used != null && Number.isFinite(used) ? formatTokens(used) : "—";
		if (contextWindow) context += `/${formatTokens(contextWindow)}`;
		if (percent != null && Number.isFinite(percent)) context += `（${percent.toFixed(1)}%）`;
		if (percent != null && percent > 70) context = theme.fg(percent > 90 ? "error" : "warning", context);

		const fields = [
			theme.fg("accent", speed),
			`首字时间 ${latency}`,
			`工具调用 ${toolCalls} 次`,
			`上下文占用 ${context}`,
			`思考强度 ${thinking}`,
			`模型 ${model?.id ?? "—"}`,
		];
		const details: string[] = [];
		if (model && this.footerData.getAvailableProviderCount() > 1) details.push(`提供方 ${model.provider}`);
		const routed = this.session.routedModel;
		if (routed) {
			details.push(`实际模型 ${routed.model.id}`);
			if (routed.thinkingLevel) details.push(`实际思考强度 ${thinkingLabels[routed.thinkingLevel]}`);
		}
		if (usageTotals.input) details.push(`输入 ${formatTokens(usageTotals.input)}`);
		if (usageTotals.output) details.push(`输出 ${formatTokens(usageTotals.output)}`);
		if (usageTotals.cacheRead) details.push(`缓存读取 ${formatTokens(usageTotals.cacheRead)}`);
		if (usageTotals.cacheWrite) details.push(`缓存写入 ${formatTokens(usageTotals.cacheWrite)}`);
		if ((usageTotals.cacheRead || usageTotals.cacheWrite) && latestCacheHitRate !== undefined) {
			details.push(`缓存命中 ${latestCacheHitRate.toFixed(1)}%`);
		}
		const cost = this.getCostText(usageTotals.cost, "（订阅）");
		if (cost) details.push(`费用 ${cost}`);
		if (this.autoCompactEnabled) details.push("自动压缩");
		if (areExperimentalFeaturesEnabled()) details.push("实验功能");
		const location = [`目录 ${this.getCwd()}`];
		const branch = this.footerData.getGitBranch();
		if (branch) location.push(`分支 ${branch}`);
		const name = this.session.sessionManager.getSessionName();
		if (name) location.push(`会话 ${name}`);
		fields.push(...details.reverse(), ...location.reverse());
		const extensions = this.getExtensionStatusLine();
		if (extensions) fields.push(`扩展 ${extensions}`);
		return statusRows(width, fields);
	}

	render(width: number): string[] {
		const state = this.session.state;
		const { usageTotals, latestCacheHitRate, contextUsage } = this.getSessionStats();
		const contextWindow = contextUsage?.contextWindow ?? state.model?.contextWindow ?? 0;
		const contextPercentValue = contextUsage?.percent ?? 0;
		const contextPercent = contextUsage?.percent !== null ? contextPercentValue.toFixed(1) : "?";

		// Replace home directory with ~
		let pwd = this.getCwd();

		// Add git branch if available
		const branch = this.footerData.getGitBranch();
		if (branch) {
			pwd = `${pwd} (${branch})`;
		}

		// Add session name if set
		const sessionName = this.session.sessionManager.getSessionName();
		if (sessionName) {
			pwd = `${pwd} • ${sessionName}`;
		}

		// Build stats line
		const statsParts = [];
		if (usageTotals.input) statsParts.push(`↑${formatTokens(usageTotals.input)}`);
		if (usageTotals.output) statsParts.push(`↓${formatTokens(usageTotals.output)}`);
		if (usageTotals.cacheRead) statsParts.push(`R${formatTokens(usageTotals.cacheRead)}`);
		if (usageTotals.cacheWrite) statsParts.push(`W${formatTokens(usageTotals.cacheWrite)}`);
		if ((usageTotals.cacheRead > 0 || usageTotals.cacheWrite > 0) && latestCacheHitRate !== undefined) {
			statsParts.push(`CH${latestCacheHitRate.toFixed(1)}%`);
		}

		const cost = this.getCostText(usageTotals.cost, " (sub)");
		if (cost) statsParts.push(cost);

		// Colorize context percentage based on usage
		let contextPercentStr: string;
		const autoIndicator = this.autoCompactEnabled ? " (auto)" : "";
		const contextPercentDisplay =
			contextPercent === "?"
				? `?/${formatTokens(contextWindow)}${autoIndicator}`
				: `${contextPercent}%/${formatTokens(contextWindow)}${autoIndicator}`;
		if (contextPercentValue > 90) {
			contextPercentStr = theme.fg("error", contextPercentDisplay);
		} else if (contextPercentValue > 70) {
			contextPercentStr = theme.fg("warning", contextPercentDisplay);
		} else {
			contextPercentStr = contextPercentDisplay;
		}
		statsParts.push(contextPercentStr);
		if (areExperimentalFeaturesEnabled()) {
			statsParts.push(`${theme.fg("dim", "•")} ${theme.bold(theme.fg("warning", "xp"))}`);
		}

		let statsLeft = statsParts.join(" ");

		// Add model name on the right side, plus thinking level if model supports it
		const modelName = state.model?.id || "no-model";

		let statsLeftWidth = visibleWidth(statsLeft);

		// If statsLeft is too wide, truncate it
		if (statsLeftWidth > width) {
			statsLeft = truncateToWidth(statsLeft, width, "...");
			statsLeftWidth = visibleWidth(statsLeft);
		}

		// Calculate available space for padding (minimum 2 spaces between stats and model)
		const minPadding = 2;

		// Add thinking level indicator if model supports reasoning
		let rightSideWithoutProvider = modelName;
		if (state.model?.reasoning) {
			const thinkingLevel = state.thinkingLevel || "off";
			rightSideWithoutProvider =
				thinkingLevel === "off" ? `${modelName} • thinking off` : `${modelName} • ${thinkingLevel}`;
		}
		// A virtual model routes each request; show where the latest response went.
		const routed = this.session.routedModel;
		if (routed) {
			const level = routed.thinkingLevel ? ` • ${routed.thinkingLevel}` : "";
			rightSideWithoutProvider += ` → ${routed.model.id}${level}`;
		}

		// Prepend the provider in parentheses if there are multiple providers and there's enough room
		let rightSide = rightSideWithoutProvider;
		if (this.footerData.getAvailableProviderCount() > 1 && state.model) {
			rightSide = `(${state.model!.provider}) ${rightSideWithoutProvider}`;
			if (statsLeftWidth + minPadding + visibleWidth(rightSide) > width) {
				// Too wide, fall back
				rightSide = rightSideWithoutProvider;
			}
		}

		const rightSideWidth = visibleWidth(rightSide);
		const totalNeeded = statsLeftWidth + minPadding + rightSideWidth;

		let statsLine: string;
		if (totalNeeded <= width) {
			// Both fit - add padding to right-align model
			const padding = " ".repeat(width - statsLeftWidth - rightSideWidth);
			statsLine = statsLeft + padding + rightSide;
		} else {
			// Need to truncate right side
			const availableForRight = width - statsLeftWidth - minPadding;
			if (availableForRight > 0) {
				const truncatedRight = truncateToWidth(rightSide, availableForRight, "");
				const truncatedRightWidth = visibleWidth(truncatedRight);
				const padding = " ".repeat(Math.max(0, width - statsLeftWidth - truncatedRightWidth));
				statsLine = statsLeft + padding + truncatedRight;
			} else {
				// Not enough space for right side at all
				statsLine = statsLeft;
			}
		}

		// Apply dim to each part separately. statsLeft may contain color codes (for context %)
		// that end with a reset, which would clear an outer dim wrapper. So we dim the parts
		// before and after the colored section independently.
		const dimStatsLeft = theme.fg("dim", statsLeft);
		const remainder = statsLine.slice(statsLeft.length); // padding + rightSide
		const dimRemainder = theme.fg("dim", remainder);

		const pwdLine = truncateToWidth(theme.fg("dim", pwd), width, theme.fg("dim", "..."));
		const lines = [pwdLine, dimStatsLeft + dimRemainder];

		// Add extension statuses on a single line, sorted by key alphabetically
		const statusLine = this.getExtensionStatusLine();
		if (statusLine) {
			// Truncate to terminal width with dim ellipsis for consistency with footer style
			lines.push(truncateToWidth(statusLine, width, theme.fg("dim", "...")));
		}

		return lines;
	}
}
