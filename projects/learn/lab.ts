import { arr, bool, checkValue, num, obj, oneOf, opt, type Static, str, union } from "@earendil-works/pi-roam/v1";

const limit = 1e12;
const maxEvents = 96;
const id = str({ min: 1, max: 32 });
const label = str({ min: 1, max: 100 });
const token = str({ max: 80 });
const stream = str({ min: 1, max: 512 });
const numeric = num({ min: -limit, max: limit });
const Scalar = union([token, numeric, bool()]);
const Value = union([Scalar, arr(token, { max: maxEvents })]);
export type LabValue = Static<typeof Value>;
const Control = union([
	obj({ id, label, value: numeric, min: numeric, max: numeric, integer: opt(bool()) }),
	obj({ id, label, value: token, choices: arr(token, { min: 2, max: 10 }) }),
]);
const Operation = oneOf(
	"add",
	"sub",
	"mul",
	"div",
	"mod",
	"min",
	"max",
	"round",
	"floor",
	"number",
	"text",
	"eq",
	"lt",
	"gt",
	"and",
	"or",
	"not",
	"if",
	"size",
	"has",
	"at",
	"push",
	"remove",
	"take",
	"last",
	"drop",
);

export const LabSpec = obj({
	title: label,
	instruction: str({ min: 1, max: 400 }),
	stream: obj({ label, value: stream, mode: opt(oneOf("tokens", "characters", "ticks")) }),
	controls: opt(arr(Control, { max: 6 })),
	state: arr(obj({ id, initial: Value, next: id }), { min: 1, max: 12 }),
	rules: arr(obj({ id, op: Operation, args: arr(Scalar, { min: 1, max: 3 }) }), { min: 1, max: 32 }),
	outputs: arr(obj({ id, label }), { min: 1, max: 6 }),
	tests: arr(
		obj({
			stream,
			controls: opt(arr(obj({ id, value: union([token, numeric]) }), { max: 6 })),
			expect: arr(obj({ id, value: Value }), { min: 1, max: 6 }),
		}),
		{ min: 1, max: 4 },
	),
});
export type LabSpec = Static<typeof LabSpec>;
type Inputs = { stream?: string; controls?: Record<string, number | string> };
type Frame = { event: string; values: Record<string, LabValue> };

export const labGuide = `For a runnable experiment use lab (data only). Say what to vary and observe; test against independently worked outcomes, not the transfer question.
stream.value: 1–96 comma/space tokens (default), characters (mode characters), or count (mode ticks). Controls are numbers with min/max (integer:true for counts), or strings with choices. Unique ASCII ids starting with a letter.
For each event evaluate rules in order, then update all state together from next (bare id), then show outputs (state or rule id). In args ONLY, "$id" reads a control/state/earlier rule, "$event" text, "$index" 1-based number. Other scalars literal.
Strict types; eager if(condition,yes,no); eq/lt/gt/and/or binary; not/number/text/round/floor/size unary; add/sub/mul/div/mod/min/max binary. String lists: has/push/remove(list,text), at(list,zeroBasedIndex) or empty text if absent, take/last/drop(list,count). Tests assert exact final outputs; optional test controls [{id,value}].
Example lab: {"title":"Running total","instruction":"Try a negative change.","stream":{"label":"Changes","value":"2 -1 4"},"state":[{"id":"sum","initial":0,"next":"total"}],"rules":[{"id":"n","op":"number","args":["$event"]},{"id":"total","op":"add","args":["$sum","$n"]}],"outputs":[{"id":"sum","label":"Balance"}],"tests":[{"stream":"3 -2","expect":[{"id":"sum","value":1}]}]}`;

function fail(message: string): never {
	throw new Error(`Revise lab: ${message}`);
}
function unique(names: string[]) {
	const seen = new Set<string>();
	for (const name of names) {
		if (!name.trim() || seen.has(name.trim())) fail(`Blank or duplicate name: ${name}.`);
		seen.add(name.trim());
	}
}
function check(spec: LabSpec) {
	const error = checkValue(LabSpec, spec);
	if (error) fail(error);
	if (JSON.stringify(spec).length > 24000) fail("Keep the full lab below 24,000 JSON characters.");
	if (!spec.title.trim() || !spec.instruction.trim()) fail("Give a title and an instruction.");
	const controls = spec.controls ?? [];
	unique([spec.stream.label, ...controls.map((c) => c.label)]);
	for (const c of controls) {
		if ("choices" in c) unique(c.choices);
		else if (!(c.min < c.max)) fail(`${c.label}: min must be below max.`);
		else if (c.integer && (!Number.isInteger(c.min) || !Number.isInteger(c.max)))
			fail(`${c.label}: use whole-number bounds.`);
	}
	const names = [
		"event",
		"index",
		...controls.map((c) => c.id),
		...spec.state.map((s) => s.id),
		...spec.rules.map((r) => r.id),
	];
	unique(names);
	for (const name of names) {
		if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(name) || Object.hasOwn(Object.prototype, name)) fail(`Invalid id: ${name}.`);
	}
	unique(spec.outputs.map((o) => o.id));
	unique(spec.outputs.map((o) => o.label));
	for (const output of spec.outputs) {
		if (!spec.state.some((s) => s.id === output.id) && !spec.rules.some((r) => r.id === output.id))
			fail(`Unknown output ${output.id}.`);
	}
}

function decimal(text: string) {
	if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) fail("Expected a decimal number.");
	return Number(text);
}

function bounded(value: LabValue): LabValue {
	if (typeof value === "number" && (!Number.isFinite(value) || Math.abs(value) > limit))
		fail("Number out of range (±10¹²).");
	if (Array.isArray(value) && value.length > maxEvents) fail("List exceeds 96 items.");
	return value;
}

function apply(op: Static<typeof Operation>, args: LabValue[]): LabValue {
	const arity = op === "if" ? 3 : ["not", "number", "text", "size", "round", "floor"].includes(op) ? 1 : 2;
	if (args.length !== arity) fail(`${op} needs ${arity} arguments.`);
	const [a, b, c] = args;
	const invalid = () => fail(`Wrong argument types for ${op}.`);
	const n = (v: LabValue) => (typeof v === "number" ? v : invalid());
	const text = (v: LabValue) => (typeof v === "string" ? v : invalid());
	const list = (v: LabValue) => (typeof v === "object" ? v : invalid());
	const count = () => (Number.isInteger(n(b)) && n(b) >= 0 ? n(b) : fail(`${op} needs a nonnegative integer.`));
	switch (op) {
		case "add":
			return n(a) + n(b);
		case "sub":
			return n(a) - n(b);
		case "mul":
			return n(a) * n(b);
		case "div":
			return n(a) / n(b);
		case "mod":
			return n(a) % n(b);
		case "min":
			return Math.min(n(a), n(b));
		case "max":
			return Math.max(n(a), n(b));
		case "floor":
			return Math.floor(n(a));
		case "round":
			return Math.round(n(a));
		case "number":
			return decimal(text(a));
		case "text":
			return typeof a === "object" ? invalid() : String(a);
		case "lt":
			return n(a) < n(b);
		case "gt":
			return n(a) > n(b);
		case "eq":
			return typeof a === typeof b && typeof a !== "object" ? a === b : invalid();
		case "not":
			return typeof a === "boolean" ? !a : invalid();
		case "and":
		case "or":
			if (typeof a !== "boolean" || typeof b !== "boolean") return invalid();
			return op === "and" ? a && b : a || b;
		case "if":
			return typeof a === "boolean" && typeof b === typeof c ? (a ? b : c) : invalid();
		case "size":
			return list(a).length;
		case "has":
			return list(a).includes(text(b));
		case "at":
			return list(a)[count()] ?? "";
		case "push":
			return [...list(a), text(b)];
		case "remove": {
			const target = text(b);
			return list(a).filter((x) => x !== target);
		}
		case "take":
			return list(a).slice(0, count());
		case "last":
			return list(a).slice(Math.max(0, list(a).length - count()));
		case "drop":
			return list(a).slice(count());
	}
}

function events(mode: LabSpec["stream"]["mode"], raw: string) {
	if (typeof raw !== "string" || raw.length > 512) fail("Use up to 512 characters.");
	if (/[\r\n]/.test(raw)) fail("Use a single line of events.");
	if (mode === "ticks") {
		const count = decimal(raw);
		if (!Number.isInteger(count) || count < 1 || count > maxEvents) fail("Use 1–96 ticks.");
		return Array.from({ length: count }, (_, i) => String(i + 1));
	}
	const items = mode === "characters" ? Array.from(raw) : raw.split(/[\s,]+/u).filter(Boolean);
	if (!items.length || items.length > maxEvents || items.some((item) => item.length > 80))
		fail("Use 1–96 events of up to 80 characters each.");
	return items;
}

// No jumps, recursion, property access, dynamic operators or mutable list aliases.
// Every rule runs once per event. All reads see the old state until the commit below.
function execute(spec: LabSpec, input: Inputs): Frame[] {
	const controls = spec.controls ?? [];
	const vars = new Map<string, LabValue>();
	for (const key of Object.keys(input.controls ?? {})) {
		if (!controls.some((c) => c.id === key)) fail(`Unknown control: ${key}.`);
	}
	for (const c of controls) {
		const value = input.controls && Object.hasOwn(input.controls, c.id) ? input.controls[c.id] : c.value;
		if ("choices" in c) {
			if (typeof value !== "string" || !c.choices.includes(value)) fail(`Select a valid ${c.label}.`);
		} else if (
			typeof value !== "number" ||
			!Number.isFinite(value) ||
			value < c.min ||
			value > c.max ||
			(c.integer && !Number.isInteger(value))
		) {
			fail(`${c.label} must be ${c.integer ? "a whole number " : ""}between ${c.min} and ${c.max}.`);
		}
		vars.set(c.id, value);
	}
	for (const s of spec.state) vars.set(s.id, bounded(s.initial));
	return events(spec.stream.mode, input.stream ?? spec.stream.value).map((event, i) => {
		const env = new Map(vars);
		env.set("event", event);
		env.set("index", i + 1);
		const read = (name: string) => env.get(name) ?? fail(`Unknown or forward reference: ${name}.`);
		for (const rule of spec.rules) {
			const args = rule.args.map((a) => (typeof a === "string" && a.startsWith("$") ? read(a.slice(1)) : a));
			env.set(rule.id, bounded(apply(rule.op, args)));
		}
		for (const s of spec.state) {
			const value = read(s.next);
			if (typeof value !== typeof s.initial) fail(`${s.id} changes type.`);
			vars.set(s.id, value);
		}
		return { event, values: Object.fromEntries(spec.outputs.map((o) => [o.id, vars.get(o.id) ?? read(o.id)])) };
	});
}

export function runLab(spec: LabSpec, input: Inputs = {}): Frame[] {
	check(spec);
	return execute(spec, input);
}

export function validateLab(spec: LabSpec): void {
	runLab(spec);
	for (const [i, test] of spec.tests.entries()) {
		unique(test.expect.map((e) => e.id));
		unique((test.controls ?? []).map((c) => c.id));
		const controls = Object.fromEntries((test.controls ?? []).map((c) => [c.id, c.value]));
		const final = execute(spec, { stream: test.stream, controls }).at(-1)!;
		for (const { id, value } of test.expect) {
			if (!Object.hasOwn(final.values, id)) fail(`Test ${i + 1}: unknown output ${id}.`);
			if (JSON.stringify(final.values[id]) !== JSON.stringify(value))
				fail(
					`Test ${i + 1}: ${id} expected ${JSON.stringify(value).slice(0, 120)}, got ${JSON.stringify(final.values[id]).slice(0, 120)}.`,
				);
		}
	}
}
