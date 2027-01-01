import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, sessionOf, withTicks } from "@earendil-works/pi-roam/v1";
import { ids, kindServer } from "@earendil-works/pi-roam/v1/testing";
import { Lesson } from "../contract.ts";
import { draftStatus, reviewDraft } from "../draft-review.ts";
import { bindingMatches } from "../evidence.ts";
import { extractionHook } from "../extraction.ts";
import { emptyGraph } from "../graph.ts";
import { type LessonState, start } from "../lesson.ts";
import { learn } from "../plugin.ts";
import server from "../server.ts";

const root = fileURLToPath(new URL("../dist/learn/", import.meta.url));
const batch = (project: string, revision: number) => ({
	binding: { project, map: "map", revision },
	claims: [{ key: "n_1", statement: "A implies B", source: "card" }],
	chains: [],
});
const passage = (entry: number, project: string) => ({
	entry,
	text: "The original teaching",
	topic: "Guard",
	source: "card",
	project,
});

test("retry uses persisted origins, not claim labels, and never modifies a manual or subsequent draft", () => {
	const draft = batch("p", 4);
	const s = {
		...start(),
		enhanced: true,
		draft,
		drafts: [batch("p", 6), batch("p", 7)],
		draftEntries: [3, 5],
		passages: [passage(3, "p"), passage(4, "p"), passage(5, "p")],
	};
	assert.deepEqual(
		draftStatus(s, "p", "map", 5).origins?.map((p) => p.entry),
		[3, 5],
	);
	const retried = reviewDraft(s, { retry: true }, "p");
	assert.deepEqual(
		retried.passages?.filter((p) => p.queued).map((p) => p.entry),
		[3, 5],
	);
	assert.equal(retried.draftEntries, undefined);
	assert.equal(retried.draft, s.drafts[0]);
	assert.deepEqual(retried.drafts, s.drafts.slice(1));
	assert.throws(() => reviewDraft(retried, { retry: true }, "p"));
	assert.equal(reviewDraft(retried, {}).draft, s.drafts[1]);
	assert.deepEqual(reviewDraft(s, {}).passages, s.passages);
	assert.equal(draft.binding.revision, 4);
	assert.throws(() => reviewDraft(s, { retry: true }, "other"));
	for (const change of [
		{ draftEntries: undefined },
		{ draftEntries: [3, 3] },
		{ draftEntries: [3, 8] },
		{ draft: undefined },
		{ draft: batch("other", 4) },
		{ enhanced: false },
		{ active: false },
		{ passages: [...s.passages, passage(3, "p")] },
		{ passages: [passage(3, "other"), passage(5, "p")] },
		{ passages: [passage(3, "p"), { ...passage(5, "p"), queued: true }] },
	])
		assert.throws(() => reviewDraft({ ...s, ...change }, { retry: true }, "p"));
});

test("review distinguishes map revisions, project moves, queued work and skipped passages", () => {
	const skipped = { ...passage(3, "p"), error: "Skipped #3" };
	const s = {
		...start(),
		enhanced: true,
		draft: batch("p", 4),
		draftEntries: [1],
		mapError: skipped.error,
		passages: [
			passage(1, "p"),
			{ ...passage(2, "p"), queued: true },
			skipped,
			{ ...passage(4, "other"), queued: true },
			{ ...passage(5, "other"), error: "Skipped #5" },
		],
	};
	const local = draftStatus(s, "p", "map", 4);
	assert.equal(local.stale, false);
	assert.deepEqual(local.skipped, [skipped]);
	assert.equal(local.queued, 1);
	assert.equal(local.other, 2);
	assert.equal(draftStatus(s, "p", "map", 5).stale, true);
	assert.equal(draftStatus(s, "p", "replacement", 4).stale, true);
	assert.equal(draftStatus(s, "p").stale, true);
	const moved = draftStatus(s, "other", "map", 4);
	assert.equal(moved.stale, true);
	assert.equal(moved.moved, true);
	assert.equal(moved.origins, undefined);
	assert.deepEqual(
		moved.skipped.map((p) => p.entry),
		[5],
	);
	const retry = reviewDraft(s, { retry: true, entry: 3 }, "p");
	assert.equal(retry.mapError, undefined);
	assert.deepEqual(draftStatus(retry, "p").skipped, []);
	assert.equal(draftStatus(retry, "p").queued, 2);
	assert.equal(retry.draft, s.draft);
});

test("a move during model lookup leaves the retry queued without sending the teaching", async () => {
	let project = "p";
	const queue = [passage(1, project)];
	let calls = 0;
	const unexpected = async () => {
		calls++;
		throw new Error("Stale extraction");
	};
	const { handlers } = extractionHook({
		main: () => "1",
		capture: unexpected,
		enabled: () => true,
		queue: () => queue,
		graph: emptyGraph,
		binding: () => ({ project }),
		offer: unexpected,
		error: unexpected,
	});
	const { onRunEnd } = handlers as { onRunEnd: (end: object, api: object, ctx: object) => Promise<void> };
	await onRunEnd(
		{ kind: "answered", first: 2, last: 3 },
		{
			conversationId: 1,
			entries: async () => ({ items: [] }),
			snapshot: async () => {
				project = "other";
				return { model: { provider: "account", modelId: "test" } };
			},
			models: { getModel: () => ({}), completeSimple: unexpected },
		},
		{},
	);
	assert.equal(calls, 0);
	assert.deepEqual(queue, [passage(1, "p")]);
});

test("editor recovers a skipped journal entry and stale draft across restart, without losing either", async () => {
	const k = await kindServer({ name: learn.name, root, server }, Lesson, context);
	try {
		const where = await k.workspace(ids.session("other"));
		const tutor = { kind: "worker" as const, session: sessionOf(where) };
		await k.role(where, where, { kind: "agent", session: tutor.session }, "editor");
		const editor = await k.person("Editor", where);
		const id = await k.thingIn(where);
		const project = k.pi; // The test session's parent.
		await k.holding(tutor, where, id, async (ref, ctx) => {
			const control = withTicks(ref, "control");
			const write = withTicks(ref, "write");
			assert.ok(control && write);
			await control.enhance({ revision: 0, enabled: true }, ctx);
			for (const entry of [1, 2, 3, 4])
				await write.remember({ ...passage(entry, entry === 4 ? "other" : project), queue: true }, ctx);
			await write.offer({ entries: [1], error: "Skipped", quarantine: true }, ctx);
			await write.offer({ entries: [4], error: "Other", quarantine: true }, ctx);
			await write.offer({ entries: [2], batch: batch("other", 1) }, ctx);
			await write.offer({ entries: [2, 2], batch: batch(project, 1) }, ctx);
			assert.equal(JSON.parse(control.snapshot.value.json).draft, undefined);
			await write.offer({ entries: [2], batch: batch(project, 1) }, ctx);
			await write.offer({ entries: [3], batch: batch(project, 1) }, ctx);
			assert.equal(control.snapshot.value.revision, 1);
			await assert.rejects(control.clearDraft({ revision: 1, retry: true }, ctx));
		});
		await k.reload();
		await k.holding(editor, where, id, async (ref, ctx) => {
			const control = withTicks(ref, "control");
			assert.ok(control);
			const state = (): LessonState => JSON.parse(control.snapshot.value.json);
			assert.deepEqual(state().draftEntries, [2]);
			const stale = state().draft;
			assert.ok(stale && !bindingMatches(stale, project, "map", 2));
			for (const entry of [2, 3, 4, 99])
				await assert.rejects(control.clearDraft({ revision: 1, retry: true, entry }, ctx));
			await assert.rejects(control.clearDraft({ revision: 1, entry: 1 }, ctx));
			await control.clearDraft({ revision: 1, retry: true, entry: 1 }, ctx);
			assert.deepEqual(state().draft, stale);
			assert.deepEqual(state().draftEntries, [2]);
			assert.deepEqual(state().passages?.[0], { ...passage(1, project), queued: true });
			await assert.rejects(control.clearDraft({ revision: 2, retry: true, entry: 1 }, ctx));
			await assert.rejects(control.clearDraft({ revision: 1, retry: true }, ctx));
			await control.clearDraft({ revision: 2, retry: true }, ctx);
			assert.equal(state().draft, undefined);
			assert.equal(state().draftEntries, undefined);
			assert.deepEqual(
				state()
					.passages?.filter((p) => p.queued)
					.map((p) => p.entry),
				[1, 2, 3],
			);
			assert.equal(state().passages?.[3].error, "Other");
			await assert.rejects(control.clearDraft({ revision: 3, retry: true }, ctx));
		});
		await k.holding(tutor, where, id, async (ref, ctx) => {
			const write = withTicks(ref, "write");
			assert.ok(write);
			await write.offer({ entries: [1] }, ctx);
			await write.offer({ entries: [2], batch: batch(project, 2) }, ctx);
		});
		await k.holding(editor, where, id, async (ref, ctx) => {
			const control = withTicks(ref, "control");
			assert.ok(control);
			const state = (): LessonState => JSON.parse(control.snapshot.value.json);
			assert.deepEqual(state().draft, batch(project, 2));
			await control.clearDraft({ revision: 3 }, ctx);
			assert.equal(state().draftEntries, undefined);
			assert.deepEqual(
				state()
					.passages?.filter((p) => p.queued)
					.map((p) => p.entry),
				[3],
			);
		});
	} finally {
		await k.close();
	}
});
