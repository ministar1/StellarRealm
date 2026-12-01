import type { AssistantMessage, ModelThinkingLevel, Usage } from "@earendil-works/pi-ai";
import { cacheHitRate, cost, type ModelChoice, type Transcript } from "@p2/app/v1/web";
import type { ActiveStats } from "@p2/app/v1/worker";

const thinkingLabels: Record<ModelThinkingLevel, string> = {
	off: "关闭",
	minimal: "极低",
	low: "低",
	medium: "中",
	high: "高",
	xhigh: "极高",
	max: "最高",
};

function responseSpeed(response?: AssistantMessage): string | undefined {
	const first = response?.timeToFirstTokenMs;
	const total = response?.durationMs;
	if (!response?.usage || first === undefined || total === undefined || !Number.isFinite(first) || first < 0) return;
	const elapsed = total - first;
	const { output, totalTokens } = response.usage;
	if (!Number.isFinite(elapsed) || elapsed <= 0 || !Number.isFinite(output) || output < 0 || (!output && !totalTokens))
		return;
	return `${((1000 * output) / elapsed).toFixed(1)} tok/s`;
}

export function SessionStatusPanel({
	model,
	thinkingLevel,
	stats,
	contextWindow,
	responseStats,
	autoCompact,
	usage,
	cwd,
	title,
}: {
	model?: ModelChoice["model"];
	thinkingLevel?: ModelThinkingLevel;
	stats?: ActiveStats;
	contextWindow?: number;
	responseStats?: Transcript["responseStats"];
	autoCompact?: boolean;
	usage?: Usage;
	cwd?: string;
	title?: string;
}) {
	const response = responseStats?.latest;
	const first = response?.timeToFirstTokenMs;
	const hit = stats?.latestAssistantUsage && cacheHitRate(stats.latestAssistantUsage);
	const contextTokens = stats?.contextTokens;
	const context = contextTokens?.toLocaleString("zh-CN");
	const fields: [string, string | undefined][] = [
		["模型", model?.modelId],
		["思考强度", thinkingLevel && thinkingLabels[thinkingLevel]],
		[
			"上下文占用",
			contextWindow && contextTokens !== undefined
				? `${context} / ${contextWindow.toLocaleString("zh-CN")}（${((100 * contextTokens) / contextWindow).toFixed(1)}%）`
				: context,
		],
		["工具调用", responseStats && `${responseStats.incomplete ? "至少 " : ""}${responseStats.toolCalls} 次`],
		[
			"首字时间",
			first !== undefined && Number.isFinite(first) && first >= 0 ? `${(first / 1000).toFixed(2)} s` : undefined,
		],
		["输出速度", responseSpeed(response)],
	];
	if (model) fields.push(["提供方", model.provider]);
	if (response && model && (response.model !== model.modelId || response.provider !== model.provider))
		fields.push(["上次响应模型", `${response.provider}/${response.model}`]);
	if (usage)
		fields.push(
			["会话总输入", usage.input.toLocaleString("zh-CN")],
			["会话总输出", usage.output.toLocaleString("zh-CN")],
			["会话缓存读取", usage.cacheRead.toLocaleString("zh-CN")],
			["会话缓存写入", usage.cacheWrite.toLocaleString("zh-CN")],
			["会话总费用", cost(usage.cost.total)],
		);
	if (hit !== undefined) fields.push(["缓存命中", `${(100 * hit).toFixed(1)}%`]);
	if (autoCompact !== undefined) fields.push(["自动压缩", autoCompact ? "开启" : "关闭"]);
	if (title) fields.push(["会话", title]);
	if (cwd) fields.push(["目录", cwd]);
	return (
		<section className="session-status-panel" aria-label="会话状态">
			<dl>
				{fields.map(([label, value]) => (
					<div key={label}>
						<dt>{label}</dt>
						<dd>{value ?? "—"}</dd>
					</div>
				))}
			</dl>
		</section>
	);
}
