import assert from "node:assert/strict";
import { it } from "node:test";
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import {
	appendEdits,
	type Draft,
	inspect,
	isDocument,
	localDay,
	publish,
	type Reader,
	suggestions,
	takeawayLimit,
} from "../vault-publish.ts";
import type { NoteDetail } from "../vendor/vault/contract.ts";

function note(thingId: string, space = "project", path = "Reading/Notes.md"): NoteDetail {
	return {
		id: `doc:${thingId}`,
		thingId,
		space,
		spaceName: space,
		workspaceId: space,
		path,
		title: "Notes",
		aliases: [],
		tags: [],
		description: "",
		noteType: "note",
		properties: {},
		content: "Private original [[do not copy]] 😃",
		pinned: false,
		createdAt: 1 as EpochMs,
		updatedAt: 1 as EpochMs,
		createdBy: "",
		updatedBy: "",
		outgoing: [],
		backlinks: [],
	};
}
const source = note("a");
function reader(...notes: NoteDetail[]): Reader {
	return {
		overview: async () => ({ spaces: ["session", "project"].map((id) => ({ id, name: id })), notes }),
		get: async (id) => {
			const found = notes.find((n) => n.id === id);
			assert.ok(found);
			return found;
		},
		resolve: async (_space, raw) => notes.find((n) => n.path === `${raw}.md`)?.id,
	};
}

const draft: Draft = {
	target: { kind: "concept", space: "session" },
	title: "Gravity",
	takeaway: "Attraction between masses.",
	sources: [source],
};
const none = { active: () => true, create: async () => assert.fail("no create") };

it("suggests the current route, not learner history or automatically included passages", () => {
	const lesson = {
		plan: ["A", "B", "Future"],
		cursor: 1,
		requires: [[], [0], [1]],
		passages: [{ entry: 1, topic: "B", text: "Chosen excerpt", source: "Private metadata" }],
		goal: "Private goal",
		history: [{ answer: "Private answer", feedback: "Private grade" }],
		basis: "Private diagnosis",
	};
	const choices = suggestions(lesson);
	assert.equal(choices[0].title, "B");
	assert.equal(choices[0].takeaway, "Builds on: A");
	assert.equal(choices.at(-1)?.takeaway, "Chosen excerpt");
	assert.doesNotMatch(JSON.stringify(choices), /Private|Future/);
});

it("review is read only; commit refreshes and creates exactly the reviewed note without an overwrite id", async () => {
	const api = reader(source);
	const preview = await inspect({ ...draft, sources: [source, source] }, api);
	assert.equal(preview.addition, "# Gravity\n\nAttraction between masses.\n\nSources: [[Reading/Notes]]\n");
	const writes: unknown[] = [];
	await publish(draft, preview, api, { active: () => true, create: async (input) => writes.push(input) });
	assert.deepEqual(writes, [
		{ space: "session", path: "Learn/Gravity.md", content: preview.addition, createOnly: true },
	]);
	await publish(draft, preview, api, { ...none, active: () => false });
	await assert.rejects(
		publish(draft, preview, reader(source, { ...note("b"), path: "LEARN/GRAVITY.md" }), none),
		/Already in project/,
	);
	await assert.rejects(publish({ ...draft, title: "Rerouted" }, preview, api, none), /destination changed/);
	await assert.rejects(inspect(draft, reader({ ...source, aliases: ["gravity"] })), /Already in/);
});

it("refuses ambiguous, unsafe, moved or mismatched links instead of redirecting", async () => {
	await assert.rejects(inspect(draft, reader(source, note("b", "session"))), /ambiguous/);
	await assert.rejects(inspect(draft, reader()), /source changed/);
	await assert.rejects(inspect(draft, { ...reader(source), resolve: async () => "doc:b" }), /ambiguous/);
	for (const path of ["x]] ![[secret.md", "a#heading.md", "../note.md", "a\nb.md", "<svg>.md"]) {
		const bad = { ...source, path };
		await assert.rejects(inspect({ ...draft, sources: [bad] }, reader(bad)), /unsafe/);
	}
});

it("keeps the approved passage literal, bounded and on one line", async () => {
	const review = await inspect(
		{ ...draft, title: "../A/../B", takeaway: "![[inline]]\n#tag <img src=x> [go](https://bad) \u202e" },
		reader(source),
	);
	assert.equal(review.path, "Learn/A B.md");
	assert.equal(review.addition.match(/\[\[/g)?.length, 1);
	assert.doesNotMatch(review.addition, /!?\[\[inline|<img|#tag|https:|Private|\u202e/);
	await assert.rejects(inspect({ ...draft, takeaway: "x".repeat(takeawayLimit + 1) }, reader()), /length/);
});

it("uses the chosen place and configured local daily path; never edits a child workspace or silently switches create to append", async () => {
	const day = localDay();
	assert.equal(localDay(new Date(2026, 1, 7, 23, 59)), "2026-02-07");
	const target = { kind: "daily" as const, day, folder: "/Journal/Daily/", space: "project" };
	const daily: Draft = { ...draft, sources: [], target };
	const path = `Journal/Daily/${day}.md`;
	const other = note("other", "session", path);
	const today = note("today", "project", path);
	const preview = await inspect(daily, reader(other));
	await assert.rejects(inspect({ ...daily, sources: [other] }, reader(other)), /shares this destination/);
	assert.equal(preview.path, path);
	assert.equal(preview.existing, undefined);
	assert.match(preview.addition, /type: daily/);
	assert.match(preview.addition, /^- Learned: Gravity/m);
	await assert.rejects(publish(daily, preview, reader(other, today), none), /destination changed/);
	const append = await inspect(daily, reader(other, today));
	assert.equal(append.existing?.id, today.id);
	assert.doesNotMatch(append.addition, /type: daily/);
	await assert.rejects(inspect({ ...daily, target: { ...target, folder: "../foo" } }, reader()), /folder/);
	await assert.rejects(inspect({ ...daily, target: { ...target, day: "2000-01-01" } }, reader()), /date changed/);
});

// Model the server's ordered, unique-old DocumentKind.edit preconditions.
function apply(content: string, { edits }: ReturnType<typeof appendEdits>) {
	for (const edit of edits) {
		const at = content.indexOf(edit.old);
		assert.ok(at >= 0 && content.indexOf(edit.old, at + 1) < 0, "not unique");
		content = content.slice(0, at) + edit.new + content.slice(at + edit.old.length);
	}
	return content;
}
it("appends only to the native document, without self-links, stale content, or a full-text rewrite", async () => {
	const redacted = { ...source, content: "excerpt only" };
	const append: Draft = { ...draft, target: { kind: "source", note: redacted } };
	const api = reader(source);
	const preview = await inspect(append, api);
	assert.equal(preview.addition, "\n\n- Learned: Gravity — Attraction between masses.\n");
	let content = source.content;
	await publish(append, preview, api, {
		...none,
		document: {
			read: async () => content,
			edit: async (input) => {
				assert.notEqual(input.edits[0].old, source.content);
				content = apply(content, input);
				assert.throws(() => apply(content, input), /not unique/);
			},
		},
	});
	assert.equal(content, source.content + preview.addition);
	await assert.rejects(inspect(append, reader({ ...source, content })), /already/);
	await assert.rejects(publish(append, preview, api, none), /permission/);
	await assert.rejects(
		publish(append, preview, reader({ ...source, content: "Other text" }), none),
		/destination changed/,
	);
	await assert.rejects(
		publish(append, preview, api, {
			...none,
			document: { read: async () => content, edit: async () => assert.fail("no overwrite") },
		}),
		/document changed/,
	);
});
it("fails closed on unavailable native IDs, empty or oversized notes and cancelled writes", async () => {
	assert.equal(isDocument({ ...source, thingId: undefined }), false);
	assert.equal(isDocument({ ...source, id: "thing:a" }), false);
	assert.throws(() => appendEdits("", "\n\nTest\n"), /safe append/);
	assert.throws(() => appendEdits("三".repeat(180000), "\n\nTest\n"), /512/);
	const append: Draft = { ...draft, target: { kind: "source", note: source } };
	const api = reader(source);
	const preview = await inspect(append, api);
	let active = true;
	await publish(append, preview, api, {
		...none,
		active: () => active,
		document: {
			read: async () => {
				active = false;
				return source.content;
			},
			edit: async () => assert.fail("cancelled"),
		},
	});
});
