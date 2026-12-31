import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ErrorLine, ExpandMoreIcon, plugin, TerminalIcon, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { composerPart, type ComposerButtonProps, entryRenderer, SessionParts, sidePart, type SidePartProps, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useRef, useState } from "react";
import { type Delegate, fields, Fleet, isLive, launchers, Notice, rexLink, soleWorker, type Task } from "./contract.ts";
import { fleet } from "./plugin.ts";
import { rexIcon } from "./rex-icon.ts";
import styles from "./fleet.module.css";

const pane = plugin("rex-workers").sidePart<undefined>("pane");
const messages = fleet.messages({ en: { title: "Rex Workers" } });

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	composerPart(self, { slot: "controls", part: fleet.id("rex"), component: RexShortcut });
	self.contribute(SessionParts, [sidePart({
		token: pane, title: messages.message("title"), icon: TerminalIcon,
		component: props => <Panel key={props.session + ":" + props.conversation} {...props} />,
	})]);
	// History is a snapshot, never an active reply box for an obsolete question.
	entryRenderer(self, Notice, ({ entry }) => <Card task={entry.data} historical />);
});

// A local desktop click uses Launch Services. A remote browser must hand
// the same URL to its own device, never pull focus on the owner's Mac.
function localMac() {
	return navigator.platform.startsWith("Mac") && navigator.maxTouchPoints < 2 &&
		["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
}

function RexShortcut({ where }: ComposerButtonProps) {
	const side = useSessionSide();
	const hold = useHeld(Fleet, where.session ? { session: where.session } : undefined, read);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	const live = held?.data.live;
	const task = live?.connected ? soleWorker(live.tasks) : undefined;
	if (!where.session || (!side && !task) || !live?.tasks.some(t =>
		t.terminalOpen || ["starting", "working", "blocked", "disconnected"].includes(t.state))) return null;
	const icon = rexIcon ? <img alt="" src={rexIcon} width={26} height={26} draggable={false} /> : "Rex";
	const label = task ? "Open " + task.name + " in Rex" : "Rex Workers";
	return (
		<span className={styles.rex}>
			{task && !localMac() ? <a href={rexLink(task)} aria-label={label} title={label}>{icon}</a> :
				<button type="button" aria-label={label} title={label} disabled={action.pending}
					onClick={() => {
						if (task && held) void action.run(ctx => held.plain.show({ taskId: task.id }, ctx));
						else side?.open(pane);
					}}>{icon}</button>}
			{side && <button type="button" aria-label="Show Rex workers" title="Show Rex workers"
				onClick={() => side.open(pane)}><ExpandMoreIcon /></button>}
			<ErrorLine text={action.error} />
		</span>
	);
}

const read = ["live"] as const;
type Choice = Pick<Delegate, "machine" | "profile"> & { workspace: string };
const fieldKeys = Object.keys(fields) as (keyof typeof fields)[];
function Panel({ session, conversation }: SidePartProps<undefined>) {
	const hold = useHeld(Fleet, { session }, read);
	const action = useAction(hold.kind === "ready" ? hold.held : undefined);
	const [choices, setChoices] = useState<Choice[]>();
	const [index, setIndex] = useState(-1);
	const retry = useRef<{ key: string; requestId: string } | undefined>(undefined);
	if (hold.kind === "loading") return <p>Opening Rex Workers…</p>;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind === "unavailable") return <p>{hold.why ?? "Only available in a single-owner session."}</p>;
	const { plain, data: { live } } = hold.held;
	const disabled = action.pending || !live.connected;
	const selected = choices?.[index];
	const paid = selected && isLive(selected.profile);
	return (
		<div className={styles.panel}>
			{!choices ? <button className={styles.launch} type="button" disabled={disabled} onClick={async () => {
				const result = await action.run(ctx => plain.discover({ conversation }, ctx));
				if (result.kind !== "done") return;
				setIndex(-1);
				setChoices(result.value.targets.flatMap(t => t.profiles.map(profile => ({
					machine: t.machine, workspace: t.workspace, profile: profile as Delegate["profile"],
				}))));
			}}>New external assignment</button> : <form className={styles.card} onSubmit={async event => {
				event.preventDefault();
				const data = new FormData(event.currentTarget);
				if (disabled || !selected || (paid && !data.has("confirmed"))) return;
				const brief = paid ? Object.fromEntries(fieldKeys.map(k => [k, String(data.get(k) ?? "").trim()])) as Pick<Delegate, keyof typeof fields> : {
					goal: "Inspect this lab checkout.", constraints: "Private copy only", context: "Workshop",
					artifacts: "inspection.json", acceptance: "Named inventory", verification: "List entries",
				};
				const key = JSON.stringify([selected, brief]);
				if (retry.current?.key !== key) retry.current = {
					key, requestId: (paid ? "ui:live:" : "ui:") + conversation + ":" + crypto.randomUUID(),
				};
				const args = { ...selected, ...brief, requestId: retry.current.requestId };
				const result = await action.run(ctx => plain.delegate(args, ctx));
				if (result.kind === "done") {
					retry.current = undefined;
					setChoices(undefined);
				}
			}}>
				<strong>{choices.length ? "External CLI" : "No external CLI for this folder"}</strong>
				{!choices.length ? <small>Use Roam normally. For Studio, work in a direct folder under ~/personal/roam-projects on This device.</small> : <>
					<select aria-label="External harness" value={index} onChange={event => setIndex(Number(event.target.value))} disabled={disabled}>
						<option value={-1} disabled>Choose a harness</option>
						{choices.map(({ machine, profile }, i) =>
							<option key={machine + "/" + profile} value={i}>{launchers.get(profile)} · {machine}</option>)}
					</select>
					{paid ? <>
						<small>{selected.workspace} · {selected.machine === "studio" ? "edits in place" : "private copy"} · No secrets.</small>
						{fieldKeys.map(k => <label key={k}>{fields[k]}<textarea name={k} rows={2} maxLength={2400} required disabled={disabled} /></label>)}
						<label><input key={index} type="checkbox" name="confirmed" required disabled={disabled} /> I authorize this CLI to use my account on {selected.machine}. It can access this host and incur charges.</label>
					</> : selected && <small>Scripted file inspection. No AI.</small>}
					<button type="submit" disabled={disabled || !selected}>{!selected ? "Start assignment" : paid ? "Start live worker" : "Run demo"}</button>
				</>}
				<button type="button" disabled={action.pending} onClick={() => setChoices(undefined)}>Close</button>
			</form>}
			<ErrorLine text={action.error} />
			{!live.connected && <div role="status">{live.issue ?? "Connecting to Rex Workers…"}</div>}
			{live.connected && !live.tasks.length && <p>No assignments in this session.</p>}
			{[...live.tasks].sort((a, b) => b.createdAt - a.createdAt).map(task => (
				<Card key={task.id} task={task}>
					{rexLink(task) && !["cancelled", "failed"].includes(task.state) && (localMac() ?
						<button type="button" disabled={disabled} onClick={() =>
							void action.run(ctx => plain.show({ taskId: task.id }, ctx))}>Open in Rex</button> :
						<a href={rexLink(task)}>Open in Rex</a>)}
					{!task.manual && task.state === "blocked" && task.question && (
						<form key={task.question.id} onSubmit={event => {
							event.preventDefault();
							const text = String(new FormData(event.currentTarget).get("answer") ?? "").trim();
							if (!text || disabled || !task.question) return;
							const args = { taskId: task.id, questionId: task.question.id, text };
							void action.run(ctx => plain.reply(args, ctx));
						}}>
							<textarea name="answer" aria-label="Answer" rows={2} maxLength={16000} required />
							<button type="submit" disabled={disabled}>Send answer</button>
						</form>
					)}
					{!task.manual && ["starting", "working", "blocked"].includes(task.state) &&
						<button type="button" disabled={disabled} onClick={() =>
							void action.run(ctx => plain.cancel({ taskId: task.id }, ctx))}>Cancel task</button>}
				</Card>
			))}
		</div>
	);
}

function Card({ task, children, historical }: { task: Task; children?: React.ReactNode; historical?: boolean }) {
	const where = task.location;
	const short = task.id.slice(0, 8);
	const active = ["working", "blocked", "starting"].includes(task.state);
	return (
		<article className={styles.card}>
			<div className={styles.heading}>
				<strong>{task.name}</strong>
				<span className={styles.state}>{historical && task.state === "blocked" ? "Asked" : task.state === "completed" ? "Reported" : task.state}</span>
			</div>
			<small>{task.machine} / {task.project} · {task.profile} · <code>{short}</code></small>
			{!historical && task.manual && <strong>Operator in Rex · remote replies and cancellation paused</strong>}
			{task.activity && <div>{task.activity}</div>}
			{task.state === "blocked" && task.question && <div>{task.question.route === "agent" ? "Clarification" : "Decision"}: {task.question.text}</div>}
			{task.report && <div>External report (not acceptance): {task.report}</div>}
			{task.state === "completed" && !task.report && <div>No structured report. Verify in Rex.</div>}
			{task.error && <div role="alert">{task.error}</div>}
			{historical && task.question && <small>{task.question.route === "agent" ? "Sent to the orchestrator." : "Check Ask in Inbox."} See + → Rex Workers for current state.</small>}
			{!historical && where && task.terminalOpen !== false && <>
				{task.machine.startsWith("peer-") && <small>Run on {task.machine}:</small>}
				<code>./lab {active && !task.manual ? "takeover" : "peek"} {short}</code>
			</>}
			<details>
				<summary>Assignment &amp; Rex location</summary>
				{task.workspace && <small>{task.workspace}<br /></small>}{task.brief}<br /><small>{task.id}</small>
				{where && <small><br />{where.session}<br />{where.block}{where.window && <><br />{where.window}</>}</small>}
			</details>
			{children}
		</article>
	);
}
