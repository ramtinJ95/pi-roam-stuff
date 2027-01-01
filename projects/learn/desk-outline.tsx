import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { type EntryRecord, plugin, useAction, useHeld, useMe, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { type RefObject, useEffect, useMemo, useState } from "react";
import { filterLines, type Line, lessonLines, messageLines } from "./desk.ts";
import type { LessonState } from "./lesson.ts";
import css from "./studio.module.css";

const ui = plugin("ramtin.learn");
const filterSlot = ui.pageSlot<string>("outline-type", { initial: "All" });
const querySlot = ui.pageSlot<string>("outline-query", { initial: "" });
type Window = { entries: EntryRecord[]; before?: EntryRecord["id"] };
type Props = { session: SessionId; conversation: ConversationKey; s: LessonState; jump: (line: Line) => void };

export function Outline({ session, conversation, s, jump }: Props) {
	const feed = useHeld(AgentConversation, { session, conversation }, ["view"] as const);
	const held = feed.kind === "ready" ? feed.held : undefined;
	const reader = held?.can.read;
	const view = held?.data.view as Window | null | undefined;
	const { run, pending, error } = useAction(held);
	const [older, save] = useState<{ lines: Line[]; before?: EntryRecord["id"]; through: number }>();
	const before = older ? older.before : view?.before;
	async function earlier() {
		if (!reader || !before) return;
		const response = await run((ctx) => reader.entries({ order: "descending", limit: 100, maxEntry: before }, ctx));
		if (response.kind !== "done") return;
		// AgentConversation always returns oldest first; maxEntry is inclusive.
		const { items, more } = response.value;
		const page = items as EntryRecord[];
		save({
			// Include the live window in the checkpoint; Durable advances and trims
			// it as messages arrive. Never omit or index a loaded row twice.
			lines: [...page.flatMap(messageLines), ...(older?.lines ?? []), ...tail],
			through: view?.entries.at(-1)?.id ?? older?.through ?? 0,
			before: more && page[0]?.id > 1 ? ((page[0].id - 1) as EntryRecord["id"]) : undefined,
		});
	}
	const me = useMe();
	const key = `${session}/${conversation}`;
	const [kind, pick] = usePageSlot(filterSlot, key);
	const [query, search] = usePageSlot(querySlot, key);
	const tail = useMemo(
		() => view?.entries.filter((e) => e.id > (older?.through ?? 0)).flatMap(messageLines) ?? [],
		[view?.entries, older?.through],
	);
	const lines = useMemo(() => [...lessonLines(s), ...(older?.lines ?? []), ...tail], [s, older, tail]);
	const rows = filterLines(lines, kind, query, me?.kind === "person" ? me.person : undefined);
	return (
		<section className={css.outline} aria-label="Session outline">
			<div className={css.choices}>
				<select aria-label="Outline type" value={kind} onChange={(e) => pick(e.target.value)}>
					<option>All</option>
					<option value="Mine">My answers</option>
					{["Heading", "Message", "Question", "Demo"].map((k) => (
						<option key={k} value={k}>
							{k}s
						</option>
					))}
				</select>
				<input
					type="search"
					aria-label="Filter outline"
					placeholder="Find in lesson…"
					value={query}
					onChange={(e) => search(e.target.value)}
				/>
				<output>{rows.length} found</output>
			</div>
			<div className={css.results}>
				{before && (
					<button type="button" disabled={pending || !reader} onClick={earlier}>
						{pending ? "Loading…" : "Load earlier messages"}
					</button>
				)}
				{error && <small role="alert">{error}</small>}
				{feed.kind === "failed" && <small role="alert">{feed.error}</small>}
				{rows.map((line) => {
					const match = line.label.toLowerCase().indexOf(query.trim().toLowerCase());
					const start = Math.max(0, match - 30);
					return (
						<button
							key={`${line.at}:${line.inCheck}:${line.kind}:${line.heading ?? ""}`}
							type="button"
							onClick={() => jump(line)}
						>
							<small>
								#{line.at}
								{line.heading !== undefined ? `.${line.heading + 1}` : ""} ·{" "}
								{line.inCheck ? "Lesson heading" : (line.author ?? line.kind)}
							</small>
							{start > 0 ? "…" : ""}
							{line.label.slice(start, start + 140)}
							{line.label.length > start + 140 ? "…" : ""}
						</button>
					);
				})}
			</div>
		</section>
	);
}

// Transcript.revealEntry loads the actual committed message even outside
// the current window. After placement, refine that jump to the requested
// heading (including another occurrence of the same words in that row).
export function useJump(root: RefObject<HTMLDivElement | null>, target?: Line) {
	const [missing, miss] = useState<Line>();
	useEffect(() => {
		const desk = root.current;
		if (!target || !desk) return;
		const { at, heading, kind, inCheck } = target;
		let frame = 0;
		const place = () => {
			const row = desk.querySelector<HTMLElement>(
				kind === "Demo"
					? "[data-desk-example]"
					: kind === "Question" || inCheck
						? "[data-desk-question]"
						: `[data-learning-thread=tutor] [data-scroll-anchor="entry:${at}"]`,
			);
			if (!row) return;
			const node = heading === undefined ? row : row.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6")[heading];
			if (!node) return;
			observer.disconnect();
			// The native list steers a newly revealed row for several frames.
			// Wait for it to settle before centering a heading within that row.
			let lastTop = Number.NaN;
			let stable = 0;
			let remaining = 60;
			const refine = () => {
				if (!node.isConnected) return;
				if (heading !== undefined && !inCheck && remaining-- > 0) {
					const top = row.getBoundingClientRect().top;
					stable = Math.abs(lastTop - top) < 1 ? stable + 1 : 0;
					lastTop = top;
					if (stable < 4) {
						frame = requestAnimationFrame(refine);
						return;
					}
				}
				clearTimeout(timeout);
				if (!node.hasAttribute("tabindex")) node.tabIndex = -1;
				node.focus({ preventScroll: true });
				node.scrollIntoView({ block: heading === undefined ? "start" : "center", inline: "nearest" });
				node.animate([{ backgroundColor: "rgba(35,170,140,.28)" }, { backgroundColor: "transparent" }], {
					duration: 1600,
				});
			};
			frame = requestAnimationFrame(refine);
		};
		const observer = new MutationObserver(place);
		observer.observe(desk, { childList: true, subtree: true });
		place();
		const timeout = setTimeout(() => {
			observer.disconnect();
			miss(target);
		}, 8000);
		return () => {
			observer.disconnect();
			cancelAnimationFrame(frame);
			clearTimeout(timeout);
		};
	}, [root, target]);
	return missing === target ? missing : undefined;
}
