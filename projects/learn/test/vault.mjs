import assert from "node:assert/strict";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { localDay } from "../vault-publish.ts";
import { VaultApi } from "../vendor/vault/contract.ts";
import { withStudyModel } from "./workspace.mjs";
export async function vaultFixture({ server, h, pi, person }) {
	const make = (workspace, name, markdown) =>
		server.host.root(
			async (c) =>
				makeThing(
					await c.get(Things, {}),
					DocumentKind,
					{
						workspace,
						name,
						input: { markdown },
						by: workspace === h.workspace ? { kind: "agent", session: h.session } : { kind: "person", person },
					},
					c,
				),
			ctx,
		);
	const markdown =
		"---\ntags: [handoff]\n---\n# Eviction notes\nA kiwi cache uses recency. See [[Policy]].\nKEEP_PRIVATE";
	const { thing } = await make(h.workspace, "Eviction notes", markdown);
	await make(h.workspace, "Policy", "# Policy\nUse the oldest eligible item.");
	await make(pi, "Global reference", "# Global reference\nA kiwi outside the project.");
	return { thing, markdown, workspace: h.workspace };
}

export async function checkVault({
	fixture,
	desk,
	review,
	cancelDraft,
	h,
	page,
	ownerPage,
	server,
	person,
	name,
	project,
}) {
	const title = (name) => desk.getByText(name, { exact: true }).first().click();
	await title("Learn from Vault");
	const input = desk.getByLabel("Search Vault", { exact: true });
	const search = async (q) => {
		await input.fill(q);
		await input.press("Enter");
	};
	await desk.getByText("Eviction notes", { exact: true }).first().waitFor();
	assert.equal(await desk.getByText("Global reference", { exact: true }).count(), 0);
	await desk.getByLabel("Search in", { exact: true }).selectOption(h.workspace);
	await search("kiwi");
	await desk.getByText("No notes found here.", { exact: true }).waitFor();
	await desk.getByLabel("Search in", { exact: true }).selectOption(project);
	await title("Study later");
	await desk.getByText("Matches · 1", { exact: true }).first().waitFor();
	await title("Read the guard");
	const captured = await desk.getByLabel("Vault note text").inputValue();
	assert.match(captured, /Inspect the cache guard/);
	assert.doesNotMatch(captured, /WORK ONLY|unfinished work/);
	await title("Close preview");
	await search("kiwi");
	await desk.getByText("Matches · 1", { exact: true }).first().waitFor();
	await desk.getByText("Eviction notes", { exact: true }).first().waitFor();
	if (process.env.LEARN_PREVIEW) await page.screenshot({ path: "dist/vault-results.png" });
	await title("Eviction notes");
	const preview = desk.getByLabel("Vault note text");
	assert.match(await preview.inputValue(), /KEEP_PRIVATE/);
	await preview.evaluate((el) => {
		el.focus();
		el.setSelectionRange(el.value.indexOf("A kiwi"), el.value.indexOf("See") - 1);
	});
	await title("Add highlighted text");
	const excerpt = desk.getByLabel("Excerpt from Eviction notes");
	assert.equal(await excerpt.inputValue(), "A kiwi cache uses recency.");
	await title("Review lesson draft");
	assert.match(await review.inputValue(), /Learn from Vault.*kiwi/s);
	assert.doesNotMatch(await review.inputValue(), /KEEP_PRIVATE/);
	assert.equal(await desk.getByText("Review lesson draft", { exact: true }).isDisabled(), true);
	if (process.env.LEARN_PREVIEW) await page.screenshot({ path: "dist/vault-lesson.png" });
	await cancelDraft.click();
	await title("Eviction notes");
	await desk
		.getByText(/Linked notes ·/)
		.first()
		.click();
	await title("Links to · Policy");
	await title("Add to study selection");
	await desk.getByLabel("What should the tutor do?").selectOption("connect");
	await title("Review lesson draft");
	assert.match(await review.inputValue(), /fit together.*kiwi.*oldest eligible/s);
	await cancelDraft.click();
	console.log(
		"Verified real Vault search across sessions, project scoping, selective excerpts, wikilinks and multi-note lesson drafts.",
	);
	await title("Vault → project map");
	assert.equal(await desk.getByLabel("Excerpt to send").inputValue(), "A kiwi cache uses recency.");
	await withStudyModel(
		{ h, server, ownerPage, person, name },
		JSON.stringify({ claims: [{ key: "c1", statement: "Recency determines which item to evict." }], chains: [] }),
		async () => {
			await title("Send excerpt for extraction");
			await title("Publish selected to map");
		},
	);
	await title("Check latest source");
	await desk
		.getByText(/Timestamp and cited excerpt match/)
		.first()
		.waitFor();
	await title("Open in Vault");
	assert.match(await preview.inputValue(), /KEEP_PRIVATE/);
	await title("Close preview");
	const readBack = async (space, path) =>
		ownerPage.root(async (c) => {
			const api = await c.get(VaultApi, { contentKinds: "" });
			const { notes } = await api.overview({ space, includeConnected: false, refresh: true }, c);
			const found = notes.filter((n) => n.space === space && n.path === path);
			assert.equal(found.length, 1, JSON.stringify(notes.map(({ space, path }) => ({ space, path }))));
			return api.getNote({ id: found[0].id }, c);
		}, ctx);
	await title("Save to Vault");
	const editor = desk
		.locator("details")
		.filter({ has: page.getByText("Save to Vault", { exact: true }) })
		.last();
	const destination = editor.getByLabel("Destination");
	const save = async (name, takeaway, confirm = "Create note") => {
		await editor.getByLabel("Title", { exact: true }).fill(name);
		await editor.getByLabel("Takeaway").fill(takeaway);
		await editor.getByText("Review", { exact: true }).click();
		await editor.getByText(confirm, { exact: true }).click();
		await editor.getByText(/^Saved to /).waitFor();
		await editor.getByText("New draft", { exact: true }).click();
	};
	await editor.getByLabel("Save in").selectOption(project);
	await save("Cache notes", "Check eligibility before evicting.");
	const concept = await readBack(project, "Learn/Cache notes.md");
	assert.match(concept.content, /Check eligibility.*\[\[Eviction notes\]\].*\[\[Policy\]\]/s);
	assert.doesNotMatch(concept.content, /KEEP_PRIVATE|kiwi/);
	assert.equal(concept.outgoing.filter((x) => x.resolved).length, 2);
	const path = `daily/${localDay()}.md`;
	await destination.selectOption("daily");
	await save("A lesson", "Think about eviction.");
	const first = await readBack(h.workspace, path);
	assert.match(first.content, /Think about eviction/);
	await destination.selectOption("daily");
	await save("Next steps", "Try a counterexample.", "Append to note");
	const updated = await readBack(h.workspace, path);
	assert.equal(updated.id, first.id);
	assert.ok(updated.content.startsWith(first.content));
	assert.match(updated.content, /Try a counterexample/);
	const option = destination.locator("option").filter({ hasText: "Policy" });
	await destination.selectOption(await option.getAttribute("value"));
	await save("Follow up", "Compare access patterns.", "Append to note");
	const amended = await readBack(fixture.workspace, "Policy.md");
	assert.match(amended.content, /oldest eligible item.*Compare access patterns.*\[\[Eviction notes\]\]/s);
	await title("Save to Vault");
	console.log("Verified project concept creation, resolved links, daily create/append and native source append.");
	// A shared draft is an editable snapshot, but should never be created from stale source text.
	await ownerPage.root(
		async (c) =>
			(await c.get(DocumentKind.contract, { workspace: fixture.workspace, thing: fixture.thing })).edit(
				{ edits: [{ old: "recency", new: "recent use" }] },
				c,
			),
		ctx,
	);
	await title("Review lesson draft");
	await desk.getByText(/A source changed or became unavailable/).waitFor();
	assert.equal(await review.isVisible(), false);
	await title("Clear selection");
	await title("Check latest source");
	await desk
		.getByText(/Evidence changed or moved/)
		.first()
		.waitFor();
	console.log(
		"Verified Vault excerpt extraction, reviewed map publication, reopening evidence and identifying edits.",
	);
	await title("Vault → project map");
	await desk.getByLabel("Search in", { exact: true }).selectOption("all");
	await search("kiwi");
	await desk.getByText("Matches · 2", { exact: true }).first().waitFor();
	await desk.getByText("Global reference", { exact: true }).first().waitFor();
	console.log("Verified Study later tag pickup, source-change rejection and explicit scope expansion.");
	await title("Learn from Vault");
}
