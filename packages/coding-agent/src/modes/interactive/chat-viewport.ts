import {
	type Component,
	Container,
	HStack,
	ScrollView,
	type ScrollViewScrollbar,
	truncateToWidth,
	VStack,
	visibleWidth,
} from "@earendil-works/pi-tui";
import { theme } from "./theme/theme.ts";

const STATUS_PANEL_WIDTH = 36;
const SIDE_BY_SIDE_MIN_WIDTH = 72;

export interface ChatViewportOptions {
	readonly statusBar: Component;
	readonly document: Component;
	readonly pendingMessages: Component;
	readonly status: Component;
	readonly editor: Component;
	readonly footer: Component;
	readonly showFooter?: () => boolean;
	readonly widgetsAbove?: Component;
	readonly widgetsBelow?: Component;
	readonly scrollbar?: ScrollViewScrollbar;
	readonly scrollbarTrackStyle?: (text: string) => string;
	readonly scrollbarThumbStyle?: (text: string) => string;
}

export interface ChatViewport {
	readonly root: Component;
	readonly transcript: ScrollView;
}

function createStatusPanel(content: Component): VStack {
	const edge = (left: string, right: string): Component => ({
		render(width) {
			const start = truncateToWidth(left, width - 1, "");
			return [theme.fg("border", start + "─".repeat(width - visibleWidth(start) - 1) + right)];
		},
		invalidate() {},
	});
	const rows = new ScrollView(
		{
			render(width) {
				const innerWidth = Math.max(1, width - 4);
				const border = theme.fg("border", "│");
				return content
					.render(innerWidth)
					.map((line) => `${border} ${truncateToWidth(line, innerWidth, "", true)} ${border}`);
			},
			invalidate: () => content.invalidate(),
		},
		{
			overscroll: "contain",
			scrollbar: "auto",
			scrollbarTrackStyle: (text) => theme.fg("scrollbarTrack", text),
			scrollbarThumbStyle: (text) => theme.fg("scrollbarThumb", text),
		},
	);
	return new VStack([
		{ component: edge("╭─ 会话状态 ", "╮"), basis: 1, shrink: 0 },
		{ component: rows },
		{ component: edge("╰", "╯"), basis: 1, shrink: 0 },
	]);
}

/** The transcript scrolls independently of the status panel and input dock. */
export function createChatViewport(options: ChatViewportOptions): ChatViewport {
	const transcript = new ScrollView(options.document, {
		follow: "end",
		primary: true,
		overscroll: "chain",
		scrollbar: options.scrollbar ?? "auto",
		...(options.scrollbarTrackStyle === undefined ? {} : { scrollbarTrackStyle: options.scrollbarTrackStyle }),
		...(options.scrollbarThumbStyle === undefined ? {} : { scrollbarThumbStyle: options.scrollbarThumbStyle }),
	});
	const panel = createStatusPanel(options.statusBar);
	const conversation = new HStack(
		[
			{ component: transcript, basis: 36, grow: 1 },
			{
				component: panel,
				basis: STATUS_PANEL_WIDTH,
				shrink: 2,
				visible: ({ width }) => width >= SIDE_BY_SIDE_MIN_WIDTH,
			},
		],
		{ gap: 1 },
	);
	const compactStatus = new HStack([
		{ component: new Container(), basis: 0, grow: 1 },
		{ component: panel, basis: STATUS_PANEL_WIDTH },
	]);
	const dock = new VStack([
		{ component: options.pendingMessages, shrink: 1, minSize: 0 },
		{ component: options.status, shrink: 1, minSize: 0 },
		...(options.widgetsAbove === undefined ? [] : [{ component: options.widgetsAbove, shrink: 1, minSize: 0 }]),
		{ component: options.editor, shrink: 1, minSize: 3 },
		...(options.widgetsBelow === undefined ? [] : [{ component: options.widgetsBelow, shrink: 1, minSize: 0 }]),
		{ component: options.footer, shrink: 1, minSize: 0, visible: options.showFooter },
	]);
	return {
		transcript,
		root: new VStack([
			{
				component: compactStatus,
				basis: 8,
				minSize: 3,
				visible: ({ width, height }) => width >= 5 && width < SIDE_BY_SIDE_MIN_WIDTH && height >= 8,
			},
			{ component: conversation, basis: 0, grow: 1, minSize: 1 },
			{ component: dock, basis: "auto", grow: 0, shrink: 1, minSize: 1 },
		]),
	};
}
