// Branches show prerequisite relationships. The numbered sequence remains the teaching order.
import { type ReactNode, useState } from "react";
import css from "./route.module.css";
import { type DraftStep, draftSteps, insertStep, removeStep, revision } from "./route.ts";

type Props = {
	plan: string[];
	requires: number[][];
	cursor: number;
	onRevise?: (plan: string[], requires: number[][]) => Promise<void>;
};

function Tree({ plan, requires, cursor }: Props) {
	// Draw a join only once, under the last prerequisite; list every incoming edge on the node.
	const children = Array.from({ length: plan.length + 1 }, (): number[] => []);
	requires.forEach((parents, i) => {
		children[Math.max(0, ...parents)].push(i + 1);
	});
	function branch(parent: number, depth: number): ReactNode {
		const group = children[parent];
		if (!group.length) return null;
		const fork = !!parent && group.length > 1 && depth < 4;
		return (
			<ul className={fork ? css.fork : css.chain}>
				{group.map((number) => {
					const i = number - 1;
					const status =
						i < cursor
							? "Passed"
							: i === cursor
								? "Current"
								: requires[i].every((n) => n <= cursor)
									? "Ready"
									: "Upcoming";
					return (
						<li key={number}>
							<div className={css.step} aria-current={i === cursor ? "step" : undefined}>
								<b className={css.number}>{number}</b>
								<div>
									{plan[i]}
									<small>
										{status} · {requires[i].length ? `After ${requires[i].join(", ")}` : "Starting point"}
									</small>
								</div>
							</div>
							{branch(number, depth + Number(fork))}
						</li>
					);
				})}
			</ul>
		);
	}
	return branch(0, 0);
}

function Editor({ plan, requires, cursor, onRevise, close }: Required<Props> & { close: () => void }) {
	const [steps, setSteps] = useState(() => draftSteps(plan, requires));
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	function update(step: DraftStep, change: Partial<Pick<DraftStep, "parents" | "name">>) {
		setSteps(steps.map((row) => (row.id === step.id ? { ...row, ...change } : row)));
	}
	async function save() {
		setBusy(true);
		setError("");
		try {
			const next = revision(steps, cursor);
			await onRevise(next.plan, next.requires);
			close();
		} catch (e) {
			setError(e instanceof Error ? e.message : "Could not save this plan.");
		} finally {
			setBusy(false);
		}
	}
	return (
		<fieldset className={css.editor} disabled={busy}>
			<legend>Refine the plan</legend>
			<small>
				Passed steps stay fixed. Select earlier steps as prerequisites, or leave none for an independent branch.
			</small>
			{steps.map((step, i) => {
				if (i < cursor)
					return (
						<div key={step.id} className={css.passed}>
							{i + 1}. {step.name} · Passed
						</div>
					);
				const earlier = steps.slice(0, i);
				const selected = earlier.flatMap((row, j) => (step.parents.includes(row.id) ? [j + 1] : []));
				return (
					<div key={step.id} className={css.row}>
						<label>
							Step {i + 1}
							<input
								value={step.name}
								maxLength={240}
								placeholder="What will you learn?"
								onChange={(e) => update(step, { name: e.target.value })}
							/>
						</label>
						{i > 0 && (
							<details>
								<summary>Prerequisites · {selected.join(", ") || "None"}</summary>
								<div className={css.choices}>
									{earlier.map((row, j) => (
										<label key={row.id}>
											<input
												type="checkbox"
												checked={step.parents.includes(row.id)}
												onChange={(e) =>
													update(step, {
														parents: e.target.checked
															? [...step.parents, row.id]
															: step.parents.filter((id) => id !== row.id),
													})
												}
											/>
											{j + 1}. {row.name || "Untitled"}
										</label>
									))}
								</div>
							</details>
						)}
						<div className={css.actions}>
							<button type="button" disabled={steps.length >= 80} onClick={() => setSteps(insertStep(steps, i))}>
								Insert before
							</button>
							<button
								type="button"
								disabled={steps.length <= cursor + 1}
								onClick={() => setSteps(removeStep(steps, step))}
							>
								Remove
							</button>
						</div>
					</div>
				);
			})}
			<button type="button" disabled={steps.length >= 80} onClick={() => setSteps(insertStep(steps, steps.length))}>
				+ Add step
			</button>
			{error && <p role="alert">{error}</p>}
			<div className={css.actions}>
				<button type="button" className={css.save} onClick={() => void save()}>
					{busy ? "Saving…" : "Save plan"}
				</button>
				<button type="button" onClick={close}>
					Cancel
				</button>
			</div>
		</fieldset>
	);
}

export function RouteView(props: Props) {
	const { plan, requires, cursor, onRevise } = props;
	// A live change to progress or the saved route invalidates an editor based on an older prefix.
	const version = JSON.stringify([plan, requires, cursor]);
	const [editing, setEditing] = useState<string>();
	if (!plan.length) return null;
	return (
		<section className={css.route}>
			<h3>
				Learning plan · {cursor}/{plan.length} passed
			</h3>
			{onRevise && editing === version ? (
				<Editor {...props} onRevise={onRevise} close={() => setEditing(undefined)} />
			) : (
				<>
					{onRevise && (cursor < plan.length || plan.length < 80) && (
						<button type="button" onClick={() => setEditing(version)}>
							Edit plan
						</button>
					)}
					<Tree {...props} />
				</>
			)}
		</section>
	);
}
