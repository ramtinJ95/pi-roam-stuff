import { plugin, useMe, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { useId, useState } from "react";
import css from "./answer.module.css";
import { DISMISS, displayChoices, formatResponse, HINT, MOVE_ON, REVEAL, startsCollapsed, UNSURE } from "./answers.ts";
import type { Step } from "./contract.ts";
import { CONFIDENCE_STOPS, DEFAULT_CONFIDENCE_INDEX } from "./generated/learnharness-questions.ts";
import type { Check } from "./lesson.ts";
import { Rich, RichOption } from "./rich.tsx";

const ui = plugin("ramtin.learn");
const choice = ui.pageSlot<number | undefined>("choice", { initial: undefined });
const rating = ui.pageSlot<Step["confidence"]>("rating", { initial: undefined });
const probability = ui.pageSlot<number>("probability", { initial: DEFAULT_CONFIDENCE_INDEX });
const writing = ui.pageSlot<string>("writing", { initial: "" });
const expansion = ui.pageSlot<boolean | undefined>("answer-expanded", { initial: undefined });
type Props = {
	lesson: string;
	pending: Check & { rung?: number; clarification?: string };
	draft: (text: string) => void;
	reviewing?: boolean;
	waiting?: boolean;
	send?: (text: string) => Promise<void>;
};

export function AnswerView(props: Props) {
	const { pending: q, lesson } = props;
	const person = useMe();
	// Attempts, hints and clarifications can all move askedAt on the same check.
	const key = `${person?.kind === "person" ? person.person : "loading"}:${lesson}:${q.openedAt ?? (q.kind === "problem" ? "problem" : q.askedAt)}`;
	const group = useId();
	const [selected, select] = usePageSlot(choice, key);
	const [confidence, rate] = usePageSlot(rating, `${key}:${q.attempts?.length ?? 0}`);
	const [text, write] = usePageSlot(writing, key);
	const [expanded, expand] = usePageSlot(expansion, q.awaitingConfidence ? `${key}:rating` : key);
	const [stop, setStop] = usePageSlot(probability, key);
	const pct = CONFIDENCE_STOPS[stop];
	const message = formatResponse(q, text, selected, q.options ? pct : confidence);
	const excess = message.length - 4000;
	const needsConfidence =
		!q.options &&
		(q.kind === "quiz" || q.kind === "explain" || q.kind === "problem") &&
		(!confidence || confidence === "unknown");
	return (
		<section className={css.answer} key={key}>
			<Rich field="Teaching" text={q.teaching} />
			<details open={expanded ?? !startsCollapsed(q)} onToggle={(e) => expand(e.currentTarget.open)}>
				<summary>
					{q.kind === "problem"
						? "Practice problem"
						: q.kind === "predict"
							? "Your prediction"
							: "Check your understanding"}
				</summary>
				<div className={css.question}>
					<Rich field="Question" text={q.question} />
				</div>
				{q.source && <small>{q.source}</small>}
				<Assistance pending={q} />
				{!q.awaitingConfidence && (
					<>
						{q.options && (
							<fieldset className={css.options} aria-label="Choose one answer">
								{displayChoices(q, lesson).map(({ text, selected: original }, i) => (
									<label key={text}>
										<input
											type="radio"
											name={group}
											checked={selected === original}
											onChange={() => select(original)}
										/>
										<RichOption index={i} text={text} />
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
						{excess > 0 && <output>Shorten by {excess} characters.</output>}
						{q.options ? (
							<label className={css.scale}>
								<span>Confidence · {pct}%</span>
								<input
									aria-label="Confidence probability"
									type="range"
									min={0}
									max={CONFIDENCE_STOPS.length - 1}
									step={1}
									value={stop}
									aria-valuetext={`${pct}%`}
									onChange={(e) => setStop(Number(e.currentTarget.value))}
								/>
							</label>
						) : (
							<fieldset className={css.scale} aria-label="Confidence">
								<span>Confidence{needsConfidence ? " (required)" : ""}</span>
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
						)}
					</>
				)}
				<Submission
					key={`${q.askedAt}:${!!props.reviewing}`}
					thinking={text.trim()}
					{...props}
					message={excess > 0 || needsConfidence ? "" : message}
				/>
			</details>
		</section>
	);
}

function Assistance({ pending: q }: Pick<Props, "pending">) {
	const latest = q.attempts?.at(-1);
	return (
		<>
			{q.clarification && <Rich field="Clarification" text={q.clarification} />}
			{!!q.attempts?.length && (
				<details className={css.hints}>
					<summary>Attempts · {q.attempts.length}</summary>
					<ol>
						{q.attempts.map(({ answer, confidence, feedback }, i, attempts) => (
							<li key={`${i}:${answer}`}>
								<Rich text={answer} />
								{confidence && confidence !== "unknown" && <small>Confidence: {confidence}</small>}
								{i < attempts.length - 1 && <Rich text={feedback} />}
							</li>
						))}
					</ol>
				</details>
			)}
			{latest && !q.hints?.includes(latest.feedback) && <Rich text={latest.feedback} />}
			{!!q.hints?.length && (
				<details className={css.hints} open>
					<summary>
						Hints · {q.hints.length}
						{q.rung !== undefined && ` · R${q.rung} of 5`}
					</summary>
					<ol>
						{q.hints.map((hint, i) => (
							<li key={`${i}:${hint}`}>
								<Rich text={hint} />
							</li>
						))}
					</ol>
				</details>
			)}
		</>
	);
}

// The direct path submits just the visible answer. Commands always get a review;
// replacing any open review (including a manually edited one) requires consent.
function Submission({
	pending: q,
	draft,
	reviewing,
	waiting,
	send,
	message,
	thinking,
}: Props & { message: string; thinking: string }) {
	const [replacement, replace] = useState<string>();
	const [status, setStatus] = useState<"sending" | "sent" | "failed">();
	const busy = waiting || status === "sending";
	function review(text: string) {
		if (reviewing) replace(text);
		else draft(text);
	}
	async function submit() {
		if (!send || !message || busy || reviewing || status === "sent") return;
		setStatus("sending");
		try {
			await send(message);
			setStatus("sent");
		} catch {
			setStatus("failed");
		}
	}
	if (replacement)
		return (
			<div className={css.replace}>
				<strong>Replace your open Learn draft with this message?</strong>
				<div>{replacement}</div>
				<div className={css.row}>
					<button type="button" onClick={() => replace(undefined)}>
						Keep draft
					</button>
					<button
						type="button"
						disabled={busy}
						onClick={() => {
							draft(replacement);
							replace(undefined);
						}}
					>
						Replace draft
					</button>
				</div>
			</div>
		);
	if (q.awaitingConfidence)
		return (
			<div className={css.row}>
				<strong>Answer saved · How confident are you?</strong>
				{["Low", "Medium", "High"].map((level) => (
					<button type="button" key={level} disabled={busy} onClick={() => review(level)}>
						{level}
					</button>
				))}
				<small>Send just the rating, or a revised answer with confidence.</small>
			</div>
		);
	return (
		<>
			<div className={css.row}>
				<button type="button" disabled={busy} onClick={() => review(UNSURE)}>
					I don't know
				</button>
				<button
					type="button"
					className={send && !reviewing ? undefined : css.primary}
					disabled={!message || busy}
					onClick={() => review(message)}
				>
					Draft answer
				</button>
				{send && !reviewing && (
					<button
						type="button"
						className={css.primary}
						disabled={!message || busy || status === "sent"}
						onClick={submit}
					>
						{status === "sending" ? "Sending…" : status === "sent" ? "Sent" : "Send answer"}
					</button>
				)}
			</div>
			{status === "failed" && (
				<small role="alert">Couldn’t confirm delivery. Check the conversation before retrying.</small>
			)}
			<div className={css.row}>
				{q.kind === "problem" && (
					<>
						<button
							type="button"
							disabled={busy || q.rung === 5}
							onClick={() => review(thinking ? `${HINT}\nMy thinking: ${thinking}` : HINT)}
						>
							Hint
						</button>
						<button
							type="button"
							disabled={busy}
							title="Leave this problem without seeing the solution"
							onClick={() => review(MOVE_ON)}
						>
							Move on
						</button>
						<button type="button" disabled={busy} onClick={() => review(REVEAL)}>
							End &amp; show solution
						</button>
					</>
				)}
				{!send && !reviewing && <small>Review the draft, then press Send.</small>}
				<button type="button" disabled={busy} className={css.dismiss} onClick={() => review(DISMISS)}>
					Dismiss
				</button>
			</div>
		</>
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
