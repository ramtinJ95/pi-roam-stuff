// Teaching order is a topological order: no prerequisite can be in the future.
export function dependencies(plan: string[], requires?: number[][]): number[][] {
	if (requires === undefined) return plan.map((_, i) => (i ? [i] : []));
	if (!Array.isArray(requires) || requires.length !== plan.length)
		throw new Error("Provide one prerequisite list per plan step.");
	return Array.from(requires, (row, i) => {
		if (!Array.isArray(row)) throw new Error(`Step ${i + 1} needs a list of prerequisites.`);
		const seen = new Set<number>();
		for (const step of row) {
			if (!Number.isInteger(step) || step < 1 || step > i)
				throw new Error(`Step ${i + 1} can only require earlier step numbers (starting at 1).`);
			if (seen.has(step)) throw new Error(`Step ${i + 1} repeats prerequisite ${step}.`);
			seen.add(step);
		}
		return [...seen];
	});
}

// Draft IDs remain stable as steps are inserted or deleted. Only the wire format uses positions.
export type DraftStep = { id: number; name: string; parents: number[] };

export function draftSteps(plan: string[], requires: number[][]): DraftStep[] {
	return plan.map((name, i) => ({ id: i + 1, name, parents: requires[i] }));
}

/** Split a step by putting a new prerequisite immediately before it, or extend the route at its end. */
export function insertStep(steps: DraftStep[], at: number): DraftStep[] {
	const id = Math.max(0, ...steps.map((step) => step.id)) + 1;
	const next = steps[at];
	const parents = next ? next.parents : steps.length ? [steps[steps.length - 1].id] : [];
	const added = { id, name: "", parents };
	return next ? [...steps.slice(0, at), added, { ...next, parents: [id] }, ...steps.slice(at + 1)] : [...steps, added];
}

/** Bypass a removed step without dropping prerequisites from any dependent branch. */
export function removeStep(steps: DraftStep[], removed: DraftStep): DraftStep[] {
	return steps
		.filter((step) => step.id !== removed.id)
		.map((step) => {
			if (!step.parents.includes(removed.id)) return step;
			const parents = step.parents.flatMap((id) => (id === removed.id ? removed.parents : [id]));
			return { ...step, parents: [...new Set(parents)] };
		});
}

export function revision(steps: DraftStep[], cursor: number) {
	const numbers = new Map(steps.map((step, i) => [step.id, i + 1]));
	return validateRoute(
		steps.map(({ name }) => name),
		steps.map(({ parents }) => parents.map((id) => numbers.get(id) ?? 0)),
		cursor,
	);
}

export function validateRoute(names: string[], rows: number[][], cursor: number) {
	if (names.length <= cursor || names.length > 80)
		throw new Error("Keep at least one unfinished step and at most 80 steps total.");
	const plan = names.map((name, i) => (i < cursor ? name : name.trim()));
	const seen = new Set<string>();
	for (const [i, name] of plan.entries()) {
		if (!name || name.length > 240) throw new Error(`Give step ${i + 1} a name of 1–240 characters.`);
		if (seen.has(name)) throw new Error(`Step ${i + 1} needs a unique name.`);
		seen.add(name);
	}
	return { plan, requires: dependencies(plan, rows) };
}

type Route = ReturnType<typeof validateRoute>;

// A join depends on its set of premises, not the order of the checkboxes in the editor.
export function sameLandmark(a: Route, b: Route, i: number) {
	if (a.plan[i] === undefined || a.plan[i] !== b.plan[i]) return false;
	const before = a.requires[i],
		after = b.requires[i];
	return before.length === after.length && before.every((parent) => after.includes(parent));
}
