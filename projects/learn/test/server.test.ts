import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, sessionOf, withTicks } from "@earendil-works/pi-roam/v1";
import { ids, kindServer } from "@earendil-works/pi-roam/v1/testing";
import { Lesson } from "../contract.ts";
import { learn } from "../plugin.ts";
import server from "../server.ts";

const root = fileURLToPath(new URL("../dist/learn/", import.meta.url));
it("a late evaluation cannot overwrite a pause; saved state survives reload", async () => {
	const k = await kindServer({ name: learn.name, root, server }, Lesson, context);
	try {
		const where = await k.workspace(ids.session("other"));
		const person = { kind: "worker" as const, session: sessionOf(where) };
		await k.role(where, where, { kind: "agent", session: person.session }, "editor");
		const id = await k.thingIn(where);
		await k.holding(person, where, id, async (ref, ctx) => {
			const a = withTicks(ref, "control"),
				b = withTicks(ref, "write");
			assert.ok(a && b);
			await b.advance(
				{ entry: 1, step: { revision: 0, action: "probe", question: "Does this branch commit?" } },
				ctx,
			);
			await a.toggle({ revision: 1 }, ctx);
			await assert.rejects(b.advance({ entry: 2, step: { revision: 1, action: "dismiss" } }, ctx));
		});
		await k.reload();
		await k.holding(person, where, id, async (ref) => {
			const snap = withTicks(ref, "read")?.snapshot.value;
			assert.ok(snap);
			assert.equal(snap.revision, 2);
			const state = JSON.parse(snap.json);
			assert.equal(state.active, false);
			assert.equal(state.pending.question, "Does this branch commit?");
		});
	} finally {
		await k.close();
	}
});
it("queued passages survive a restart, a later step and multiple drafts without changing the open revision", async () => {
	const k = await kindServer({ name: learn.name, root, server }, Lesson, context);
	try {
		const where = await k.workspace(ids.session("other"));
		const person = { kind: "worker" as const, session: sessionOf(where) };
		await k.role(where, where, { kind: "agent", session: person.session }, "editor");
		const id = await k.thingIn(where);
		await k.holding(person, where, id, async (ref, ctx) => {
			const a = withTicks(ref, "control");
			assert.ok(a);
			const b = withTicks(ref, "write");
			assert.ok(b);
			await a.enhance({ revision: 0, enabled: true }, ctx);
			for (const entry of [17, 18, 17, 19])
				await b.remember({ entry, text: "Explanation", topic: "Guard", source: "file:1 @ demo", queue: true }, ctx);
			await b.advance({ step: { revision: 1, action: "probe", question: "Why?" }, entry: 20 }, ctx);
		});
		await k.reload();
		await k.holding(person, where, id, async (ref, ctx) => {
			const a = withTicks(ref, "control");
			assert.ok(a);
			const b = withTicks(ref, "write");
			assert.ok(b);
			const state = () => JSON.parse(a.snapshot.value.json);
			assert.equal(state().passages.length, 3);
			await b.offer({ entries: [17], error: "retry" }, ctx);
			assert.equal(state().passages[0].queued, true);
			await b.offer({ entries: [19], error: "invalid claim", quarantine: true }, ctx);
			assert.equal(state().passages[2].queued, false);
			assert.equal(state().passages[2].text, "Explanation");
			for (const entry of [17, 17, 18])
				await b.offer(
					{
						entries: [entry],
						batch: { claims: [{ key: "c1", statement: String(entry), source: "demo" }], chains: [] },
					},
					ctx,
				);
			assert.equal(a.snapshot.value.revision, 2);
			assert.equal(state().draft.claims[0].statement, "17");
			assert.equal(state().passages[1].queued, true);
			await a.clearDraft({ revision: 2 }, ctx);
			assert.equal(state().draft, undefined);
			await b.offer(
				{
					entries: [18],
					batch: {
						binding: { project: "project", map: "map", revision: 2 },
						claims: [{ key: "c1", statement: "18", source: "demo" }],
						chains: [],
					},
				},
				ctx,
			);
			assert.equal(state().draft.binding.revision, 2);
			assert.equal(state().passages[1].queued, false);
			assert.equal(state().draft.claims[0].statement, "18");
			assert.equal(state().pending.question, "Why?");
		});
	} finally {
		await k.close();
	}
});

it("people cannot pose, grade, impersonate the side tutor or supply extracted claims", async () => {
	const k = await kindServer({ name: learn.name, root, server }, Lesson, context);
	try {
		const ann = await k.person("Ann"),
			id = await k.thingIn(k.pi);
		await k.holding(ann, k.pi, id, async (ref, ctx) => {
			const b = withTicks(ref, "write");
			assert.ok(b);
			for (const call of [
				() => b.advance({ entry: 1, step: { revision: 0, action: "probe", question: "?" } }, ctx),
				() => b.aside({ entry: 2, at: 1, question: "?", answer: "!" }, ctx),
				() => b.offer({ entries: [1] }, ctx),
				() => b.remember({ entry: 1, text: "Fake", topic: "x", source: "y", queue: true }, ctx),
				() => b.holdAnswer({ revision: 0, entry: 1, person: ann.person, answer: "Fake" }, ctx),
			])
				await assert.rejects(call);
			assert.equal(b.snapshot.value.revision, 0);
		});
	} finally {
		await k.close();
	}
});

it("a persisted pause rejects same-entry follow-ups even after dismiss and restart", async () => {
	const k = await kindServer({ name: learn.name, root, server }, Lesson, context);
	try {
		const where = await k.workspace(ids.session("other"));
		const session = sessionOf(where);
		const id = await k.thingIn(where);
		await k.role(where, where, { kind: "agent", session }, "editor");
		const tutor = { kind: "worker" as const, session };
		await k.holding(tutor, where, id, async (ref, ctx) => {
			const b = withTicks(ref, "write");
			assert.ok(b);
			await b.advance(
				{ entry: 20, step: { revision: 0, action: "probe", question: "Does the guard return?" } },
				ctx,
			);
			await b.advance({ entry: 24, step: { revision: 1, action: "dismiss" } }, ctx);
		});
		await k.reload();
		await k.holding(tutor, where, id, async (ref, ctx) => {
			const b = withTicks(ref, "write");
			assert.ok(b);
			const step = { revision: 2, action: "probe" as const, question: "Which branch?" };
			await assert.rejects(b.advance({ entry: 24, step }, ctx), /new learner/);
			await b.advance({ entry: 29, step }, ctx);
			assert.equal(JSON.parse(b.snapshot.value.json).pending.question, "Which branch?");
		});
	} finally {
		await k.close();
	}
});
it("tutor privileges require a local lesson, and history consent does not follow a moved lesson", async () => {
	const k = await kindServer({ name: learn.name, root, server }, Lesson, context);
	try {
		const a = await k.workspace(ids.session("first"));
		const b = await k.workspace(ids.session("second"));
		const alice = await k.person("Alice", a);
		const caller = { kind: "agent" as const, session: sessionOf(a) };
		const worker = { kind: "worker" as const, session: caller.session };
		const thing = await k.thingIn(a);

		await k.role(a, a, caller, "editor");
		await k.role(b, b, { kind: "agent", session: sessionOf(b) }, "editor");
		const history = {
			project: "p",
			sources: [
				{
					lesson: "other",
					title: "X",
					entries: [{ kind: "Answer", item: 1, question: "Why?", answer: "ORIGINAL_ANSWER" }],
				},
			],
		};
		await k.holding(alice, a, thing, async (ref, ctx) => {
			await withTicks(ref, "write")!.shareHistory({ json: JSON.stringify(history), revision: 0 }, ctx);
		});
		const request = { person: alice.person };
		await k.holding(worker, a, thing, async (ref, ctx) => {
			const write = withTicks(ref, "write")!;
			assert.ok(await write.canStudy(request, ctx));
			assert.match((await write.historyFor(request, ctx)).json, /ORIGINAL_ANSWER/);
			await write.advance(
				{
					entry: 1,
					step: {
						revision: 0,
						action: "probe",
						question: "?",
						solution: "MARKING_KEY",
						options: ["a", "b"],
						correct: 1,
					},
				},
				ctx,
			);
			assert.match(write.snapshot.value.json, /MARKING_KEY/);
		});
		await k.role(a, thing, { kind: "person", person: alice.person }, "viewer");
		await k.holding(worker, a, thing, async (ref, ctx) =>
			assert.equal(await withTicks(ref, "write")!.canStudy(request, ctx), false),
		);
		await k.things.move({ from: a, workspace: k.pi, thing }, context);
		await k.role(k.pi, thing, caller, "editor");
		await k.holding(worker, a, thing, async (ref, ctx) => {
			const write = withTicks(ref, "write");
			assert.ok(write);
			assert.doesNotMatch(write.snapshot.value.json, /MARKING_KEY/);
			await assert.rejects(write.historyFor(request, ctx));
			await assert.rejects(write.advance({ entry: 2, step: { revision: 1, action: "dismiss" } }, ctx));
		});
		await k.things.move({ from: k.pi, workspace: b, thing }, context);
		await k.holding({ kind: "worker", session: sessionOf(b) }, b, thing, async (ref, ctx) => {
			assert.doesNotMatch((await withTicks(ref, "write")!.historyFor(request, ctx)).json, /ORIGINAL_ANSWER/);
		});
	} finally {
		await k.close();
	}
});
