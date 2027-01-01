import { useEffect, useState } from "react";
import css from "./learn.module.css";
import { type Memory, type Review, repair, review, reviewPrompt } from "./memory.ts";

function note(r: Review) {
	if (r.outcome === "movedOn") return "Moved on without a solution";
	if (r.outcome === "dismissed") return "Skipped after an attempt";
	if (r.outcome === "miss" && r.confidence === "high") return "Confident miss";
	if (r.outcome === "revealed") return "Solution shown";
	if (r.weak && r.outcome === "sound") return "Check again without help";
	if (r.outcome === "miss") return "Miss";
	if (r.outcome === "partial") return "Partial answer";
	if (r.outcome === "unsure") return "Unsure";
	return "Sound answer";
}

function diagnostics(r: Review) {
	const breakdown = Object.entries(r.mistakeCounts ?? {})
		.filter(([, count]) => count)
		.map(([type, count]) => `${type} × ${count}`)
		.join(" · ");
	return (
		<>
			{r.needsRetest && (
				<div>
					<strong>Independent retest</strong> · {r.mode} · new example
					{r.surface && ` (not “${r.surface}”)`}
				</div>
			)}
			{r.mistake && r.weak && <div>Try next: {repair[r.mistake]}</div>}
			{breakdown && (
				<div>
					<small>Past mistakes: {breakdown}</small>
				</div>
			)}
		</>
	);
}

function total(n: number, unit: string) {
	return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

const page = 5;
export function MemoryView({ memory, draft }: { memory: Memory; draft: (text: string) => void }) {
	const [count, setCount] = useState(page);
	const [now, setNow] = useState(Date.now);
	const rows = review(memory, now);
	const due = rows.filter((r) => r.due).length;
	const next = rows[due]?.dueAt;
	useEffect(() => {
		if (next === undefined) return;
		// Long intervals exceed the browser's timeout range. Wake at least daily.
		const wake = Math.min(now + 86400000, next);
		const timer = setTimeout(() => setNow(Date.now()), Math.max(1, wake - Date.now()));
		return () => clearTimeout(timer);
	}, [next, now]);
	return (
		<details
			onToggle={(e) => {
				if (e.currentTarget.open) setNow(Date.now());
				else setCount(page);
			}}
		>
			<summary>
				Project review · {due} due · {rows.filter((r) => r.needsRetest).length} to retest
			</summary>
			{rows.length ? (
				<>
					<small>Recent checks, not a mastery score. Review each practice request before sending.</small>
					{rows.slice(0, count).map((r) => (
						<div className={css.question} key={r.topic}>
							<strong>{r.topic}</strong> ·{" "}
							{r.due
								? "Due now"
								: new Date(r.dueAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
							<div>
								{note(r)}
								{r.confidence !== "unknown" &&
									` · ${r.probability !== undefined ? `${r.probability}%` : r.confidence} confidence`}
								{r.rung !== undefined && ` · hint R${r.rung}`}
							</div>
							{diagnostics(r)}
							<small>
								{total(r.attempts, "check")} · {total(r.mistakes, "mistake")} · {total(r.hints, "hint")}
								{r.revision && ` · last trace: ${r.revision}`}
							</small>
							<div className={css.line}>
								<button
									type="button"
									aria-label={`Draft review: ${r.topic}`}
									onClick={() => draft(reviewPrompt(r))}
								>
									Draft review
								</button>
							</div>
						</div>
					))}
					{rows.length > count && (
						<button type="button" onClick={() => setCount(count + page)}>
							Show more topics
						</button>
					)}
				</>
			) : (
				<small>
					Answer a check with a topic to start a review schedule. Skipping without an attempt doesn’t count.
				</small>
			)}
		</details>
	);
}
