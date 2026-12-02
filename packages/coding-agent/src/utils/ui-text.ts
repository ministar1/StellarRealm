import { AsyncLocalStorage } from "node:async_hooks";

export interface InteractiveLocale {
	messages?: Readonly<Record<string, string>>;
}

const locale = new AsyncLocalStorage<InteractiveLocale>();

export function withInteractiveLocale<T>(value: InteractiveLocale, run: () => T): T {
	return locale.run(value, run);
}

export function hasWebUi(): boolean {
	return locale.getStore()?.messages !== undefined;
}

/** Translate interface copy before layout, preserving interpolated names, paths and content verbatim. */
export function uiText(source: string | TemplateStringsArray, ...values: unknown[]): string {
	const messages = locale.getStore()?.messages;
	if (typeof source === "string") {
		return messages && Object.hasOwn(messages, source) ? messages[source] : source;
	}
	if (messages) {
		const key = source.reduce((text, part, index) => `${text}{${index - 1}}${part}`);
		if (Object.hasOwn(messages, key)) {
			return messages[key].replace(/\{(\d+)\}/g, (_, index: string) => String(values[Number(index)]));
		}
	}
	return source.reduce((text, part, index) => `${text}${String(values[index - 1])}${part}`);
}
