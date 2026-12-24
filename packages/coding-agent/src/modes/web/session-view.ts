import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { ImageContent, TextContent } from "@earendil-works/pi-ai";
import { type Component, Container, SelectList, SettingsList } from "@earendil-works/pi-tui";
import type { ReplacedSessionContext } from "../../core/extensions/index.ts";
import type { SessionManager } from "../../core/session-manager.ts";
import type { PluginSettings, SettingsManager } from "../../core/settings-manager.ts";
import { ExtensionSelectorComponent } from "../interactive/components/extension-selector.ts";
import { ModelSelectorComponent } from "../interactive/components/model-selector.ts";
import { SessionSelectorComponent } from "../interactive/components/session-selector.ts";
import { SettingsSelectorComponent } from "../interactive/components/settings-selector.ts";
import { ThinkingSelectorComponent } from "../interactive/components/thinking-selector.ts";
import { TreeSelectorComponent } from "../interactive/components/tree-selector.ts";
import { UserMessageSelectorComponent } from "../interactive/components/user-message-selector.ts";
import type { WebTerminal } from "./web-terminal.ts";

type Block =
	| { type: "text" | "thinking" | "code"; text: string }
	| { type: "image"; mimeType: string; data: string }
	| { type: "tool"; name: string; text: string };

interface WebMessage {
	role: "user" | "assistant" | "tool" | "note";
	blocks: Block[];
	title?: string;
}

function contentBlocks(content: string | readonly (TextContent | ImageContent)[]): Block[] {
	if (typeof content === "string") return [{ type: "text", text: content }];
	return content.map((item) =>
		item.type === "text"
			? { type: "text", text: item.text }
			: { type: "image", mimeType: item.mimeType, data: item.data },
	);
}

export function webMessage(message: AgentMessage, hideThinking: boolean): WebMessage | undefined {
	switch (message.role) {
		case "user":
			return { role: "user", blocks: contentBlocks(message.content) };
		case "assistant": {
			const blocks: Block[] = [];
			for (const item of message.content) {
				if (item.type === "text") blocks.push({ type: "text", text: item.text });
				if (item.type === "thinking" && !hideThinking && item.thinking)
					blocks.push({ type: "thinking", text: item.thinking });
				if (item.type === "toolCall")
					blocks.push({ type: "tool", name: item.name, text: JSON.stringify(item.arguments, null, 2) });
			}
			if (message.errorMessage) blocks.push({ type: "text", text: message.errorMessage });
			return { role: "assistant", blocks };
		}
		case "toolResult":
			return { role: "tool", title: message.toolName, blocks: contentBlocks(message.content) };
		case "bashExecution":
			return { role: "tool", title: message.command, blocks: [{ type: "code", text: message.output }] };
		case "custom":
			return message.display
				? { role: "note", title: message.customType, blocks: contentBlocks(message.content) }
				: undefined;
		case "compactionSummary":
		case "branchSummary":
			return {
				role: "note",
				title: message.role === "compactionSummary" ? "压缩摘要" : "分支摘要",
				blocks: contentBlocks(message.summary),
			};
		default:
			return undefined;
	}
}

export function webHistory(
	manager: SessionManager,
	hideThinking: boolean,
	showImages: boolean,
	id = manager.getSessionId(),
) {
	const messages: (WebMessage & { id: string })[] = [];
	for (const entry of manager.buildContextEntries()) {
		if (entry.type === "message") {
			const message = webMessage(entry.message, hideThinking);
			if (message) messages.push({ ...message, id: entry.id });
		} else if (entry.type === "custom_message" && entry.display) {
			messages.push({ id: entry.id, role: "note", title: entry.customType, blocks: contentBlocks(entry.content) });
		} else if (entry.type === "compaction" || entry.type === "branch_summary") {
			messages.push({
				id: entry.id,
				role: "note",
				title: entry.type === "compaction" ? "压缩摘要" : "分支摘要",
				blocks: contentBlocks(entry.summary),
			});
		}
	}
	if (!showImages) {
		for (const message of messages) message.blocks = message.blocks.filter((block) => block.type !== "image");
	}
	return { id, leaf: manager.getLeafId(), hideThinking, showImages, messages };
}

export function dialogKind(component?: Component) {
	if (component instanceof SettingsSelectorComponent) return "settings";
	if (component instanceof ModelSelectorComponent) return "model";
	if (component instanceof ThinkingSelectorComponent) return "thinking";
	if (component instanceof SessionSelectorComponent) return "sessions";
	if (component instanceof TreeSelectorComponent && component.capturesViewportInput) return "tree";
	if (component instanceof UserMessageSelectorComponent) return "fork";
	return "prompt";
}

export function dialogList(
	component: Component | null,
): (Component & Pick<SelectList, "getChoices" | "choose">) | undefined {
	if (component instanceof TreeSelectorComponent)
		return component.capturesViewportInput ? component.getTreeList() : undefined;
	if (component instanceof UserMessageSelectorComponent) return component.getMessageList();
	if (component instanceof SettingsList)
		return component.activeSubmenu ? dialogList(component.activeSubmenu) : component;
	if (
		component instanceof ModelSelectorComponent ||
		component instanceof SelectList ||
		component instanceof SessionSelectorComponent ||
		component instanceof ExtensionSelectorComponent
	)
		return component;
	if (component instanceof Container) {
		for (const child of component.children) {
			const found = dialogList(child);
			if (found) return found;
		}
	}
	return undefined;
}

export type WebAction =
	| {
			type:
				| "draft"
				| "attachmentPreview"
				| "removeAttachment"
				| "attachImagePath"
				| "archive"
				| "archiveProject"
				| "deleteProject"
				| "restore"
				| "deleteSession"
				| "focusSession"
				| "defaultDirectory"
				| "command"
				| "browse"
				| "choose"
				| "diff";
			value: string;
	  }
	| { type: "project" | "resume"; value: string; addProject?: boolean }
	| { type: "renameProject"; value: string; cwd?: string }
	| { type: "renameSession"; value: string; name: string }
	| { type: "complete"; value: string; cursor?: number }
	| { type: "submit" | "followUp" | "steer"; value: string; attachments?: string[] }
	| { type: "keys"; value: string[] }
	| { type: "toggle"; value: string; checked: boolean }
	| { type: "attach"; name: string; data: string }
	| { type: "stop" | "projects" | "changes" | "archives" | "subscriptionUsage" | "connectUsage" | "updateModels" };

export function parseAction(body: unknown): WebAction | undefined {
	if (!body || typeof body !== "object" || !("type" in body)) return;
	switch (body.type) {
		case "stop":
		case "archives":
		case "projects":
		case "changes":
		case "subscriptionUsage":
		case "connectUsage":
		case "updateModels":
			return { type: body.type };
		case "submit":
		case "steer":
		case "followUp": {
			if (!("value" in body) || typeof body.value !== "string") return;
			if (!("attachments" in body)) return { type: body.type, value: body.value };
			const ids = body.attachments;
			if (
				Array.isArray(ids) &&
				ids.every((id): id is string => typeof id === "string") &&
				new Set(ids).size === ids.length
			)
				return { type: body.type, value: body.value, attachments: ids };
			break;
		}
		case "draft":
		case "focusSession":
		case "defaultDirectory":
		case "attachmentPreview":
		case "removeAttachment":
		case "attachImagePath":
		case "archive":
		case "archiveProject":
		case "deleteProject":
		case "restore":
		case "deleteSession":
		case "command":
		case "diff":
		case "browse":
		case "choose":
			if ("value" in body && typeof body.value === "string") return { type: body.type, value: body.value };
			break;
		case "project":
		case "resume":
			if ("value" in body && typeof body.value === "string")
				return { type: body.type, value: body.value, addProject: "addProject" in body && body.addProject === true };
			break;
		case "complete": {
			if (!("value" in body) || typeof body.value !== "string") return;
			if (!("cursor" in body)) return { type: "complete", value: body.value };
			const cursor = body.cursor;
			if (typeof cursor === "number" && Number.isInteger(cursor) && cursor >= 0 && cursor <= body.value.length)
				return { type: "complete", value: body.value, cursor };
			break;
		}
		case "renameSession":
			if (
				"value" in body &&
				typeof body.value === "string" &&
				"name" in body &&
				typeof body.name === "string" &&
				body.name.trim()
			)
				return { type: "renameSession", value: body.value, name: body.name.trim() };
			break;
		case "renameProject":
			if ("value" in body && typeof body.value === "string") {
				if (!("cwd" in body)) return { type: "renameProject", value: body.value };
				if (typeof body.cwd === "string") return { type: "renameProject", value: body.value, cwd: body.cwd };
			}
			break;
		case "keys":
			if (
				"value" in body &&
				Array.isArray(body.value) &&
				body.value.length <= 128 &&
				body.value.every((key) => typeof key === "string")
			)
				return { type: body.type, value: body.value };
			break;
		case "toggle":
			if (
				"value" in body &&
				typeof body.value === "string" &&
				"checked" in body &&
				typeof body.checked === "boolean"
			)
				return { type: "toggle", value: body.value, checked: body.checked };
			break;
		case "attach":
			if (
				"name" in body &&
				typeof body.name === "string" &&
				"data" in body &&
				typeof body.data === "string" &&
				/^[A-Za-z0-9+/]*={0,2}$/.test(body.data)
			)
				return { type: body.type, name: body.name, data: body.data };
	}
	return;
}

export interface WebSessionRow {
	id?: string;
	file?: string;
	label: string;
	saved: boolean;
	modified: number;
	status?: "idle" | "working" | "blocked" | "done" | "error";
}

export interface WebSessionView {
	manager(): SessionManager;
	settings(): SettingsManager;
	syncProjectPlugin<K extends keyof PluginSettings>(name: K, mode: Required<PluginSettings>[K]): void;
	context(): ReplacedSessionContext;
	pendingText(): string;
	row(): WebSessionRow | undefined;
	foreground(active: boolean): void;
	dispose(): Promise<void>;
	shutdown(): Promise<void>;
	rename(name: string): void;
	canReuseDraft(): boolean;
	recheckProjectTrust(): Promise<boolean>;
	canRemove(): boolean;
	state(editor?: WebTerminal): object;
	history(): ReturnType<typeof webHistory>;
	action(action: WebAction, dialogId?: number, signal?: AbortSignal, editor?: WebTerminal): Promise<unknown>;
}
