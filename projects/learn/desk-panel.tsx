import { bool, int, obj } from "@earendil-works/pi-roam/v1";
import { plugin, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { type Citation, fit, type Geometry } from "./desk.ts";
import css from "./studio.module.css";

const ui = plugin("ramtin.learn");
export const floatingMode = ui.pageSlot("floating-mode", { initial: false, stored: { version: 1, schema: bool() } });
const boxSlot = ui.pageSlot<Geometry>("floating-box", {
	initial: { top: 16, left: 24, width: 450, height: 630 },
	stored: { version: 1, schema: obj({ left: int(), top: int(), width: int(), height: int() }) },
});

export function useSelection(root: RefObject<HTMLDivElement | null>) {
	const [selection, select] = useState<Citation>();
	useEffect(() => {
		function read() {
			const sel = window.getSelection();
			if (!sel || !sel.rangeCount || sel.isCollapsed) return select(undefined);
			const range = sel.getRangeAt(0);
			const start = range.startContainer;
			const anchor = (start instanceof Element ? start : start.parentElement)?.closest<HTMLElement>(
				"[data-learn-entry], [data-scroll-anchor^='entry:']",
			);
			if (!anchor || !root.current?.contains(anchor) || !anchor.contains(range.endContainer))
				return select(undefined);
			const source = anchor.dataset.learnEntry
				? "Lesson"
				: anchor.closest("[data-learning-thread=aside]")
					? "Discussion"
					: "Message";
			const at = Number(anchor.dataset.learnEntry ?? anchor.dataset.scrollAnchor?.slice(6));
			if (!Number.isSafeInteger(at) || at < 1) return select(undefined);
			const before = range.cloneRange();
			const rich = (start instanceof Element ? start : start.parentElement)?.closest<HTMLElement>(
				"[data-learn-rich]",
			);
			const field = rich?.contains(range.endContainer) ? rich.dataset.learnRich : undefined;
			before.selectNodeContents(field && rich ? rich : anchor);
			before.setEnd(start, range.startOffset);
			const quote = sel.toString();
			select(
				quote.trim()
					? { at, quote, source, field, offset: field ? before.toString().length : undefined }
					: undefined,
			);
		}
		document.addEventListener("selectionchange", read);
		return () => document.removeEventListener("selectionchange", read);
	}, [root]);
	return selection;
}

type PanelProps = {
	lesson: string;
	floating: boolean;
	toggle: () => void;
	close: () => void;
	children: ReactNode;
};

export function SidePanel({ lesson, floating, toggle, close, children }: PanelProps) {
	const [saved, save] = usePageSlot(boxSlot, lesson);
	const [bounds, setBounds] = useState({ width: window.innerWidth, height: window.innerHeight });
	const panel = useRef<HTMLElement>(null);
	useEffect(() => {
		const desk = panel.current?.parentElement;
		if (!desk) return;
		const observer = new ResizeObserver(() => setBounds({ width: desk.clientWidth, height: desk.clientHeight }));
		observer.observe(desk);
		return () => observer.disconnect();
	}, []);
	const [moving, move] = useState<Geometry>();
	const box = fit(moving ?? saved, bounds);
	return (
		<aside
			ref={panel}
			data-learning-thread="aside"
			className={floating ? css.floating : css.chat}
			style={floating ? box : undefined}
			aria-label="Step discussion"
		>
			<div className={css.tabs}>
				{floating && (
					<Handle
						box={box}
						adjust={(b) => move(fit(b, bounds))}
						commit={(b) => {
							save(fit(b, bounds));
							move(undefined);
						}}
					/>
				)}
				<button type="button" onClick={toggle}>
					{floating ? "Dock" : "Float"}
				</button>
				<button type="button" onClick={close}>
					Return to lesson
				</button>
			</div>
			{children}
			{floating && (
				<Handle
					size
					box={box}
					adjust={(b) => move(fit(b, bounds))}
					commit={(b) => {
						save(fit(b, bounds));
						move(undefined);
					}}
				/>
			)}
		</aside>
	);
}

function Handle({
	size,
	box,
	adjust,
	commit,
}: {
	size?: boolean;
	box: Geometry;
	adjust: (box: Geometry) => void;
	commit: (box: Geometry) => void;
}) {
	const drag = useRef<{ x: number; y: number; box: Geometry } | null>(null);
	function delta(b: Geometry, x: number, y: number) {
		return size ? { ...b, width: b.width + x, height: b.height + y } : { ...b, left: b.left + x, top: b.top + y };
	}
	const label = size ? "Resize side chat" : "Move side chat";
	return (
		<button
			type="button"
			aria-label={label}
			title={`${label} · drag or use arrow keys`}
			className={size ? css.resize : css.move}
			onPointerDown={(e) => {
				if (!e.isPrimary || e.button !== 0) return;
				drag.current = { x: e.clientX, y: e.clientY, box };
				e.currentTarget.setPointerCapture(e.pointerId);
			}}
			onPointerMove={(e) => {
				const d = drag.current;
				if (d && e.currentTarget.hasPointerCapture(e.pointerId))
					adjust(delta(d.box, e.clientX - d.x, e.clientY - d.y));
			}}
			onLostPointerCapture={() => {
				if (drag.current) commit(box);
				drag.current = null;
			}}
			onKeyDown={(e) => {
				const arrow = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].indexOf(e.key);
				if (arrow === -1) return;
				e.preventDefault();
				commit(delta(box, [-16, 16, 0, 0][arrow], [0, 0, -16, 16][arrow]));
			}}
		>
			{size ? "◢" : "⠿ Move"}
		</button>
	);
}
