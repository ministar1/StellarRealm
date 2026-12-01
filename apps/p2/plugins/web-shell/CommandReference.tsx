import {
	bindingLabel,
	CloseIcon,
	Commands,
	closePanel,
	openCommandPage,
	openPanel,
	SlotList,
	useOpenCommandMenu,
	useOwner,
	useRegistry,
	useRoute,
} from "@p2/app/v1/web";
import { type PointerEvent, useCallback, useEffect, useRef } from "react";
import "./command-reference.css";

const PANEL = "command-reference";
// Global command pages: these work without a selected session or a command-menu target.
const COMMON = [
	["sessions.new", "选择工作目录并新建会话"],
	["sessions.switch", "按名称查找并切换会话"],
	["sessions.open-folder", "按工作目录浏览会话"],
	["chat.set-default-model", "设置新会话的默认模型"],
	["settings.open", "查找网页设置"],
] as const;

export function CommandReference() {
	const route = useRoute();
	if (route.layers.length || route.workspace || route.activity || (route.panel && route.panel !== PANEL)) return null;
	return <ReferenceDrawer open={route.panel === PANEL} />;
}

function ReferenceDrawer({ open }: { open: boolean }) {
	const frame = useRef<HTMLDivElement>(null);
	const handle = useRef<HTMLButtonElement>(null);
	const drag = useRef<{ id: number; x: number; y: number; width: number } | null>(null);
	const skipClick = useRef(false);
	const close = useCallback(() => {
		closePanel();
		handle.current?.focus({ preventScroll: true });
	}, []);
	const toggle = () => (open ? close() : openPanel(PANEL));
	useEffect(() => {
		if (!open) return;
		const key = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
			event.preventDefault();
			close();
		};
		window.addEventListener("keydown", key);
		return () => window.removeEventListener("keydown", key);
	}, [open, close]);

	function start(event: PointerEvent<HTMLButtonElement>) {
		if (!event.isPrimary || event.button !== 0 || !frame.current) return;
		skipClick.current = false;
		drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, width: frame.current.offsetWidth };
		event.currentTarget.setPointerCapture(event.pointerId);
		frame.current.dataset.dragging = "";
	}
	function move(event: PointerEvent<HTMLButtonElement>) {
		const from = drag.current;
		if (!from || event.pointerId !== from.id || !frame.current) return;
		const dx = event.clientX - from.x;
		skipClick.current ||= Math.max(Math.abs(dx), Math.abs(event.clientY - from.y)) > 6;
		const offset = Math.max(0, Math.min(from.width, (open ? 0 : from.width) + dx));
		frame.current.style.setProperty("--reference-offset", `${offset}px`);
	}
	function finish(event: PointerEvent<HTMLButtonElement>) {
		const from = drag.current;
		if (!from || event.pointerId !== from.id || !frame.current) return;
		drag.current = null;
		delete frame.current.dataset.dragging;
		frame.current.style.removeProperty("--reference-offset");
		const dx = event.clientX - from.x;
		if (event.type === "pointerup" && (open ? dx : -dx) >= 32) {
			skipClick.current = true;
			toggle();
		}
	}
	return (
		<div className="command-reference" data-open={open} ref={frame}>
			<button
				ref={handle}
				type="button"
				className="command-reference-handle"
				aria-controls="command-reference"
				aria-expanded={open}
				aria-label="常用命令速查表"
				title={open ? "向右拖动或点击收起" : "向左拖动或点击查看常用命令"}
				onPointerDown={start}
				onPointerMove={move}
				onPointerUp={finish}
				onPointerCancel={finish}
				onLostPointerCapture={finish}
				onClick={(event) => {
					if (!skipClick.current || event.detail === 0) toggle();
					skipClick.current = false;
				}}
			>
				命令
			</button>
			<aside id="command-reference" aria-label="常用命令速查表" inert={!open}>
				<header className="side-panel-head sheet-head">
					<h2>常用命令速查表</h2>
					<button type="button" className="icon-button" aria-label="收起速查表" onClick={close}>
						<CloseIcon />
					</button>
				</header>
				<div className="side-panel-body">
					<ReferenceCommands />
					<SlotList prefix="command-reference" />
				</div>
			</aside>
		</div>
	);
}

function ReferenceCommands() {
	const commands = useRegistry(Commands);
	const owner = useOwner();
	const openMenu = useOpenCommandMenu();
	return (
		<>
			<button type="button" className="command-reference-row" onClick={openMenu}>
				<strong>打开命令菜单</strong>
				<kbd>{bindingLabel("p2.commands.open")}</kbd>
			</button>
			<p className="muted small">在菜单中输入名称查找命令。用 ↑ ↓ 选择，Enter 执行，Esc 关闭。</p>
			{COMMON.map(([id, description]) => {
				const command = commands.get(id);
				if (!command || (command.owner && !owner) || command.target || command.action.kind !== "page") return null;
				const { page } = command.action;
				const row = (
					<button
						key={id}
						type="button"
						className="command-reference-row"
						onClick={() => openCommandPage(page, undefined)}
					>
						<strong>{command.title}</strong>
						<span>{description}</span>
					</button>
				);
				return command.Shown ? <command.Shown key={id}>{row}</command.Shown> : row;
			})}
		</>
	);
}
