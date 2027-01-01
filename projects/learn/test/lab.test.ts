import assert from "node:assert/strict";
import { it } from "node:test";
import { checkValue } from "@earendil-works/pi-roam/v1";
import { LabSpec, labGuide, runLab, validateLab } from "../lab.ts";
import { cacheLab } from "../lab-example.ts";

it("round-trips an authored cache and distinguishes hits that do and don't refresh recency", () => {
	const saved = JSON.stringify(cacheLab);
	const spec = JSON.parse(saved);
	assert.equal(checkValue(LabSpec, spec), undefined);
	validateLab(spec);
	const lru = runLab(spec);
	const fifo = runLab(spec, { controls: { policy: "FIFO" } });
	assert.deepEqual(lru[2].values.cache, ["B", "A"]);
	assert.deepEqual(fifo[2].values.cache, ["A", "B"]);
	assert.deepEqual(lru[4].values, { cache: ["C", "A"], hits: 2, result: "Hit" });
	assert.deepEqual(fifo[4].values, { cache: ["C", "A"], hits: 1, result: "Miss" });
	assert.deepEqual(runLab(spec), lru);
	assert.equal(JSON.stringify(spec), saved);
});

it("computes each frame on unseen learner streams and capacities, treating requests only as data", () => {
	const keys = ["constructor", "<script>", "__proto__", "$event", "🐟", "blue", "42", "A"];
	const requests = Array.from({ length: 47 }, (_, i) => keys[(i * i + Math.floor(i / 3)) % keys.length]);
	for (const policy of ["LRU", "FIFO"])
		for (const capacity of [1, 2, 4, 8, 32]) {
			const frames = runLab(cacheLab, { stream: requests.join(", "), controls: { policy, capacity } });
			const order = new Set<string>();
			let hits = 0;
			const expected = requests.map((event) => {
				const hit = order.has(event);
				if (hit) hits++;
				if (policy === "LRU") order.delete(event);
				order.add(event);
				if (order.size > capacity) order.delete([...order][0]);
				return { event, values: { cache: [...order], result: hit ? "Hit" : "Miss", hits } };
			});
			assert.deepEqual(frames, expected);
		}
});

const fibonacci: LabSpec = {
	title: "Growing pairs",
	instruction: "Try five ticks.",
	stream: { label: "Ticks", mode: "ticks", value: "4" },
	state: [
		{ id: "left", initial: 0, next: "right" },
		{ id: "right", initial: 1, next: "sum" },
	],
	rules: [{ id: "sum", op: "add", args: ["$left", "$right"] }],
	outputs: [
		{ id: "left", label: "Previous" },
		{ id: "right", label: "Current" },
	],
	tests: [{ stream: "6", expect: [{ id: "right", value: 13 }] }],
};
it("supports non-cache recurrences: simultaneous updates, visible post-state and bounded ticks", () => {
	validateLab(fibonacci);
	assert.deepEqual(
		runLab(fibonacci).map((f) => f.values),
		[
			{ left: 1, right: 1 },
			{ left: 1, right: 2 },
			{ left: 2, right: 3 },
			{ left: 3, right: 5 },
		],
	);
	for (const stream of ["0", "-1", "1.5", "97", "1e9999"]) assert.throws(() => runLab(fibonacci, { stream }), /ticks/);
	assert.throws(() => runLab(fibonacci, { stream: "96" }), /out of range/);
});

// Exercise exactly the authoring example the tutor sees.
const balance: LabSpec = JSON.parse(labGuide.split("Example lab: ")[1]);
it("computes numbers from text, including decimals and negatives, and rejects invalid arithmetic", () => {
	validateLab(balance);
	assert.deepEqual(
		runLab(balance, { stream: "-5.5 +1 .25 4e1" }).map((f) => f.values.sum),
		[-5.5, -4.5, -4.25, 35.75],
	);
	for (const stream of ["0x20", "NaN", "-", "e", "1e50", "1+1", "alert()"])
		assert.throws(() => runLab(balance, { stream }), /Revise lab/);
	assert.throws(() => validateLab({ ...balance, rules: [{ id: "total", op: "div", args: [1, 0] }] }), /out of range/);
});

it("handles characters by code point and supplies the index and prior state to rules", () => {
	const spec: LabSpec = {
		...balance,
		stream: { label: "Text", value: "a🌸b", mode: "characters" },
		state: [{ id: "seen", initial: [], next: "all" }],
		rules: [
			{ id: "all", op: "push", args: ["$seen", "$event"] },
			{ id: "first", op: "at", args: ["$seen", 0] },
			{ id: "span", op: "sub", args: ["$index", 1] },
		],
		outputs: [
			{ id: "seen", label: "Seen" },
			{ id: "first", label: "First" },
			{ id: "span", label: "Span" },
		],
		tests: [
			{
				stream: "🌸a",
				expect: [
					{ id: "first", value: "🌸" },
					{ id: "span", value: 1 },
				],
			},
		],
	};
	validateLab(spec);
	assert.deepEqual(runLab(spec).at(-1)?.values, { seen: ["a", "🌸", "b"], first: "a", span: 2 });
});

it("requires tutor self-tests and rejects false, ambiguous or unknown expectations", () => {
	assert.throws(() => validateLab({ ...balance, tests: [] }), /Revise lab/);
	assert.throws(
		() => validateLab({ ...balance, tests: [{ stream: "1", expect: [{ id: "sum", value: "1" }] }] }),
		/Test 1: sum/,
	);
	assert.throws(
		() => validateLab({ ...balance, tests: [{ stream: "1", expect: [{ id: "n", value: 1 }] }] }),
		/unknown output/,
	);
	const duplicate = { id: "sum", value: 1 };
	assert.throws(
		() => validateLab({ ...balance, tests: [{ stream: "1", expect: [duplicate, duplicate] }] }),
		/duplicate/,
	);
	assert.throws(
		() => validateLab({ ...balance, tests: [{ ...balance.tests[0], controls: [{ id: "other", value: 1 }] }] }),
		/Unknown control/,
	);
});

it("rejects extra fields, unknown operations, cycles, namespace collisions and type drift", () => {
	const rejects = (change: Record<string, unknown>) =>
		assert.throws(() => validateLab({ ...balance, ...change }), /Revise lab/);
	rejects({ html: "<img>" });
	for (const id of ["event", "index", "constructor", "__proto__", "a.b", "total", "1bad", ""]) {
		rejects({ state: [{ id, initial: 0, next: "total" }] });
	}
	for (const rule of [
		{ op: "fetch", args: ["$event"] },
		{ op: "number", args: ["$total"] },
		{ op: "number", args: ["$event.length"] },
		{ op: "add", args: ["$sum"] },
		{ op: "add", args: ["$sum", "1"] },
		{ op: "if", args: [true, 1, "1"] },
		{ op: "text", args: ["$sum"] },
	])
		rejects({ rules: [{ id: "total", ...rule }] });
	rejects({ rules: [...balance.rules].reverse() });
	rejects({ state: [{ id: "sum", initial: 0, next: "missing" }] });
	rejects({ outputs: [{ id: "event", label: "Event" }] });
});

it("bounds inputs, program size and intermediate lists; fails closed rather than truncating", () => {
	for (const stream of ["", " , ", "A\nB", "a".repeat(81), "a ".repeat(97), "a".repeat(513)])
		assert.throws(() => runLab(cacheLab, { stream }));
	assert.equal(runLab(cacheLab, { stream: "a ".repeat(96) }).length, 96);
	for (const capacity of [NaN, Infinity, -1, 0, 1.5, 33, "2"])
		assert.throws(() => runLab(cacheLab, { controls: { capacity } }));
	assert.throws(() => runLab(cacheLab, { controls: { policy: "other" } }));
	assert.throws(() => validateLab({ ...cacheLab, rules: Array(33).fill(cacheLab.rules[0]) }));
	const big = Array.from({ length: 4 }, (_, i) => ({
		id: `long${i}`,
		next: `long${i}`,
		initial: Array(96).fill("a".repeat(80)),
	}));
	assert.throws(() => validateLab({ ...cacheLab, state: [...cacheLab.state, ...big] }), /24,000/);
	const full = Array.from({ length: 96 }, (_, i) => String(i));
	assert.throws(
		() => validateLab({ ...cacheLab, state: [{ ...cacheLab.state[0], initial: full }, cacheLab.state[1]] }),
		/List exceeds/,
	);
});

it("supports typed numeric, boolean and list operators without implicit conversions", () => {
	type Rule = LabSpec["rules"][number];
	type Result = LabSpec["tests"][number]["expect"][number]["value"];
	const cases: [Rule["op"], Rule["args"], Result][] = [
		["mul", [4, 5], 20],
		["div", [1, 2], 0.5],
		["mod", [7, 4], 3],
		["min", [1, 2], 1],
		["max", [1, 2], 2],
		["floor", [-1.2], -2],
		["round", [0.9], 1],
		["text", [false], "false"],
		["lt", [1, 2], true],
		["gt", [1, 2], false],
		["not", [false], true],
		["or", [true, false], true],
		["size", ["$items"], 3],
		["take", ["$items", 2], ["a", "b"]],
		["drop", ["$items", 2], ["c"]],
		["last", ["$items", 0], []],
		["remove", ["$items", "b"], ["a", "c"]],
	];
	for (const [op, args, value] of cases) {
		validateLab({
			...balance,
			state: [{ id: "items", initial: ["a", "b", "c"], next: "items" }],
			rules: [{ id: "result", op, args }],
			outputs: [{ id: "result", label: "Value" }],
			tests: [{ stream: "test", expect: [{ id: "result", value }] }],
		});
	}
});
