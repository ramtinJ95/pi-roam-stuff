import { callerKeyOf, defineFacet, sessionOf, Workspace } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { Gives, thingServer } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { Atlas, Destination, Folder, Lesson, OPTIONS, Snapshot, TutorTools } from "./contract.ts";
import { reviewDraft } from "./draft-review.ts";
import { bindingMatches, invalidate } from "./evidence.ts";
import { emptyGraph, merge, removeSource, retire, reverify } from "./graph.ts";
import { advance, type LessonState, learnerView, revise, start } from "./lesson.ts";
import { emptyMemory, type Memory, record } from "./memory.ts";
import { learn } from "./plugin.ts";
import { emptyRecall, parseRecall } from "./recall.ts";
import { createResearchService } from "./research-server.ts";
import { Learning, References } from "./retention.ts";
import { figureSize } from "./visual-image.ts";

function pack(value: unknown, revision = 0) {
	const json = JSON.stringify(value);
	if (new TextEncoder().encode(json).length > 8 * 1024 * 1024) throw new Error("Learn store full; start a fresh one.");
	return { json, revision };
}
const SavedFolder = learn.thingValue(Folder, "destination", { version: 1, schema: Destination, empty: {} });
const Record = learn.thingValue(Lesson, "record", { version: 1, schema: Snapshot, empty: pack(start()) });
function libraryFor(snapshot: ReturnType<typeof pack>, person: string, destination: string) {
	const byPerson: Record<string, ReturnType<typeof pack> & { destination?: string }> = JSON.parse(snapshot.json);
	const saved = byPerson[person];
	return saved?.destination === destination
		? { json: saved.json, revision: saved.revision }
		: pack(emptyRecall(), saved?.revision);
}
const MapData = learn.thingValue(Atlas, "map", { version: 1, schema: Snapshot, empty: pack(emptyGraph()) });
function logs(snapshot: { json: string }): Record<string, Memory> {
	return JSON.parse(snapshot.json);
}
const Switches = learn.thingValue(TutorTools, "switches", switchesValue(OPTIONS));
export default defineFacet((host) => {
	serveToolSwitches(host, TutorTools, OPTIONS, Switches);
	References.serve(host);
	Learning.serve(host);
	const research = createResearchService();
	thingServer(host, Folder, {
		values: [SavedFolder],
		making: async ({ thing, input }, ctx) => {
			await SavedFolder.start(thing, input, ctx);
		},
		implement: ({ thing, self }) => {
			const data = SavedFolder.at(self, thing);
			return {
				destination: () => data.value,
				choose: async (value, ctx) => {
					await data.update(() => value, ctx);
					return data.value.value;
				},
			};
		},
	});
	thingServer(host, Lesson, {
		values: [Record],
		deleted: References.deleted,
		making: async ({ thing, input }, ctx) => {
			if (input.enhanced) await Record.start(thing, pack({ ...start(), enhanced: true }), ctx);
		},
		implement: ({ thing, self, caller, workspace, granted }) => {
			const given = self.get(Gives, { workspace, callerKey: callerKeyOf(caller) }).answers;
			const authorized =
				granted.has("control") && caller.kind === "agent" && caller.session === sessionOf(workspace);
			function requireTutor() {
				if (!authorized || given.value[thing]?.depth !== 0) throw new Error("Use the session tutor.");
			}
			const data = Record.at(self, thing);
			const references = References.at(self, thing, caller);
			const visible = self.derive([data.value, given], ([value, answers]) =>
				authorized && answers[thing]?.depth === 0
					? value
					: pack(learnerView(JSON.parse(value.json)), value.revision),
			);
			function update(revision: number, apply: (s: LessonState) => LessonState) {
				return (old: ReturnType<typeof pack>) => {
					if (old.revision !== revision)
						throw new Error(`Stale lesson. Re-read the current prompt; revision is ${old.revision}`);
					return pack(apply(JSON.parse(old.json)), revision + 1);
				};
			}
			return {
				snapshot: () => visible,
				...research.methods(thing, caller),
				references: () =>
					self.derive([references.value], ([v]) =>
						caller.kind === "person" ? libraryFor(v, caller.person, workspace) : pack(emptyRecall()),
					),
				shareHistory: async ({ json, revision }, ctx) => {
					if (caller.kind !== "person" || given.value[thing]?.depth !== 0)
						throw new Error("Review your own history first.");
					const saved = pack(parseRecall(json), revision + 1);
					if (saved.json.length > 524288) throw new Error("Select fewer excerpts.");
					await references.update((old) => {
						if (libraryFor(old, caller.person, workspace).revision !== revision)
							throw new Error("History changed. Review it again.");
						const all = JSON.parse(old.json);
						all[caller.person] = { ...saved, destination: workspace };
						return pack(all, old.revision + 1);
					}, ctx);
					return saved.revision;
				},
				canStudy: async ({ person }, ctx) => {
					requireTutor();
					const personal = await ctx.get(Gives, { workspace, callerKey: callerKeyOf({ kind: "person", person }) });
					const answer = personal.answers.value[thing];
					return answer?.depth === 0 && answer.ticks.includes("write");
				},
				historyFor: async ({ person }) => {
					requireTutor();
					return libraryFor(references.value.value, person, workspace);
				},
				figure: async ({ source, data: image }, ctx) => {
					if (caller.kind !== "person") throw new Error("Choose a figure yourself.");
					const size = figureSize(image);
					let id = "";
					await data.update((old) => {
						const s: LessonState = JSON.parse(old.json);
						const figures = s.figures ?? [];
						if (
							!s.active ||
							figures.length >= 12 ||
							figures.reduce((n, f) => n + f.data.length, image.length) > 4000000
						)
							throw new Error("Start a fresh lesson to add more figures.");
						id = `figure-${figures.length + 1}`;
						return pack({ ...s, figures: [...figures, { id, source, data: image, ...size }] }, old.revision);
					}, ctx);
					return id;
				},
				holdAnswer: async ({ revision, entry, person, answer, selected }, ctx) => {
					requireTutor();
					await data.update(
						update(revision, (s) => {
							const q = s.pending;
							if (
								!s.active ||
								!q ||
								!(
									(s.phase === "teach" && ["quiz", "explain"].includes(q.kind)) ||
									(s.phase === "practice" && q.kind === "problem")
								) ||
								entry <= q.askedAt
							)
								throw new Error("Wait for a new answer.");
							return {
								...s,
								waitAt: entry,
								pending: { ...q, askedAt: entry, awaitingConfidence: { person, answer, selected } },
							};
						}),
						ctx,
					);
					return visible.value;
				},
				enhance: async ({ revision, enabled }, ctx) => {
					await data.update(
						update(revision, (s) => ({ ...s, enhanced: enabled, mapError: undefined })),
						ctx,
					);
					return data.value.value.revision;
				},
				aside: async ({ entry, at, question, answer, anchor }, ctx) => {
					requireTutor();
					await data.update((old) => {
						const s: LessonState = JSON.parse(old.json);
						if (!s.active || s.asides?.some((a) => a.entry === entry)) return old;
						const asides = [...(s.asides ?? []), { entry, at, question, answer, anchor }];
						return pack({ ...s, asides }, old.revision);
					}, ctx);
					return data.value.value.revision;
				},
				remember: async ({ entry, text, topic, source, queue, project }, ctx) => {
					requireTutor();
					await data.update((old) => {
						const s: LessonState = JSON.parse(old.json);
						if (!s.active || s.passages?.some((p) => p.entry === entry)) return old;
						const passages = [
							...(s.passages ?? []),
							{ entry, text, topic, source, project, queued: s.enhanced && queue },
						].sort((a, b) => a.entry - b.entry);
						return pack({ ...s, passages }, old.revision);
					}, ctx);
					return data.value.value.revision;
				},
				offer: async ({ entries, batch, error, quarantine }, ctx) => {
					requireTutor();
					await data.update((old) => {
						const s: LessonState = JSON.parse(old.json);
						if (
							!s.active ||
							!s.enhanced ||
							!entries.every((id) => s.passages?.some((p) => p.entry === id && p.queued))
						)
							return old;
						if (s.draft || new Set(entries).size !== entries.length) return old;
						if (
							batch &&
							s.passages?.some(
								(p) => entries.includes(p.entry) && p.project && p.project !== batch.binding?.project,
							)
						)
							return old;
						if ((batch && error) || (quarantine && !error)) throw new Error("Invalid extraction result.");
						if (error)
							return pack(
								{
									...s,
									mapError: error,
									passages: quarantine
										? s.passages?.map((p) => (entries.includes(p.entry) ? { ...p, queued: false, error } : p))
										: s.passages,
								},
								old.revision,
							);
						const passages = s.passages?.map((p) =>
							entries.includes(p.entry) ? { ...p, queued: false, error: undefined } : p,
						);
						return pack(
							{ ...s, passages, draft: batch, draftEntries: batch ? entries : undefined, mapError: undefined },
							old.revision,
						);
					}, ctx);
					return data.value.value.revision;
				},
				revise: async ({ revision, plan, requires }, ctx) => {
					await data.update(
						update(revision, (s) => revise(s, plan, requires)),
						ctx,
					);
					return data.value.value.revision;
				},
				clearDraft: async ({ revision, retry, entry }, ctx) => {
					if (retry && (caller.kind !== "person" || given.value[thing]?.depth !== 0))
						throw new Error("Retry in the lesson's own session.");
					const session = retry ? await ctx.get(Workspace, { workspace }) : undefined;
					await data.update(
						update(revision, (s) => reviewDraft(s, { retry, entry }, session?.info.value.parent ?? undefined)),
						ctx,
					);
					return data.value.value.revision;
				},
				toggle: async ({ revision }, ctx) => {
					await data.update(
						update(revision, (s) => ({ ...s, active: !s.active })),
						ctx,
					);
					return visible.value;
				},
				advance: async ({ step, entry, stamp, invalid, scope, project }, ctx) => {
					requireTutor();
					await data.update(
						update(step.revision, (s) => {
							if (s.waitAt !== undefined && entry <= s.waitAt)
								throw new Error("Wait for a new learner message.");
							if (invalid) return invalidate(s, step, entry);
							const next = advance(scope ? { ...s, scope } : s, step, entry);
							if (
								next.pending?.askedAt === entry ||
								next.proposedAt === entry ||
								["dismiss", "move_on", "conclude", "reveal"].includes(step.action)
							)
								next.waitAt = entry;
							const q = next.pending;
							if (q?.teaching && (step.action === "quiz" || step.action === "explain")) {
								const text = [
									q.teaching,
									...(q.lab ? [q.lab.title] : []),
									...(q.visual ? [q.visual.title, q.visual.description] : []),
									...(q.demo
										? [q.demo.title, ...q.demo.cases.map((v) => `${v.label}: ${v.steps.join(" → ")}`)]
										: []),
								].join("\n\n");
								const trace = next.history.findLast(
									(h) => h.trace && h.topic === q.topic && h.epoch === next.epoch,
								)?.trace;
								const cite =
									q.source ??
									(trace ? `${trace.hops.map((h) => h.at).join(", ")} @ ${trace.revision}` : "Teaching card");
								next.passages = [
									...(next.passages ?? []),
									{
										entry,
										text,
										topic: q.topic ?? next.goal,
										source: `${cite} · ${workspace} #${entry}`,
										project,
										queued: !!project && next.enhanced,
									},
								];
							}
							const latest = next.history.at(-1);
							if (stamp && latest?.resolvedAt === entry && latest.trace) latest.stamp = stamp;
							return next;
						}),
						ctx,
					);
					return visible.value;
				},
			};
		},
	});
	thingServer(host, Atlas, {
		values: [MapData],
		deleted: Learning.deleted,
		implement: ({ thing, self, caller, workspace }) => {
			const data = MapData.at(self, thing),
				learning = Learning.at(self, thing, caller);
			return {
				snapshot: () => data.value,
				progress: () =>
					self.derive([learning.value], ([v]) =>
						pack(caller.kind === "person" ? (logs(v)[caller.person] ?? null) : null),
					),
				track: async ({ enabled }, ctx) => {
					if (caller.kind !== "person") throw new Error("Choose your own practice settings");
					await learning.update((old) => {
						const all = logs(old);
						if (enabled) all[caller.person] ??= emptyMemory();
						else delete all[caller.person];
						return pack(all, old.revision + 1);
					}, ctx);
					return learning.value.value.revision;
				},
				recall: async ({ person }) => {
					if (caller.kind !== "agent") throw new Error("Session coach only.");
					return pack(logs(learning.value.value)[person] ?? null);
				},
				log: async ({ person, event }, ctx) => {
					if (caller.kind !== "agent") throw new Error("Session coach only.");
					await learning.update((old) => {
						const all = logs(old);
						if (!all[person]) return old;
						all[person] = record(all[person], event);
						return pack(all, old.revision + 1);
					}, ctx);
					return !!logs(learning.value.value)[person];
				},
				reverify: async ({ revision, id, source }, ctx) => {
					if (caller.kind !== "person") throw new Error("Review the evidence yourself.");
					await data.update((old) => {
						if (old.revision !== revision) throw new Error("Map changed; review and try again.");
						return pack(reverify(JSON.parse(old.json), id, source), old.revision + 1);
					}, ctx);
					return data.value.value.revision;
				},
				retire: async ({ revision, id, reason, replacement }, ctx) => {
					await data.update((old) => {
						if (old.revision !== revision) throw new Error("Map changed; review and try again.");
						return pack(retire(JSON.parse(old.json), id, reason, replacement), old.revision + 1);
					}, ctx);
					return data.value.value.revision;
				},
				removeSource: async ({ revision, source }, ctx) => {
					if (caller.kind !== "person") throw new Error("Review the source first.");
					await data.update((old) => {
						if (old.revision !== revision) throw new Error("Map changed. Review the source again.");
						return pack(removeSource(JSON.parse(old.json), source), old.revision + 1);
					}, ctx);
					return data.value.value.revision;
				},
				publish: async (batch, ctx) => {
					await data.update((old) => {
						if (!bindingMatches(batch, workspace, thing, old.revision))
							throw new Error("Map changed. Discard and re-extract for this map.");
						return pack(merge(JSON.parse(old.json), batch), old.revision + 1);
					}, ctx);
					return data.value.value.revision;
				},
			};
		},
	});
});
