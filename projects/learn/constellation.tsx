import { useEffect, useMemo, useRef, useState } from "react";
import css from "./constellation.module.css";
import type { Graph } from "./graph.ts";

type Node = Graph["nodes"][number];
type Chain = Graph["chains"][number];
type Point = { x: number; y: number };
type Props = { graph: Graph; selected?: string; onSelect: (id: string) => void };

const pageSize = 4;
const width = 168;
const height = 72;
const stride = 280;
const row = 92;

// Keep each argument intact. A shared premise gets one slot per column, even
// if several branches use it. Independent arguments never share a junction.
function layout(id: string, chains: Chain[]) {
	const incoming = chains.filter((c) => c.conclusion === id);
	const outgoing = chains.filter((c) => c.conclusion !== id);
	const cards: (Point & { id: string })[] = [];
	const joints: Point[] = [];
	const lines: string[] = [];
	const arrows: string[] = [];
	function bank(ids: string[], x: number) {
		const unique = [...new Set(ids)];
		const slots = new Map<string, Point>();
		unique.forEach((key, i) => {
			const point = { id: key, x, y: (i - (unique.length - 1) / 2) * row };
			cards.push(point);
			slots.set(key, point);
		});
		return slots;
	}
	const left = bank(
		incoming.flatMap((c) => c.premises),
		-stride,
	);
	const middle = bank([id, ...outgoing.flatMap((c) => c.premises)], 0);
	const right = bank(
		outgoing.map((c) => c.conclusion),
		stride,
	);
	function link(a: Point, b: Point, arrow: boolean) {
		const mid = (a.x + b.x) / 2;
		lines.push(`M${a.x} ${a.y} C${mid} ${a.y} ${mid} ${b.y} ${b.x} ${b.y}`);
		if (arrow) arrows.push(`M${b.x} ${b.y} l-8 -4 v8 Z`);
	}
	function connect(group: Chain[], inputs: Map<string, Point>, outputs: Map<string, Point>) {
		group.forEach((chain, i) => {
			const target = outputs.get(chain.conclusion)!;
			const end = { x: target.x - width / 2 - 2, y: target.y };
			const joint = { x: target.x - stride / 2, y: (i - (group.length - 1) / 2) * row };
			const jointInference = chain.premises.length > 1;
			if (jointInference) {
				joints.push(joint);
				link({ x: joint.x + 14, y: joint.y }, end, true);
			} else {
				// Route single-premise arrows in their own lane, clear of nearby joins.
				link(joint, end, true);
			}
			for (const premise of chain.premises) {
				const p = inputs.get(premise)!;
				link({ x: p.x + width / 2, y: p.y }, jointInference ? { x: joint.x - 14, y: joint.y } : joint, false);
			}
		});
	}
	connect(incoming, left, middle);
	connect(outgoing, middle, right);
	const extent = Math.max(1, left.size, middle.size, right.size, incoming.length, outgoing.length);
	const min = left.size ? -stride : 0,
		max = right.size ? stride : 0;
	return {
		cards,
		joints,
		lines: lines.join(" "),
		arrows: arrows.join(" "),
		center: (min + max) / 2,
		width: max - min + width + 32,
		height: extent * row + 12,
	};
}

const home = { x: 0, y: 0, zoom: 1 };

function Diagram({
	id,
	nodes,
	chains,
	onSelect,
}: {
	id: string;
	nodes: Map<string, Node>;
	chains: Chain[];
	onSelect: Props["onSelect"];
}) {
	const scene = useMemo(() => layout(id, chains), [id, chains]);
	const svg = useRef<SVGSVGElement>(null);
	const drag = useRef<{ pointer: number; start: Point; origin: Point; moved: boolean } | null>(null);
	const [view, setView] = useState(home);
	const [size, setSize] = useState({ width: 640, height: 300 });
	useEffect(() => {
		const el = svg.current;
		if (!el) return;
		const observer = new ResizeObserver(([entry]) => {
			const { width, height } = entry.contentRect;
			if (width && height) setSize({ width, height });
		});
		observer.observe(el);
		return () => observer.disconnect();
	}, []);
	const fit = Math.min(size.width / scene.width, size.height / scene.height, 1.2);
	const scale = fit * view.zoom;
	function zoom(factor: number) {
		setView((v) => {
			const next = Math.max(0.7, Math.min(2.5 / fit, v.zoom * factor));
			return { x: (v.x * next) / v.zoom, y: (v.y * next) / v.zoom, zoom: next };
		});
	}
	return (
		<div className={css.stage}>
			<svg
				ref={svg}
				className={css.canvas}
				onPointerDown={(e) => {
					if (e.button !== 0 || !e.isPrimary) return;
					drag.current = {
						pointer: e.pointerId,
						start: { x: e.clientX, y: e.clientY },
						origin: view,
						moved: false,
					};
				}}
				onPointerMove={(e) => {
					const d = drag.current;
					if (!d || e.pointerId !== d.pointer || !e.buttons) return;
					const x = e.clientX - d.start.x,
						y = e.clientY - d.start.y;
					if (!d.moved && Math.hypot(x, y) < 5) return;
					d.moved = true;
					e.currentTarget.setPointerCapture(e.pointerId);
					setView((v) => ({ ...v, x: d.origin.x + x, y: d.origin.y + y }));
				}}
				onPointerUp={() => {
					drag.current = null;
				}}
				onPointerCancel={() => {
					drag.current = null;
				}}
			>
				<title>Reasoning connections, from left to right</title>
				<g
					transform={`translate(${size.width / 2 + view.x} ${size.height / 2 + view.y}) scale(${scale}) translate(${-scene.center} 0)`}
				>
					<path className={css.lines} d={scene.lines} />
					<path className={css.arrows} d={scene.arrows} />
					{scene.joints.map((j) => (
						<g key={`${j.x}:${j.y}`} transform={`translate(${j.x} ${j.y})`} className={css.joint}>
							<title>All premises together imply the conclusion</title>
							<path d="M0 -15 L15 0 0 15 -15 0Z" />
							<text textAnchor="middle" y="4">
								&amp;
							</text>
						</g>
					))}
					{scene.cards.map((card) => {
						const node = nodes.get(card.id)!;
						return (
							<foreignObject
								key={`${card.id}:${card.x}`}
								x={card.x - width / 2}
								y={card.y - height / 2}
								width={width}
								height={height}
							>
								<button
									className={css.card}
									type="button"
									aria-pressed={card.id === id}
									title={node.statement}
									onClick={() => onSelect(card.id)}
								>
									<span>{node.statement}</span>
								</button>
							</foreignObject>
						);
					})}
				</g>
			</svg>
			<div className={css.tools}>
				<span>Drag to pan</span>
				<button type="button" aria-label="Zoom out" onClick={() => zoom(1 / 1.35)}>
					−
				</button>
				<button type="button" aria-label="Fit connections" onClick={() => setView(home)}>
					Fit
				</button>
				<button type="button" aria-label="Zoom in" onClick={() => zoom(1.35)}>
					+
				</button>
			</div>
		</div>
	);
}

function Neighbors({ focus, graph, onSelect }: { focus: Node; graph: Graph; onSelect: Props["onSelect"] }) {
	const [query, search] = useState("");
	const [page, turn] = useState(0);
	const nodes = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph.nodes]);
	const related = useMemo(
		() => graph.chains.filter((c) => c.conclusion === focus.id || c.premises.includes(focus.id)),
		[graph.chains, focus.id],
	);
	const needle = query.trim().toLowerCase();
	const filtered = useMemo(() => {
		if (!needle) return related;
		const hits = new Map<string, boolean>([[focus.id, false]]);
		function matches(id: string) {
			if (!hits.has(id)) {
				const n = nodes.get(id)!;
				hits.set(
					id,
					[n.statement, id, ...n.aliases].some((s) => s.toLowerCase().includes(needle)),
				);
			}
			return hits.get(id);
		}
		return related.filter((c) => matches(c.conclusion) || c.premises.some(matches));
	}, [nodes, focus.id, needle, related]);
	const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
	const current = Math.min(page, pages - 1);
	const visible = filtered.slice(current * pageSize, (current + 1) * pageSize);
	return (
		<section className={css.map} aria-label="Reasoning neighborhood">
			{related.length > 0 && (
				<div className={css.toolbar}>
					<input
						type="search"
						aria-label="Search neighbors"
						placeholder="Search neighbors…"
						value={query}
						onChange={(e) => {
							search(e.target.value);
							turn(0);
						}}
					/>
					{pages > 1 && (
						<div className={css.pages}>
							<button
								type="button"
								disabled={!current}
								aria-label="Previous arguments"
								onClick={() => turn(current - 1)}
							>
								‹
							</button>
							<span>
								{current + 1} / {pages}
							</span>
							<button
								type="button"
								disabled={current === pages - 1}
								aria-label="Next arguments"
								onClick={() => turn(current + 1)}
							>
								›
							</button>
						</div>
					)}
				</div>
			)}
			{visible.length > 0 ? (
				<>
					<Diagram key={`${current}:${needle}`} id={focus.id} nodes={nodes} chains={visible} onSelect={onSelect} />
					<div className={css.legend}>
						<span>→ Implies</span>
						<span>
							<b>&amp;</b> Joint premises
						</span>
						<span>
							{filtered.length} {filtered.length === 1 ? "argument" : "arguments"}
						</span>
					</div>
				</>
			) : (
				<div className={css.message}>
					{related.length
						? "No neighboring propositions match."
						: "This proposition has no recorded connections yet."}
				</div>
			)}
		</section>
	);
}

export function Constellation({ graph, selected, onSelect }: Props) {
	const focus = graph.nodes.find((n) => n.id === selected) ?? graph.nodes[0];
	return focus ? <Neighbors key={focus.id} focus={focus} graph={graph} onSelect={onSelect} /> : null;
}
