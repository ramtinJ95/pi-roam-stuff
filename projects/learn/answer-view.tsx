import { plugin, useMe, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { useId, useState } from "react";
import css from "./answer.module.css";
import { DISMISS, formatResponse, HINT, REVEAL } from "./answers.ts";
import type { Step } from "./contract.ts";
import type { Check } from "./lesson.ts";
import { Rich, RichOption } from "./rich.tsx";

const ui = plugin("ramtin.learn");
const choice = ui.pageSlot<number | undefined>("choice", { initial: undefined });
const rating = ui.pageSlot<Step["confidence"]>("rating", { initial: undefined });
const writing = ui.pageSlot<string>("writing", { initial: "" });
type Props = {
	lesson: string;
	pending: Check & { hints?: readonly string[] };
	draft: (text: string) => void;
};

export function AnswerView(props: Props) {
	const { pending: q } = props;
	// A hint moves askedAt forward on the same problem. Keep any work in progress.
	return <AnswerEditor key={q.kind === "problem" ? q.question : q.askedAt} {...props} />;
}

function AnswerEditor({ pending: q, draft, lesson }: Props) {
	const person = useMe();
	const key = `${person?.kind === "person" ? person.person : "loading"}:${lesson}:${q.kind === "problem" ? "problem" : q.askedAt}`;
	const group = useId();
	const [selected, select] = usePageSlot(choice, key);
	const [confidence, rate] = usePageSlot(rating, key);
	const [text, write] = usePageSlot(writing, key);
	const message = formatResponse(q, text, selected, confidence);
	const excess = message.length - 4000;
	const needsConfidence =
		(q.kind === "quiz" || q.kind === "explain" || q.kind === "problem") && (!confidence || confidence === "unknown");
	if (q.awaitingConfidence)
		return (
			<div className={css.row}>
				<strong>Answer saved · How confident are you?</strong>
				{["Low", "Medium", "High"].map((level) => (
					<button type="button" key={level} onClick={() => draft(level)}>
						{level}
					</button>
				))}
				<small>Send just the rating, or a revised answer with confidence.</small>
			</div>
		);
	return (
		<details open className={css.answer}>
			<summary>
				{q.kind === "problem"
					? "Practice problem"
					: q.kind === "predict"
						? "Your prediction"
						: "Check your understanding"}
			</summary>
			<Rich field="Teaching" text={q.teaching} />
			<div className={css.question}>
				<Rich field="Question" text={q.question} />
			</div>
			{q.source && <small>{q.source}</small>}
			{!!q.hints?.length && (
				<details className={css.hints} open>
					<summary>Hints · {q.hints.length}</summary>
					<ol>
						{q.hints.map((hint, i) => (
							<li key={`${i}:${hint}`}>
								<Rich text={hint} />
							</li>
						))}
					</ol>
				</details>
			)}
			{q.options && (
				<fieldset className={css.options} aria-label="Choose one answer">
					{q.options.map((option, i) => (
						<label key={option}>
							<input type="radio" name={group} checked={selected === i + 1} onChange={() => select(i + 1)} />
							<RichOption index={i} text={option} />
						</label>
					))}
				</fieldset>
			)}
			<textarea
				aria-label={q.options ? "Reason" : "Your answer"}
				rows={q.options ? 1 : 2}
				placeholder={
					q.options
						? "Why this choice? (optional)"
						: q.kind === "problem"
							? "Show your attempt or where you got stuck…"
							: "Your answer, in your own words…"
				}
				value={text}
				onChange={(e) => write(e.target.value)}
			/>
			{excess > 0 && <output>Shorten by {excess} characters to draft.</output>}
			<div className={css.row}>
				<fieldset className={css.scale} aria-label="Confidence">
					<span>Confidence</span>
					{(["low", "medium", "high"] as const).map((level) => (
						<button
							key={level}
							type="button"
							aria-pressed={confidence === level}
							onClick={() => rate(confidence === level ? undefined : level)}
						>
							{level[0].toUpperCase() + level.slice(1)}
						</button>
					))}
				</fieldset>
				<button
					type="button"
					className={css.primary}
					disabled={!message || excess > 0 || needsConfidence}
					onClick={() => draft(message)}
				>
					Draft answer
				</button>
			</div>
			<div className={css.row}>
				{q.kind === "problem" && (
					<>
						<button type="button" onClick={() => draft(HINT)}>
							Hint
						</button>
						<button type="button" onClick={() => draft(REVEAL)}>
							End &amp; show solution
						</button>
					</>
				)}
				<small>
					{needsConfidence ? "Choose confidence to draft your answer." : "Review the draft, then press Send."}
				</small>
				<button type="button" className={css.dismiss} onClick={() => draft(DISMISS)}>
					Dismiss
				</button>
			</div>
		</details>
	);
}

// A finite, authored trace, not an executable snippet. Compare at the same
// step across inputs; a shorter path stays at its outcome as others advance.
export function DemoView({ demo }: { demo: NonNullable<Step["demo"]> }) {
	const [active, pick] = useState<number | "all">(0);
	const [index, move] = useState(0);
	const paths = active === "all" ? demo.cases : [demo.cases[active]];
	const length = Math.max(...paths.map(({ steps }) => steps.length));
	function choose(input: typeof active) {
		pick(input);
		move(0);
	}
	return (
		<section className={css.demo} aria-label="Interactive example">
			<b>{demo.title}</b>
			<fieldset className={css.inputs}>
				<legend>Change the input</legend>
				{demo.cases.map(({ label }, i) => (
					<button type="button" key={label} aria-pressed={i === active} onClick={() => choose(i)}>
						{label}
					</button>
				))}
				<button type="button" aria-pressed={active === "all"} onClick={() => choose("all")}>
					Compare all
				</button>
			</fieldset>
			<div aria-live="polite">
				{active === "all" ? (
					<div className={css.compare}>
						{paths.map(({ label, steps }) => {
							const at = Math.min(index, steps.length - 1);
							return (
								<div key={label} className={css.case}>
									<strong>{label}</strong>
									<small>{at === steps.length - 1 ? "Outcome" : `Step ${at + 1}`}</small>
									<Rich text={steps[at]} />
								</div>
							);
						})}
					</div>
				) : (
					<ol className={css.path}>
						{paths[0].steps.slice(0, index + 1).map((text, i) => (
							<li key={`${i}:${text}`} aria-current={i === index ? "step" : undefined}>
								<span aria-hidden="true">{i + 1}</span>
								<Rich text={text} />
							</li>
						))}
					</ol>
				)}
			</div>
			<div className={css.controls}>
				<button type="button" disabled={!index} onClick={() => move(index - 1)}>
					Back a step
				</button>
				<small>
					Step {index + 1} of {length}
				</small>
				<button type="button" onClick={() => move((index + 1) % length)}>
					{index === length - 1 ? "Replay" : "Show next effect"}
				</button>
			</div>
		</section>
	);
}
const evidence = { source: "Source only", test: "Test", observed: "Observed" };

export function TraceView({ trace, expanded }: { expanded?: boolean; trace: NonNullable<Step["trace"]> }) {
	return (
		<details className={css.trace} open={expanded}>
			<summary>
				<b>Code trace</b> <span>{evidence[trace.evidence]}</span> <code>{trace.revision}</code>
				<strong>{trace.scenario}</strong>
			</summary>
			<ol>
				{trace.hops.map((hop, i) => (
					<li key={`${i}:${hop.at}`}>
						<code>{hop.at}</code> {hop.effect}
					</li>
				))}
			</ol>
			<div>
				<b>Observable result</b> · {trace.observable}
			</div>
			<small>Evidence · {trace.verification}</small>
		</details>
	);
}
