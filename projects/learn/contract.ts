import {
	arr,
	bool,
	editor,
	int,
	method,
	obj,
	oneOf,
	opt,
	PersonId,
	participant,
	Session,
	SessionId,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey, Location, toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { LabSpec } from "./lab.ts";
import { learn, words } from "./plugin.ts";
import { recallMethods, recallState } from "./recall-contract.ts";
import { researchMethods } from "./research.ts";
import { VisualSpec } from "./visual.ts";

export const OPTIONS = ["history", "figure"] as const;
export const TutorTools = learn.thing("tools", toolSwitches(OPTIONS, "Learn"));
const short = str({ min: 1, max: 240 }),
	body = str({ min: 1, max: 4000 });
const revision = int({ min: 0 });
const citation = str({ min: 1, max: 4096 });
export const Batch = obj({
	binding: opt(obj({ project: short, map: opt(short), revision: opt(revision) })),
	claims: arr(obj({ key: short, statement: str({ min: 1, max: 2000 }), source: citation }), { max: 128 }),
	chains: arr(obj({ premises: arr(short, { min: 1, max: 32 }), conclusion: short, source: opt(citation) }), {
		max: 256,
	}),
});
export type Batch = Static<typeof Batch>;
export const DrawingReview = obj({ note: str({ min: 1, max: 1600 }), replacement: opt(VisualSpec) });
export type DrawingReview = Static<typeof DrawingReview>;
// The page requests the session's own lesson; it cannot nominate a conversation or supply history.
export const Studio = learn.remote("studio", {
	version: 2,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: {},
	methods: {
		inspectDrawing: method(
			obj({ lesson: short, entry: int({ min: 1 }), image: str({ min: 1, max: 1000000 }) }),
			DrawingReview,
		),
		extractSource: method(obj({ lesson: str({ min: 1, max: 200 }), text: str({ min: 1, max: 24000 }) }), Batch),
		synthesize: method(
			obj({ lesson: str({ min: 1, max: 200 }), query: str({ max: 500 }), evidence: str({ min: 1, max: 16000 }) }),
			str({ max: 4000 }),
		),
		enter: method(
			obj({ lesson: str({ min: 1, max: 200 }), at: opt(int({ min: 0 })) }),
			obj({ tutor: ConversationKey, aside: ConversationKey, model: str() }),
		),
	},
	ticks: { send: { gives: ["enter", "extractSource", "synthesize", "inspectDrawing"] } },
});

export const Trace = obj({
	revision: short,
	scenario: short,
	evidence: oneOf("source", "test", "observed"),
	hops: arr(obj({ at: short, effect: short }), { min: 1, max: 12 }),
	observable: short,
	verification: short,
});
const Demo = obj({
	title: short,
	cases: arr(obj({ label: short, steps: arr(short, { min: 2, max: 6 }) }), { min: 2, max: 4 }),
});
const Mistake = oneOf("cue", "discrimination", "execution", "careless", "structural");
const Mode = oneOf("recall", "discrimination", "composition");
const Targets = arr(short, { min: 1, max: 12 });
export const Step = obj({
	mistake: opt(Mistake),
	mode: opt(Mode),
	surface: opt(short),
	targetIds: opt(Targets),
	demo: opt(Demo),
	lab: opt(LabSpec),
	visual: opt(VisualSpec),
	code: opt(bool()),
	teaching: opt(body),
	topic: opt(short),
	trace: opt(Trace),
	solution: opt(body),
	correct: opt(int({ min: 1, max: 6 })),
	selected: opt(int({ min: 1, max: 6 })),
	requires: opt(arr(arr(int({ min: 1, max: 80 }), { max: 80 }), { max: 80 })),
	revision,
	action: oneOf(
		"probe",
		"recall",
		"probe_done",
		"propose",
		"complete",
		"new_goal",
		"agree",
		"predict",
		"quiz",
		"explain",
		"evaluate",
		"practice",
		"problem",
		"attempt",
		"clarify",
		"move_on",
		"hint",
		"reveal",
		"conclude",
		"resume",
		"dismiss",
		"refine",
		"extract",
	),
	batch: opt(Batch),
	question: opt(body),
	options: opt(arr(short, { min: 2, max: 6 })),
	source: opt(short),
	goal: opt(short),
	basis: opt(body),
	plan: opt(arr(short, { min: 1, max: 30 })),
	answer: opt(body),
	probability: opt(int({ min: 0, max: 100 })),
	confidence: opt(oneOf("low", "medium", "high", "unknown")),
	verdict: opt(oneOf("sound", "partial", "miss", "unsure")),
	feedback: opt(body),
});
export type Step = Static<typeof Step>;
export const Snapshot = obj({ revision, json: str({ max: 8 * 1024 * 1024 }) });
const read = words.message("read"),
	write = words.message("write");
export const Lesson = learn.thing("lesson", {
	input: obj({ enhanced: opt(bool()) }),
	version: 3,
	make: { atLeast: editor },
	state: { snapshot: Snapshot, ...recallState },
	methods: {
		...recallMethods,
		canStudy: method(obj({ person: PersonId }), bool()),
		...researchMethods,
		figure: method(obj({ data: str({ max: 1000000 }), source: str({ min: 1, max: 200 }) }), short),
		holdAnswer: method(
			obj({
				revision,
				entry: int({ min: 1 }),
				person: PersonId,
				answer: body,
				selected: opt(int({ min: 1, max: 6 })),
			}),
			Snapshot,
		),
		enhance: method(obj({ revision, enabled: bool() }), int()),
		aside: method(
			obj({ entry: int({ min: 1 }), at: int({ min: 0 }), question: body, answer: body, anchor: opt(body) }),
			int(),
		),
		remember: method(
			obj({
				entry: int({ min: 1 }),
				text: str({ min: 1, max: 24000 }),
				topic: short,
				source: citation,
				queue: bool(),
				project: opt(short),
			}),
			int(),
		),
		offer: method(
			obj({
				entries: arr(int({ min: 1 }), { min: 1, max: 24 }),
				batch: opt(Batch),
				error: opt(short),
				quarantine: opt(bool()),
			}),
			int(),
		),
		revise: method(
			obj({
				revision,
				plan: arr(short, { min: 1, max: 80 }),
				requires: arr(arr(int({ min: 1, max: 80 }), { max: 80 }), { max: 80 }),
			}),
			int(),
		),
		clearDraft: method(obj({ revision, retry: opt(bool()), entry: opt(int({ min: 1 })) }), int()),
		toggle: method(obj({ revision }), Snapshot),
		advance: method(
			obj({
				step: Step,
				scope: opt(obj({ ids: Targets, map: short, project: short })),
				project: opt(short),
				entry: int({ min: 0 }),
				stamp: opt(body),
				invalid: opt(bool()),
			}),
			Snapshot,
		),
	},
	ticks: {
		read: { label: read, gives: ["snapshot", "references"], atLeast: viewer },
		write: {
			label: write,
			gives: [
				"read",
				"holdAnswer",
				"advance",
				"aside",
				"offer",
				"remember",
				"shareHistory",
				"historyFor",
				"canStudy",
			],
			atLeast: participant,
		},
		control: {
			label: words.message("toggle"),
			gives: ["read", "toggle", "clearDraft", "revise", "enhance", "figure", "research", "cancelResearch"],
			atLeast: editor,
		},
	},
});
export const Atlas = learn.thing("atlas", {
	version: 3,
	make: { atLeast: editor },
	state: { snapshot: Snapshot, progress: Snapshot },
	methods: {
		removeSource: method(obj({ revision, source: citation }), int()),
		publish: method(Batch, int()),
		reverify: method(obj({ revision, id: short, source: citation }), int()),
		retire: method(obj({ revision, id: short, reason: short, replacement: opt(short) }), int()),
		track: method(obj({ enabled: bool() }), int()),
		recall: method(obj({ person: PersonId }), Snapshot),
		log: method(
			obj({
				person: PersonId,
				event: obj({
					id: short,
					at: int({ min: 0 }),
					topic: short,
					kind: short,
					outcome: oneOf("sound", "partial", "miss", "unsure", "revealed", "dismissed", "movedOn"),
					probability: opt(int({ min: 0, max: 100 })),
					confidence: oneOf("high", "medium", "low", "unknown"),
					hints: int({ min: 0 }),
					priorMistakes: opt(int({ min: 0 })),
					mistake: opt(Mistake),
					mode: opt(Mode),
					surface: opt(short),
					rung: opt(int({ min: 0, max: 5 })),
					needsRetest: opt(bool()),
					mistakeCounts: opt(
						obj({
							cue: int({ min: 0 }),
							discrimination: int({ min: 0 }),
							execution: int({ min: 0 }),
							careless: int({ min: 0 }),
							structural: int({ min: 0 }),
						}),
					),
					revision: opt(short),
				}),
			}),
			bool(),
		),
	},
	ticks: {
		read: { label: read, gives: ["snapshot", "progress"], atLeast: viewer },
		coach: { label: write, gives: ["read", "track", "recall", "log"], atLeast: participant },
		write: { label: write, gives: ["read", "publish", "retire", "reverify", "removeSource"], atLeast: editor },
	},
});
export const Destination = obj({ location: opt(Location) });
export const Folder = learn.thing("folder", {
	version: 1,
	make: { atLeast: editor },
	input: Destination,
	state: { destination: Destination },
	methods: { choose: method(Destination, Destination) },
	ticks: {
		read: { label: read, gives: ["destination"], atLeast: viewer },
		write: { label: words.message("configure"), gives: ["read", "choose"], atLeast: editor },
	},
});
export const FolderView = learn.view("folder");
export const LessonView = learn.view("lesson");
export const AtlasView = learn.view("atlas");
