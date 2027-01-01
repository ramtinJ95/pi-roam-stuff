// Run the installed facets under the real host CSP, in a private Pi with a scripted agent.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, SIGN_IN_STORAGE, until, Workspace } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import {
	builtInPlugin,
	owner,
	TEST_MODEL_PROVIDER,
	targetPath,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { HeldThings } from "@earendil-works/pi-roam/v1/worker/harness";
import { chromium } from "playwright-core";
import { Lesson } from "../contract.ts";
import { cacheLab } from "../lab-example.ts";
import { connect } from "./conversation.mjs";
import { checkVault, vaultFixture } from "./vault.mjs";
import { workspaceLab, workspaceTools } from "./workspace.mjs";

const sandbox = await mkdtemp(fileURLToPath(new URL("../dist/smoke-", import.meta.url)));
const root = fileURLToPath(new URL("../dist/learn/", import.meta.url));
const vault = process.env.LEARN_VAULT;
const server = await testServer(
	{ plugins: [root, TEST_MODEL_PROVIDER, ...(vault ? [vault] : [])], idleMs: 60000 },
	context,
);
let browser, h, page;
try {
	const device = await server.host.root(async (ctx) => {
		const one = await ctx.get(OneThing, { kind: ThisDevice.name });
		return until(one.thing, (id) => id !== "", within("device", ctx));
	}, context);
	await writeFile(
		`${sandbox}/cache.ts`,
		"export function read(hit, expired) {\n // guard\n if(hit&&!expired)return hit;\n}",
	);
	h = await testHarness(
		server,
		{
			plugins: [root, builtInPlugin("environments"), builtInPlugin("tools")],
			settings: "agent thing",
			location: { machine: device, folder: sandbox },
		},
		context,
	);
	const call = (name, args) =>
		fauxAssistantMessage([fauxToolCall(`ramtin__learn__lesson__${name}`, args)], { stopReason: "toolUse" });
	const run = async (args, message = "Teach me to trace a request.", tool) => {
		h.respond([call(tool ?? (await tutor.phase()), args), fauxAssistantMessage([fauxText("Done.")])]);
		assert.equal((await tutor.ask(message, context)).status, "done");
		return tutor.results().at(-1).text;
	};
	const { person, name } = await owner(server, context);
	let tutor;
	const enter = async () => {
		const holding = await h.host.registry(HeldThings, context);
		const lesson = holding.value.things.get(Lesson.name)[0].thing;
		tutor = await connect(h, lesson, person, name);
	};
	const { token, pi } = await server.host.root(
		async (ctx) => ({
			token: (
				await (
					await ctx.get(SignIns, {})
				).issue({ person, name, provider: "test", subject: person, label: "Private test", kind: "browser" }, ctx)
			).token,
			pi: await (await ctx.get(Things, {})).pi({}, ctx),
		}),
		context,
	);
	const { workspace: project } = await server.host.root(
		async (ctx) =>
			makeWorkspace(
				await ctx.get(Things, {}),
				Project,
				{ workspace: pi, by: { kind: "person", person }, name: "Sandbox", input: { folder: sandbox } },
				ctx,
			),
		context,
	);
	const ownerPage = await server.client({ kind: "person", person, name }, context);
	await ownerPage.root(
		async (ctx) =>
			(await ctx.get(Workspace, { workspace: pi })).moveWorkspace({ workspace: h.workspace, to: project }, ctx),
		context,
	);
	const origin = `http://127.0.0.1:${server.port}`;
	browser = await chromium.launch({
		executablePath: process.env.CHROMIUM_BIN || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	});
	page = await browser.newPage({
		colorScheme: "dark",
		viewport: { width: 1560, height: 960 },
		serviceWorkers: "block",
	});
	page.setDefaultTimeout(6500);
	const errors = [];
	page.on("pageerror", (e) => {
		console.error(e.stack?.slice(0, 800));
		errors.push(e.message);
	});
	page.on("response", (r) => {
		if (r.status() >= 400) errors.push(`${r.status()} ${new URL(r.url()).pathname}`);
	});
	page.on("console", (m) => {
		if (m.type() === "error" && !m.text().includes("unload is not allowed")) console.error(m.text().slice(0, 160));
	});
	await page.addInitScript(
		([key, value, site]) => {
			if (location.origin === site) localStorage.setItem(key, value);
		},
		[SIGN_IN_STORAGE, token, origin],
	);
	const workspace = h.workspace;
	const fixture = vault ? await vaultFixture({ server, h, person, pi }) : undefined;
	await page.goto(origin + targetPath([pi, project, workspace], { kind: "workspace", workspace }));
	const toggle = page.getByRole("button", { name: "Learning mode", exact: true }).first();
	const setup = page.getByRole("group", { name: "Learning folder setup" });
	await page
		.locator('[aria-label="Learning mode"]')
		.first()
		.or(page.getByText("1 plugin failed").first())
		.first()
		.waitFor();
	if (await page.getByText("1 plugin failed").count())
		console.log(
			"LOAD",
			JSON.stringify(server.plugins.value).match(/.{0,60}(lines|ramtin.learn).{0,800}/g),
			server.pageErrors,
		);
	await toggle.click();
	await setup.waitFor();

	await setup.getByText("Cancel", { exact: true }).click();
	await setup.waitFor({ state: "hidden" });
	await toggle.click();
	if (process.env.LEARN_PREVIEW) await setup.screenshot({ path: "dist/folder.png" });
	await setup.locator("[data-sessions-location]").click();
	await page.locator("[role=dialog] input:visible").last().fill(`${sandbox}/study`);
	await page
		.getByText(/Create .*study/)
		.first()
		.click();
	await setup.getByText("Use this folder", { exact: true }).click();
	await page.getByText("Save notes", { exact: true }).first().waitFor();
	await page.getByText("Trace a workflow", { exact: true }).first().waitFor();
	await enter();
	const desk = page.locator("[data-learn-studio]");
	const back = desk.getByRole("button", { name: "← Work" });
	const typeIn = async (root, text, send = false) => {
		const field = root.locator("[data-composer] [contenteditable=true]").first();
		await field.click();
		await page.keyboard.type(text);
		if (send) await page.keyboard.press("Enter");
	};
	await back.click();
	await typeIn(page, "WORK ONLY. Inspect the cache guard.", true);
	await page.getByText("ok", { exact: true }).first().waitFor();
	await typeIn(page, "unfinished work");
	await page
		.getByText("WORK ONLY. Inspect the cache guard.", { exact: true })
		.first()
		.evaluate((el) => {
			const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
			const n = walk.nextNode();
			const r = document.createRange();
			r.setStart(n, 11);
			r.setEnd(n, n.length);
			window.getSelection().removeAllRanges();
			window.getSelection().addRange(r);
		});
	await toggle.click();
	const quote = desk.getByLabel("Selected text or code from Work");
	assert.equal(await quote.inputValue(), "Inspect the cache guard.");
	if (fixture) {
		await desk.getByText("Save for later", { exact: true }).click();
		await desk.getByLabel("Study note title").fill("Read the guard");
		await desk.getByText("Save study note", { exact: true }).click();
		await desk.getByText("Saved to #study-later", { exact: true }).waitFor();
	}
	await desk.getByText("Add to Learn draft").click();
	assert.doesNotMatch(await desk.innerText(), /WORK ONLY|unfinished work/);
	const preview = desk.locator("[data-learn-draft]");
	const review = preview.locator("textarea");
	const sendDraft = preview.getByRole("button", { name: "Send", exact: true });
	const cancelDraft = preview.getByRole("button", { name: "Cancel", exact: true });
	assert.match(await review.inputValue(), /Inspect the cache guard/);
	await sendDraft.click();
	await desk.getByText("ok", { exact: true }).first().waitFor();
	await typeIn(desk, "unfinished lesson");
	await desk.getByText("Side chat", { exact: true }).click();
	await desk.locator("[data-learning-thread=aside] [data-composer]").waitFor();
	assert.doesNotMatch(await desk.innerText(), /unfinished lesson|Inspect the cache guard/);
	await typeIn(desk, "separate aside", true);
	await desk.getByText("ok", { exact: true }).first().waitFor();
	await desk.getByText("Return to lesson", { exact: true }).click();
	await desk.getByText("unfinished lesson", { exact: true }).first().waitFor();
	await back.click();
	await page.getByText("unfinished work", { exact: true }).first().waitFor();
	assert.doesNotMatch(await page.locator("body").innerText(), /unfinished lesson|separate aside/);
	await toggle.click();
	await desk.getByText("unfinished lesson", { exact: true }).first().waitFor();
	await desk.getByText("Teach me what changed", { exact: true }).click();
	assert.match(await review.inputValue(), /staged changes/);
	await cancelDraft.click();
	await desk.getByText("unfinished lesson", { exact: true }).first().waitFor();
	console.log("Verified real Work, lesson and aside sends, excerpt handoff, change draft and independent drafts.");
	const step = async (data, message) => {
		const out = await run(data, message ?? data.answer ?? "Continue our lesson.");
		if (!out.includes("{")) console.log("Tool failed", out, h.errors);
		assert.equal(JSON.parse(JSON.parse(out.slice(out.indexOf("{"))).result).revision, data.revision + 1);
	};
	await step({
		revision: 0,
		action: "probe",
		question: "Where does a cache hit go?",
		options: ["Return immediately", "Call origin"],
		correct: 1,
	});
	assert.match(tutor.sections().get("learn") ?? "", /PROBE/);
	assert.ok(tutor.sections().get("learn")?.includes(`${sandbox}/study`));
	if (process.env.LEARN_PREVIEW) await page.screenshot({ path: "dist/studio.png" });
	if (process.env.LEARN_PREVIEW)
		await page.locator("[data-learn-panel]").first().screenshot({ path: "dist/check.png" });
	await page.setViewportSize({ width: 390, height: 844 });
	await page.waitForFunction(() => document.querySelector("[data-learn-panel]")?.clientWidth < 390);
	await page
		.getByText(/· Call origin$/)
		.first()
		.click();
	const slider = desk.getByRole("slider", { name: "Confidence probability" });
	assert.equal(await slider.getAttribute("aria-valuetext"), "50%");
	await slider.press("Home");
	await page
		.getByText(/· Return immediately$/)
		.first()
		.click();
	await slider.press("End");
	await slider.press("ArrowLeft");
	await page.getByLabel("Reason", { exact: true }).first().fill("The guard runs first");
	await desk.getByText("Ask aside").click();
	await desk.getByText("Quote the open question").click();
	assert.match(await review.inputValue(), /Where does a cache hit go/);
	await back.click();
	await toggle.click();
	assert.match(await review.inputValue(), /Where does a cache hit go/);
	await cancelDraft.click();
	await desk.getByText("Return to lesson", { exact: true }).click();
	assert.equal(await page.getByLabel("Reason", { exact: true }).first().inputValue(), "The guard runs first");
	const form = page.locator("[data-learn-panel]").first();
	if (process.env.LEARN_PREVIEW) await form.screenshot({ path: "dist/mobile.png" });
	assert.equal(await form.getByRole("radio", { checked: true }).count(), 1);
	assert.equal(await slider.getAttribute("aria-valuetext"), "90%");
	await page.getByRole("button", { name: "Draft answer", exact: true }).first().click();
	await page.setViewportSize({ width: 1560, height: 960 });
	await page.waitForFunction(() => document.querySelector("[data-learn-panel]")?.clientWidth > 390);
	assert.match(await review.inputValue(), /^Return immediately\nReason: The guard runs first \(Confidence: 90%\)$/);
	await page
		.getByText(/· Call origin$/)
		.first()
		.click();
	await page.getByRole("button", { name: "Draft answer", exact: true }).first().click();
	await form.getByText("Replace draft", { exact: true }).click();
	assert.match(await review.inputValue(), /^Call origin\nReason: The guard runs first \(Confidence: 90%\)$/);
	await desk.getByText("Dismiss", { exact: true }).first().click();
	await form.getByText("Replace draft", { exact: true }).click();
	assert.equal(await review.inputValue(), "Dismiss this question.");
	await page.getByRole("button", { name: "Draft answer", exact: true }).first().click();
	await form.getByText("Replace draft", { exact: true }).click();
	const revised = await review.inputValue();
	await sendDraft.click();
	await desk
		.getByText(/Call origin\s+Reason: The guard runs first/)
		.first()
		.waitFor();
	await desk.getByText("ok", { exact: true }).nth(1).waitFor();
	const graded = await run(
		{ revision: 1, action: "evaluate", verdict: "sound", selected: 1, feedback: "Revisit the guard." },
		revised,
	);
	const result = JSON.parse(JSON.parse(graded).result).history.at(-1);
	assert.equal(result.selected, 2);
	assert.equal(result.probability, 90);
	assert.equal(result.verdict, "miss");
	await desk.getByText("unfinished lesson", { exact: true }).first().waitFor();
	console.log("Verified clean A to B redraft, dismissal and actual send without losing native text.");
	await step({
		revision: 2,
		action: "probe_done",
		basis: "Confuses an early return with an origin call",
		goal: "Predict cache behavior",
		code: true,
	});
	await step({ revision: 3, action: "propose", plan: ["Cache invalidation"] });
	await page.getByText("Agree to plan", { exact: true }).first().waitFor();
	await desk.getByText("Agree to plan", { exact: true }).first().click();
	assert.equal(await review.inputValue(), "I agree to this learning plan.");
	await cancelDraft.click();
	await step({ revision: 4, action: "agree" }, "I agree to this learning plan.");
	await step({
		revision: 5,
		action: "extract",
		batch: {
			claims: [
				{ key: "a", statement: "A cache hit returns early.", source: "cache.ts:3 @ demo" },
				{ key: "b", statement: "The origin runs after the guard.", source: "cache.ts:6 @ demo" },
				{ key: "c", statement: "A hit skips the origin.", source: "cache.ts:3-6 @ demo" },
			],
			chains: [{ premises: ["a", "b"], conclusion: "c" }],
		},
	});
	await page
		.getByText(/Review map draft/)
		.first()
		.click();
	await page.getByText("Create shared project map").first().click();
	await page.getByRole("button", { name: "Publish to Sandbox" }).first().click();
	await page
		.getByText(/Review map draft/)
		.first()
		.waitFor({ state: "hidden" });
	await page.getByText("Practice memory · Off").first().click();
	await page.getByText("Remember my practice").first().click();
	await page.getByText("Practice memory · On").first().waitFor();
	await page.getByText("Project map · Sandbox").first().click();
	await step({ revision: 7, action: "predict", question: "What changes after a write?" });
	assert.match(tutor.sections().get("learn") ?? "", /TEACH —/);
	await page.getByText("What changes after a write?", { exact: true }).first().waitFor();
	h.respond([
		fauxAssistantMessage([
			fauxText("A successful cache hit returns before the origin call. The expiry guard is the branch to inspect."),
		]),
	]);
	await tutor.ask("Remind me where the guard is.", context);
	await page.getByRole("button", { name: "← Work" }).click();
	await page.getByText("What changes after a write?", { exact: true }).first().waitFor({ state: "hidden" });
	h.respond([fauxAssistantMessage([fauxText("Paused.")])]);
	await h.ask("Hello", context);
	assert.ok(!h.sections().get("learn"));
	await page.reload();
	await toggle.click();
	await page.getByText("What changes after a write?", { exact: true }).first().waitFor();
	await desk.getByText("unfinished lesson", { exact: true }).first().waitFor();
	await step({
		revision: 8,
		action: "evaluate",
		answer: "A stale entry",
		trace: {
			revision: "demo",
			scenario: "Write then read",
			evidence: "source",
			hops: [{ at: "cache.ts:3", effect: "Check expiry first" }],
			observable: "An expired hit misses",
			verification: "Read the guard",
		},
		feedback: "Check TTL",
		mistake: "execution",
		verdict: "partial",
	});
	await step({ revision: 9, action: "practice" });
	await step({
		revision: 10,
		action: "problem",
		surface: "Missing key",
		mode: "recall",
		topic: "Cache invalidation",
		question: "Would a missing key call origin?",
		solution: "Yes. A missing value falls through the guard.",
	});
	assert.match(tutor.sections().get("learn") ?? "", /PRACTICE —/);
	await step({
		revision: 11,
		action: "attempt",
		mistake: "discrimination",
		answer: "No",
		feedback: "Check what happens when the lookup yields nothing.",
		verdict: "miss",
	});
	await form.getByLabel("Your answer").fill("I checked the lookup.");
	await form.getByText("Hint", { exact: true }).click();
	assert.match(await review.inputValue(), /Give me a hint.\nMy thinking: I checked the lookup\./);
	await cancelDraft.click();
	await page.getByText("End & show solution").first().click();
	assert.equal(await review.inputValue(), "End practice and show the solution.");
	await cancelDraft.click();
	await form.getByLabel("Your answer").fill("Yes");
	assert.ok(await form.getByText("Draft answer", { exact: true }).isDisabled());
	await form.getByRole("button", { name: "Medium", exact: true }).click();
	await form.getByText("Draft answer", { exact: true }).click();
	assert.equal(await review.inputValue(), "Yes (Confidence: medium)");
	await cancelDraft.click();
	// The browser uses its own fixed-response provider. Verify delivery there,
	// then replay that exact message to the scripted worker sharing this lesson.
	await form.getByRole("button", { name: "Send answer", exact: true }).click();
	const sent = desk.getByText("Yes (Confidence: medium)", { exact: true }).first();
	await sent.waitFor();
	await desk.getByText("ok", { exact: true }).nth(2).waitFor();
	await step(
		{
			revision: 12,
			action: "conclude",
			trace: {
				revision: "demo",
				scenario: "missing key",
				evidence: "source",
				hops: [{ at: "cache.ts:3", effect: "miss" }],
				observable: "Origin called",
				verification: "Guard read",
			},
			answer: "Yes (Confidence: medium)",
			feedback: "Correct branch",
			verdict: "sound",
		},
		await sent.innerText(),
	);
	await form
		.locator("[data-worked-solution]")
		.getByText(/A missing value falls through/)
		.first()
		.waitFor();
	await form.getByText("Try a fresh case", { exact: true }).waitFor();
	await desk.getByText("unfinished lesson", { exact: true }).first().waitFor();
	console.log("Verified direct answer submission, independent retest and untouched native draft.");
	const lookup = () => run({ query: "hit" }, undefined, "map");
	const found = await lookup();
	assert.match(found, /A hit skips the origin/);
	assert.match(found, /n_2/);
	await page.getByRole("button", { name: "Learn · Practice", exact: true }).first().click();
	await page
		.getByText(/partial · What changes after a write/)
		.first()
		.click();
	await page.getByText("Code trace", { exact: true }).filter({ visible: true }).first().click();
	await page.getByText("cache.ts:3", { exact: true }).filter({ visible: true }).first().waitFor();
	await page.getByText("Save a session note for Vault", { exact: true }).first().click();
	await page.getByText("Session note saved", { exact: true }).first().waitFor();
	await page.getByText("Save notes", { exact: true }).first().click();
	await page.getByText("Save Markdown", { exact: true }).first().click();
	await page
		.getByText(/Saved lesson-.*\.md/)
		.first()
		.waitFor();
	const files = await readdir(`${sandbox}/study`);
	assert.equal(files.length, 1);
	assert.match(await readFile(`${sandbox}/study/${files[0]}`, "utf8"), /Check expiry first/);
	assert.match(await readFile(`${sandbox}/study/${files[0]}`, "utf8"), /expiry guard is the branch/);
	await page.getByRole("button", { name: "Done", exact: true }).first().click();
	await page.getByText("Project map · Sandbox").first().click();
	await page.getByText("Explore map", { exact: true }).first().click();
	await page.getByText("ALL PREMISES TOGETHER", { exact: true }).first().waitFor();
	assert.deepEqual(h.errors, []);
	const learnData = tutor.sections().get("learn").split("Lesson data: ")[1];
	const { folder, machine } = JSON.parse(learnData.slice(0, learnData.lastIndexOf("}") + 1)).learningFolder;
	await writeFile(`${folder}/guard.ts`, "export function read(){return 'cached'}");
	await h.close(context);
	h = await testHarness(
		server,
		{
			settings: "agent thing",
			plugins: [root, builtInPlugin("environments"), builtInPlugin("tools")],
			location: { machine, folder },
		},
		context,
	);
	const second = h.workspace;
	await ownerPage.root(
		async (ctx) =>
			(await ctx.get(Workspace, { workspace: pi })).moveWorkspace({ workspace: second, to: project }, ctx),
		context,
	);
	await page.goto(origin + targetPath([pi, project, second], { kind: "workspace", workspace: second }));
	await toggle.click();
	await page.getByText("Trace a workflow", { exact: true }).first().waitFor();
	await enter();
	execFileSync("git", ["init", "-q"], { cwd: folder });
	execFileSync("git", ["add", "--", "guard.ts"], { cwd: folder });
	h.respond([
		fauxAssistantMessage([fauxToolCall("ramtin__learn__lesson__source", { path: "guard.ts" })], {
			stopReason: "toolUse",
		}),
		fauxAssistantMessage([fauxToolCall("ramtin__learn__lesson__changes", {})], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Which value changed?")]),
	]);
	await tutor.ask("Code walkthrough: Teach me what changed.", context);
	const [source, diff] = tutor.results().slice(-2);
	assert.match(source.text, /return 'cached'/);
	assert.match(await run({ path: "../not-allowed" }, undefined, "source"), /relative/);

	assert.match(diff.text, /\+export function read.*cached/);
	for (const args of [
		{ action: "list" },
		{ action: "find", query: "guard" },
		{ action: "search", query: "cached", glob: "*.ts" },
	]) {
		const explored = await run(args, undefined, "explore");
		assert.match(explored, /guard.ts/);
	}
	assert.doesNotMatch(await run({ action: "list", path: ".." }, undefined, "explore"), /guard.ts/);
	h.respond([
		fauxAssistantMessage(
			[fauxToolCall("bash", { command: "echo should-not-run" }), fauxToolCall("codemode", { code: "return 1" })],
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage([fauxText("Denied.")]),
	]);
	await tutor.ask("Permissions check", context);
	for (const r of tutor.results().slice(-2)) assert.match(r.text, /not available|not offered/);
	console.log("Verified read and staged Git comparison. Direct bash and code mode rejected.");
	assert.match(await lookup(), /A hit skips the origin/);
	assert.match(await run({ paths: ["cache.ts"] }, undefined, "map"), /changedSourceCandidates.*n_1/);
	assert.match(await run({}, undefined, "prepare"), /Cache invalidation/);
	assert.doesNotMatch(tutor.sections().get("learn") ?? "", /Would a missing key/);
	await page.getByRole("button", { name: "Enable specialists" }).first().waitFor();
	await page.getByText("Project map · Sandbox").first().click();
	await page
		.getByText(/Project review ·/)
		.first()
		.click();
	await page
		.getByRole("button", { name: /Draft review: Cache invalidation/ })
		.first()
		.click();
	assert.match(await review.inputValue(), /Start practice. Code walkthrough: Revisit/);
	await cancelDraft.click();
	await page.getByText("Project map · Sandbox").first().click();
	const visual = await workspaceTools({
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
	});
	if (fixture)
		await checkVault({ fixture, desk, review, cancelDraft, h, page, ownerPage, server, person, name, project });
	else assert.equal(await desk.getByText("Learn from Vault", { exact: true }).count(), 0);
	const askWith = async (args, ...replies) =>
		h.respond([call(await tutor.phase(), args), ...replies.map((t) => fauxAssistantMessage([fauxText(t)]))]);
	await step({ revision: 0, action: "probe", question: "What can avoid an origin read?" });
	await desk.getByText("Ask aside", { exact: true }).click();
	await desk.locator("[data-learning-thread=aside] [data-composer]").waitFor();

	await typeIn(desk, "What is TTL?", true);
	await desk.getByText("ok", { exact: true }).first().waitFor();
	await desk.getByText("Return to lesson", { exact: true }).click();
	await step({ revision: 1, action: "evaluate", answer: "A hit", feedback: "Yes", verdict: "sound" });
	await step({
		revision: 2,
		action: "probe_done",
		basis: "Understands a hit",
		goal: "Control expiry",
		code: true,
	});
	assert.match(tutor.sections().get("learn"), /What is TTL/);
	await step({ revision: 3, action: "propose", plan: ["TTL", "Refresh", "Revalidation"], requires: [[], [], [1, 2]] });
	await page.getByRole("button", { name: "Learn · Teaching 0/3" }).click();
	await page.getByRole("button", { name: "Edit plan" }).click();
	await page.getByLabel("Step 2", { exact: true }).fill("Refreshing an expired entry");
	await page.getByText("Save plan", { exact: true }).click();
	await page
		.getByText(/Refreshing an expired entry/)
		.first()
		.waitFor();
	await step({ revision: 5, action: "agree" }, "I agree to this learning plan.");
	await step({ revision: 6, action: "predict", question: "What is returned on hit?" });
	await step({
		revision: 7,
		action: "evaluate",
		answer: "Cached",
		verdict: "sound",
		feedback: "Right",
		trace: {
			revision: "demo",
			scenario: "Read",
			evidence: "source",
			hops: [{ at: "guard.ts:1", effect: "return" }],
			observable: "cached",
			verification: "Read source",
		},
	});
	await step({
		revision: 8,
		action: "explain",
		solution: "A read without cache consults the origin.",
		question: "What if no cache?",
		lab: cacheLab,
		visual,
		teaching:
			"**Expiry** determines whether a stored value can still be reused. $t > 0$\n\n```ts\nconst expired = age > ttl;\n```",
		demo: {
			title: "One entry, two ages",
			cases: [
				{ label: "Fresh", steps: ["Age = 1s", "Return immediately"] },
				{ label: "Expired", steps: ["Age = 90s", "Refresh from origin"] },
			],
		},
	});
	await workspaceLab({ page, desk, visual, h, server, ownerPage, person, name });
	const example = desk.getByRole("region", { name: "Interactive example" }).first();
	await form.locator("[data-learn-rich] strong").filter({ hasText: "Expiry" }).first().waitFor();
	await form.locator("[data-learn-rich] [data-tex]").first().waitFor();
	await form
		.locator("[data-learn-rich] strong")
		.filter({ hasText: "Expiry" })
		.first()
		.evaluate((el) => {
			const r = document.createRange();
			r.selectNodeContents(el);
			window.getSelection().removeAllRanges();
			window.getSelection().addRange(r);
		});
	await desk.getByText("Ask about selection", { exact: true }).click();
	await desk.getByText("Draft selected passage", { exact: true }).click();
	assert.match(await review.inputValue(), /Teaching, position 1\]\n> Expiry/);
	await desk.getByText("Float", { exact: true }).click();
	await desk.getByText("Dock", { exact: true }).click();
	await cancelDraft.click();
	await desk.getByText("Return to lesson", { exact: true }).click();
	await page.evaluate(() => window.getSelection().removeAllRanges());
	await desk.getByText("Side chat", { exact: true }).first().click();
	await desk.getByText("Draft selected passage", { exact: true }).waitFor();
	await desk.getByText("Return to lesson", { exact: true }).click();
	await form
		.getByText(/const expired/)
		.first()
		.waitFor();
	await example.getByText("Compare all").click();
	await example.getByText("Show next effect").click();
	assert.match(await example.innerText(), /Return immediately/);
	assert.match(await example.innerText(), /Refresh from origin/);
	if (process.env.LEARN_PREVIEW) await form.screenshot({ path: "dist/demo.png" });
	await example.getByRole("button", { name: "Expired", exact: true }).click();
	await example.getByText("Show next effect").click();
	await example.getByText("Refresh from origin").waitFor();
	await example.getByText("Fresh", { exact: true }).click();
	assert.doesNotMatch(await example.innerText(), /Refresh from origin/);
	assert.equal(await form.getByLabel("Your answer", { exact: true }).isVisible(), false);
	await form.getByText("Check your understanding", { exact: true }).click();
	await page.getByLabel("Your answer", { exact: true }).first().fill("Still cached");
	assert.equal(await page.getByRole("button", { name: "Draft answer", exact: true }).first().isDisabled(), true);
	await step({
		revision: 9,
		action: "evaluate",
		answer: "Still cached",
		verdict: "sound",
		confidence: "high",
		feedback: "Consider the source.",
	});
	await page
		.getByText(/Answer saved · How confident/)
		.first()
		.waitFor();
	const ratingResult = await run(
		{ revision: 10, action: "evaluate", answer: "Low", feedback: "test", verdict: "sound" },
		"Low",
	);
	assert.match(ratingResult, /Still cached/);
	assert.equal(JSON.parse(JSON.parse(ratingResult.slice(ratingResult.indexOf("{"))).result).cursor, 0);
	await step({
		revision: 11,
		action: "explain",
		solution: "Changing keys separates the entries.",
		teaching: "Entries are looked up by key before checking their age.",
		question: "What if another caller changes the cache key?",
	});
	const oldCheck = desk.locator("article details[data-learn-entry]").filter({ hasText: "What if no cache?" }).first();
	await oldCheck.locator("summary").first().click();
	const older = await oldCheck.getAttribute("data-learn-entry");
	await oldCheck
		.locator("strong")
		.filter({ hasText: "Expiry" })
		.first()
		.evaluate((el) => {
			const r = document.createRange();
			r.selectNodeContents(el);
			window.getSelection().removeAllRanges();
			window.getSelection().addRange(r);
		});
	await desk.getByText("Ask about selection", { exact: true }).click();
	await desk.getByText("Go to current step", { exact: true }).waitFor();
	assert.equal(await desk.getByLabel("Discussion", { exact: true }).inputValue(), older);
	await desk.getByText("Return to lesson", { exact: true }).click();
	await writeFile(`${folder}/guard.ts`, "export function read(){return 'origin now'}");
	const answer = await run(
		{ revision: 12, action: "evaluate", answer: "cached", feedback: "test", verdict: "sound" },
		"Still cached (Confidence: high)",
	);

	assert.match(answer, /Source changed/);
	assert.match(answer, /Still cached/);
	assert.match(answer, /"stale"|stale/);
	console.log("Verified private environment detected actual file edit before transfer credit.");
	await page.getByText("Specialist tutors · Off", { exact: true }).first().waitFor();
	await page.getByText("Enable specialists", { exact: true }).first().click();
	await page.getByText("Specialist tutors · On", { exact: true }).first().waitFor();
	h.respond([
		fauxAssistantMessage(
			[
				fauxText("A cache hit returns early, before the origin is invoked."),
				fauxToolCall("ramtin__learn__lesson__source", { path: "guard.ts" }),
			],
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage([fauxText("Which call?")]),
		fauxAssistantMessage([
			fauxText(JSON.stringify({ claims: [{ key: "c1", statement: "A cache hit returns early." }], chains: [] })),
		]),
		fauxAssistantMessage([fauxText(JSON.stringify({ matches: [{ key: "c1", id: "n_1" }] }))]),
	]);
	assert.equal((await tutor.ask("Explain a hit.", context)).status, "done");
	await page
		.getByText(/Review map draft/)
		.first()
		.click();
	await page
		.getByText(/Alias of A cache hit returns early/)
		.first()
		.waitFor();
	await page
		.getByText(/Lesson passages ·/)
		.first()
		.click();
	await page
		.getByText("A cache hit returns early, before the origin is invoked.", { exact: true })
		.filter({ visible: true })
		.last()
		.waitFor();

	h.respond([fauxAssistantMessage([fauxText("A miss without a fallback calls the origin.")])]);
	await tutor.ask("And what happens on a miss?", context);
	await page
		.getByText(/queued for extraction/)
		.first()
		.waitFor();
	await page.getByRole("button", { name: "Publish to Sandbox", exact: true }).first().click();
	await page
		.getByText(/Review map draft/)
		.first()
		.waitFor({ state: "hidden" });
	h.respond([
		fauxAssistantMessage([fauxText("Done.")]),
		fauxAssistantMessage([
			fauxText(
				JSON.stringify({
					claims: [{ key: "c1", statement: "A miss without a fallback calls the origin." }],
					chains: [],
				}),
			),
		]),
		fauxAssistantMessage([fauxText(JSON.stringify({ matches: [] }))]),
	]);
	await tutor.ask("Process the waiting explanation.", context);
	await page
		.getByText(/Review map draft/)
		.first()
		.waitFor();
	await page.getByRole("button", { name: "Publish to Sandbox", exact: true }).first().click();
	await page
		.getByText(/Review map draft/)
		.first()
		.waitFor({ state: "hidden" });
	await askWith({ action: "practice", revision: 16 }, "Use a different endpoint.", "Starting practice.");
	assert.equal((await tutor.ask("Practice.", context)).status, "done");
	assert.match(tutor.results().at(-1).text, /Use a different endpoint/);
	assert.match(await run({ query: "fallback" }, undefined, "map"), /A miss without a fallback/);
	console.log(
		"Verified a confidence-only reply recovered the saved answer, and a second queued passage was audited and published after the first.",
	);
	await page.getByText("Explore map", { exact: true }).first().click();
	await page
		.getByText(/Review & history/)
		.first()
		.click();
	await page.getByLabel("Proposition to review").selectOption("n_2");
	await page.getByText("Retire or supersede", { exact: true }).click();
	await page.getByLabel("Reason for retiring").fill("Guard reordered @ demo2");
	await page.getByText("Retire proposition", { exact: true }).click();
	await page
		.getByText(/1 to check · 1 retired/)
		.first()
		.waitFor();
	await page.getByLabel("Proposition to review").selectOption("n_3");
	await page.getByLabel("Fresh supporting evidence").fill("guard.ts:8 @ demo2 · traced fresh cache branch");
	await page.getByText("Re-verify proposition", { exact: true }).click();
	await page
		.getByText(/0 to check · 1 retired/)
		.first()
		.waitFor();
	await page
		.getByText(/Re-verification history · 1/)
		.first()
		.waitFor();
	assert.doesNotMatch(await lookup(), /The origin runs after the guard/);
	assert.deepEqual(h.errors, []);
	const { workspace: otherProject } = await server.host.root(
		async (ctx) =>
			makeWorkspace(
				await ctx.get(Things, {}),
				Project,
				{ workspace: pi, by: { kind: "person", person }, name: "Other", input: { folder: sandbox } },
				ctx,
			),
		context,
	);

	await askWith({ action: "resume", revision: 17 }, "Compare revisions.", "Done.");
	await tutor.ask("Resume", context);
	// Automatic compaction may run between the tutor response and extraction.
	const hit = ({ messages }) => {
		const data = JSON.stringify(messages.at(-1)?.content);
		return fauxAssistantMessage([
			fauxText(
				data.includes("teacher")
					? JSON.stringify({ claims: [{ key: "c1", statement: "Cache hits avoid I/O." }], chains: [] })
					: data.includes("candidates")
						? JSON.stringify({ matches: [] })
						: "Cache hits avoid I/O.",
			),
		]);
	};
	h.respond([hit, hit, hit, hit, hit]);
	await tutor.ask("Explain the hit.", context);
	await page
		.getByText(/Review map draft/)
		.first()
		.waitFor();
	await ownerPage.root(
		async (ctx) =>
			(await ctx.get(Workspace, { workspace: project })).moveWorkspace(
				{ workspace: h.workspace, to: otherProject },
				ctx,
			),
		context,
	);
	await page.goto(origin + targetPath([pi, otherProject, h.workspace], { kind: "workspace", workspace: h.workspace }));
	await toggle.click();
	await setup.getByText("Roam only", { exact: true }).click();
	await page
		.getByText(/Review map draft.*Other/)
		.first()
		.click();
	await page.getByText("Create shared project map").first().click();
	await page
		.getByText(/Map or project changed/)
		.first()
		.waitFor();
	assert.equal(await page.getByRole("button", { name: "Publish to Other" }).count(), 0);
	await page.getByText("Discard draft", { exact: true }).first().click();
	await page
		.getByText(/Review map draft/)
		.first()
		.waitFor({ state: "hidden" });
	console.log("Verified project move blocks cross-map publication.");
	await h.close(context);
	h = await testHarness(server, { plugins: [root], settings: "agent thing" }, context);
	await ownerPage.root(
		async (ctx) =>
			(await ctx.get(Workspace, { workspace: pi })).moveWorkspace({ workspace: h.workspace, to: otherProject }, ctx),
		context,
	);
	await page.goto(origin + targetPath([pi, otherProject, h.workspace], { kind: "workspace", workspace: h.workspace }));
	await toggle.click();
	await page.getByText("Enable specialists", { exact: true }).first().click();
	await page.getByText("Specialist tutors · On", { exact: true }).first().waitFor();
	await page.getByText("Trace a workflow", { exact: true }).first().waitFor();
	await enter();
	assert.doesNotMatch(await lookup(), /A hit skips the origin/);
	assert.deepEqual(errors, []);
	assert.deepEqual(h.errors, []);
	console.log(
		"Verified desktop/mobile switching, probe, selection, confidence, side quote, interactive example, code trace, reload, practice, map review, shared retrieval and second-project isolation.",
	);
} catch (e) {
	if (page && !page.isClosed()) {
		await page.screenshot({ path: "dist/failure.png", timeout: 2500 }).catch(() => {});
		const body = await page
			.locator("body")
			.innerText({ timeout: 1500 })
			.catch(() => "");
		console.error("Private browser failure:", body.slice(-2200), h?.errors);
	}
	throw e;
} finally {
	await browser?.close();
	await h?.close(context);
	await server.close(context);
	await rm(sandbox, { recursive: true, force: true });
}
