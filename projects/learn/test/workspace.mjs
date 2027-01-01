import assert from "node:assert/strict";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { callerKey, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import { testModelProvider } from "@earendil-works/pi-roam/v1/testing";

import { HeldThings } from "@earendil-works/pi-roam/v1/worker/harness";
import { Lesson, Studio } from "../contract.ts";

const button = (root, name) => root.getByRole("button", { name, exact: true }).first();
const title = (root, name) => root.getByText(name, { exact: true }).first().click();

export async function workspaceTools({
	page,
	desk,
	h,
	run,
	review,
	cancelDraft,
	browser,
	tutor,
	workspace,
	server,
	ownerPage,
	person,
	name,
}) {
	const paper = await browser.newPage();
	let buffer;
	try {
		await paper.setContent(
			"<style>@page{size:600px 400px;margin:10px}</style><h1>Cache capacity</h1><p>Capacity bounds the number of entries.</p>",
		);
		buffer = await paper.pdf({ preferCSSPageSize: true });
	} finally {
		await paper.close();
	}
	const lesson = (await h.host.registry(HeldThings, ctx)).value.things.get(Lesson.name)[0].thing;
	const note = "The example page supports a fixed limit.";
	await withStudyModel({ h, server, ownerPage, person, name }, note, async () => {
		const response = await ownerPage.root(
			async (c) =>
				(await c.get(Studio, { session: h.session })).synthesize(
					{ lesson, query: "Limit?", evidence: "https://example.org/ The limit is fixed." },
					c,
				),
			ctx,
		);
		assert.equal(response, note);
	});
	console.log("Verified background synthesis of fixture evidence.");
	const file = { name: "capacity.pdf", mimeType: "application/pdf", buffer };
	const tools = desk.getByText(/Study tools ·/).first();
	await tools.click();
	await title(desk, "Lesson history");
	await desk.getByLabel("Prior session").selectOption(workspace);
	await desk.getByLabel("Answer #1", { exact: true }).check();
	await title(desk, "Share selected (1)");
	await desk.getByLabel("Search shared history").fill("cache");
	const saved = await run({ query: "cache" }, "Recall my prior cache reasoning.", "history");
	assert.match(saved, /guard runs first/);
	await title(desk, "Revoke all");
	await desk.getByLabel("Search shared history").waitFor({ state: "hidden" });
	assert.doesNotMatch(await run({ query: "cache" }, "Look again.", "history"), /guard runs first/);
	await title(desk, "Lesson history");
	await title(desk, "Research");
	await desk.getByLabel("Research source").selectOption("wikipedia");
	await desk.getByLabel("Wikipedia query").fill("Caching");
	assert.equal(await button(desk, "Look up").isDisabled(), true);
	await title(desk, "Research");
	console.log("Verified private prior-lesson selection, tutor retrieval, revocation and research consent.");
	await title(desk, "Add figure");
	await desk.getByLabel("Choose image or PDF").setInputFiles(file);
	await title(desk, "Preview snapshot");
	const dims = await desk.getByAltText("JPEG snapshot to share").evaluate(async (el) => {
		await el.decode();
		return { width: el.naturalWidth, height: el.naturalHeight };
	});
	await title(desk, "Share snapshot");
	await button(desk, "Ask about figure").waitFor();
	const info = await run({ id: "figure-1" }, "Read the shared figure.", "figure");
	assert.match(info, /capacity.pdf/);
	const parts = tutor
		.messages()
		.filter((m) => m.role === "toolResult")
		.at(-1).content;
	assert.ok(parts.some((p) => p.type === "image" && p.mimeType === "image/jpeg"));
	assert.doesNotMatch(tutor.sections().get("learn"), /data:image/);
	await tools.click();
	console.log("Verified local PDF rendering, reviewed JPEG, image tool and prompt redaction.");
	await title(desk, "Project map · Sandbox");
	await title(desk, "Source library & practice");
	await desk.getByLabel("Choose files", { exact: true }).setInputFiles(file);
	await page.waitForFunction(() =>
		Array.from(document.querySelectorAll("textarea")).some((t) => t.value.includes("Capacity bounds")),
	);
	// Browser RPCs use the server's real worker, not h.respond's in-process worker.
	await withStudyModel(
		{ h, server, ownerPage, person, name },
		JSON.stringify({ claims: [{ key: "c1", statement: "Capacity bounds the entry count." }], chains: [] }),
		async () => {
			await title(desk, "Send passage for extraction");
			await title(desk, "Publish selected to map");
		},
	);
	const filter = desk.getByLabel("Filter by source");
	await filter.locator("option").filter({ hasText: "capacity.pdf" }).first().waitFor({ state: "attached" });
	await filter.selectOption({
		label: await filter.locator("option").filter({ hasText: "capacity.pdf" }).first().innerText(),
	});
	await title(desk, "Select all matches");
	await title(desk, "Draft practice on 1 selected");
	assert.match(await review.inputValue(), /propositions only: n_4/);
	await cancelDraft.click();
	await title(desk, "Remove source");
	await title(desk, "Confirm removal");
	await filter.locator("option").filter({ hasText: "capacity.pdf" }).waitFor({ state: "detached" });
	await title(desk, "Source library & practice");
	await title(desk, "Project map · Sandbox");
	console.log(
		"Verified PDF text import, background extraction, reviewed publication, scoped practice draft and source removal.",
	);
	return {
		...dims,
		title: "Capacity limit",
		description: "The title identifies the capacity constraint.",
		figure: "figure-1",
		marks: [
			{ kind: "label", x: 320, y: 320, text: "Entries" },
			{ kind: "arrow", x: 240, y: 305, x2: 110, y2: 142 },
		],
	};
}
export async function workspaceLab({ page, desk, visual, ...fixture }) {
	const lab = desk.locator("[data-learn-lab]").first();
	const run = button(lab, "Run");
	await run.click();
	const hits = lab.locator("dd").last();
	assert.equal(await hits.innerText(), "2");
	await lab.getByLabel("Policy").selectOption("FIFO");
	await run.click();
	assert.equal(await hits.innerText(), "1");
	await title(desk, "Pin demo");
	assert.equal(await hits.innerText(), "1");
	await lab.getByLabel("Requests").fill("A B A A A");
	await run.click();
	assert.equal(await hits.innerText(), "3");
	if (process.env.LEARN_PREVIEW) await page.screenshot({ path: "dist/pinned.png" });
	await title(desk, "Outline");
	await desk.getByLabel("Outline type").selectOption("Demo");
	await desk.getByLabel("Filter outline").fill("Which request");
	await desk
		.getByRole("region", { name: "Session outline" })
		.getByRole("button", { name: /Which request/ })
		.click();
	await title(desk, "Unpin demo");
	assert.equal(await hits.innerText(), "3");
	await title(desk, "Original only");
	assert.equal(await desk.locator("svg[aria-label='Capacity limit'] text").count(), 0);
	await title(desk, "Original only");
	await desk.locator("svg[aria-label='Capacity limit'] text").first().waitFor();
	const replacement = { ...visual, title: "Revised drawing" };
	await withStudyModel(fixture, JSON.stringify({ note: "Readable labels.", replacement }), async () => {
		await title(desk, "Check drawing with model");
		await desk.getByText("Readable labels.", { exact: true }).waitFor();
		await desk.locator("svg[aria-label='Revised drawing']").first().waitFor();
		await title(desk, "Close review");
	});
	console.log("Verified rendered diagram sent to scripted vision provider and revision preview.");
	if (process.env.LEARN_PREVIEW) await page.screenshot({ path: "dist/lab.png" });
	console.log(
		"Verified arbitrary cache inputs, LRU/FIFO, pin and outline jump without losing state, and original/annotated toggle.",
	);
}

export async function withStudyModel({ h, server, ownerPage, person, name }, answer, run) {
	const provider = await testModelProvider(
		server,
		{ workspace: h.workspace, by: { kind: "person", person, name }, name: "Study fixture", script: [answer] },
		ctx,
	);
	const id = await server.host.root(
		async (c) =>
			(await c.get(SessionAccess, { session: h.session, callerKey: callerKey({ kind: "person", person, name }) }))
				.answer.value.agentThing,
		ctx,
	);
	const setModel = async (model) =>
		ownerPage.root(async (c) => {
			const ref = await c.get(AgentKind.contract, { workspace: h.workspace, thing: id });
			const original = ref.model.value;
			await ref.setModel({ model }, c);
			return original;
		}, ctx);
	const original = await setModel({ provider, model: "faux-1", thinking: "off" });

	try {
		await run();
	} finally {
		await setModel(original);
	}
}
