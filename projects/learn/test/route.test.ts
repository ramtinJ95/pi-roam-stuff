import assert from "node:assert/strict";
import { it } from "node:test";
import { dependencies, draftSteps, insertStep, removeStep, revision, sameLandmark, validateRoute } from "../route.ts";

const plan = ["Source", "Read", "Write", "Compare"];
const fork = [[], [1], [1], [2, 3]];

it("upgrades linear plans and preserves independent roots, forks and joins", () => {
	assert.deepEqual(dependencies([]), []);
	assert.deepEqual(dependencies(plan), [[], [1], [2], [3]]);
	assert.deepEqual(dependencies(plan, fork), fork);
	const independent = [[], [], [2, 1], []];
	const copy = dependencies(plan, independent);
	assert.deepEqual(copy, independent);
	copy[2].push(4);
	assert.deepEqual(independent[2], [2, 1]);
});

it("landmarks are identified by their name and the set of prerequisites at their position", () => {
	const route = validateRoute(plan, fork, 2);
	const reordered = validateRoute([...plan.slice(0, 3), " Compare "], [[], [1], [1], [3, 2]], 2);
	assert.equal(sameLandmark(route, reordered, 3), true);
	const renamed = validateRoute([...plan.slice(0, 3), "Contrast"], fork, 2);
	assert.equal(sameLandmark(route, renamed, 2), true);
	assert.equal(sameLandmark(route, renamed, 3), false);
	const less = validateRoute(plan, [[], [1], [1], [2]], 2);
	assert.equal(sameLandmark(route, less, 3), false);
	assert.equal(sameLandmark(route, less, 4), false);
});

it("rejects incomplete, malformed, duplicate and cyclic dependencies without coercion", () => {
	for (const rows of [null, {}, [], [...fork, []], Array(4), [[], [], [], null]])
		assert.throws(() => dependencies(plan, rows as number[][]), /prerequisite/);
	for (const row of [[0], [-1], [1, 1], [1.5], [NaN], ["1"], [2], [3], [5]])
		assert.throws(() => dependencies(plan, [[], row as number[], [2], []]), /Step 2/);
	assert.throws(() => dependencies(plan, [[1], [], [], []]), /Step 1/);
});

it("splits an unfinished branch, renumbers the join and keeps passed work unchanged", () => {
	const steps = draftSteps(plan, fork);
	const expanded = insertStep(steps, 2);
	expanded[2].name = "  Permissions ";
	assert.deepEqual(revision(expanded, 2), {
		plan: ["Source", "Read", "Permissions", "Write", "Compare"],
		requires: [[], [1], [1], [3], [2, 4]],
	});
	assert.deepEqual(revision(removeStep(expanded, expanded[2]), 2), { plan, requires: fork });
	assert.deepEqual(revision(steps, 2), { plan, requires: fork });
});

it("removal preserves prerequisites across all affected branches without duplicates", () => {
	const steps = draftSteps(plan, [[], [1], [1, 2], [2]]);
	assert.deepEqual(revision(removeStep(steps, steps[1]), 1), {
		plan: ["Source", "Write", "Compare"],
		requires: [[], [1], [1]],
	});
});

it("can extend a completed plan but cannot submit an empty, duplicate or overlong step", () => {
	const steps = draftSteps(plan, fork);
	assert.throws(() => revision(steps, 4), /unfinished/);
	const next = insertStep(steps, 4);
	for (const name of [" ", " Source ", "x".repeat(241)]) {
		next[4].name = name;
		assert.throws(() => revision(next, 4), /step 5/i);
	}
	next[4].name = "Practice";
	assert.deepEqual(revision(next, 4).requires, [...fork, [4]]);
});
