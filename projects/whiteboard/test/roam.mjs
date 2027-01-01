// Run the installed facets under the real host CSP, in a private Pi with a scripted agent.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { owner, TEST_MODEL_PROVIDER, targetPath, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { chromium } from "playwright-core";

const root = fileURLToPath(
	new URL(process.env.WB_STAGE ? "../dist/staging/whiteboard/" : "../dist/whiteboard/", import.meta.url),
);
const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER], idleMs: 60000 }, context);
let browser, h, page;
try {
	h = await testHarness(server, { plugins: [root] }, context);
	const run = async (code) => {
		h.respond([
			fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxText("Done.")]),
		]);
		assert.equal((await h.ask("Work with this canvas.", context)).status, "done");
		return h.results().at(-1).text;
	};
	const made = await run('return await tools.ramtin__whiteboard__canvas__make({name:"Map"});');
	const { canvas } = JSON.parse(made.slice(made.indexOf("{")));
	const { person, name } = await owner(server, context);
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
	page.on("pageerror", (e) => errors.push(e.message));
	page.on("console", (m) => {
		if (m.type() === "error" && !m.text().includes("unload is not allowed")) console.error(m.text().slice(0, 160));
	});
	await page.goto(`${origin}/_pi-roam/signed-in`);
	await page.evaluate(([key, value]) => localStorage.setItem(key, value), [SIGN_IN_STORAGE, token]);
	const workspace = h.workspace;
	await page.goto(origin + targetPath([pi, workspace], { kind: "workspace", workspace }));
	const toggle = page.getByRole("button", { name: "Whiteboard", exact: true }).first();
	await toggle.click();
	const iframe = page.locator('iframe[title="Excalidraw whiteboard"]');
	const frame = iframe.contentFrame();
	await frame.locator("canvas.interactive").waitFor();
	console.log("Ready", await frame.locator(".excalidraw").first().getAttribute("class"), await iframe.boundingBox());
	const box = await iframe.boundingBox();
	const dark = frame.locator(".excalidraw.theme--dark");
	await dark.waitFor();
	await frame.locator('[data-testid="toolbar-rectangle"]').locator("..").click();
	await page.mouse.move(box.x + 76, box.y + 185);
	await page.mouse.down();
	await page.mouse.move(box.x + 270, box.y + 315, { steps: 12 });
	await page.mouse.up();
	// Close within the 300ms debounce and prove that the stroke survives reopening.
	await toggle.click();
	await iframe.waitFor({ state: "detached" });
	await toggle.click();
	await frame.locator("canvas.interactive").waitFor();
	await page.getByText("Excalidraw · v1", { exact: true }).waitFor();
	await page.evaluate(() => {
		document.documentElement.dataset.colorScheme = "light";
	});
	await frame.locator(".excalidraw:not(.theme--dark)").first().waitFor();
	await page.evaluate(() => {
		document.documentElement.dataset.colorScheme = "dark";
	});
	await dark.waitFor();
	const answer = await run(
		[
			`const canvas=${JSON.stringify(canvas)};`,
			"const s=await tools.ramtin__whiteboard__canvas__read({canvas});",
			'if(!s.image?.data.startsWith("/9j/")||JSON.parse(s.items)[0].type!=="rectangle")throw new Error("no drawing");',
			"const r=JSON.parse(s.items)[0];",
			'const edit=await tools.ramtin__whiteboard__canvas__draw({canvas,revision:s.revision,add:[{type:"ellipse",x:r.x+40,y:r.y+18,width:95,height:95,fill:"#a5d8ff"}]});',
			'return {observed:"rectangle and preview",revision:edit.revision};',
		].join("\n"),
	);
	assert.match(answer, /rectangle and preview/);
	await page.getByText("Excalidraw · v2", { exact: true }).waitFor();
	await dark.waitFor();
	await page.screenshot({ path: "dist/preview.png" });
	// Close even when chat has focus, then reopen the same board with its saved edits.
	await toggle.click();
	await iframe.waitFor({ state: "detached" });
	await page.getByRole("button", { name: "Choose whiteboard", exact: true }).first().click();
	await page.getByRole("menuitem", { name: "Map", exact: true }).waitFor();
	await page.keyboard.press("Escape");
	await toggle.click();
	await page.getByText("Excalidraw · v2", { exact: true }).waitFor();
	await dark.waitFor();
	assert.deepEqual(errors, []);
	console.log(
		"Verified composer → dark editor → pointer draw → saved JPEG + shape → agent read/edit → live update, light/dark toggle",
	);
} catch (e) {
	if (page) {
		console.log((await page.locator("body").innerText()).slice(0, 450));
		await page.screenshot({ path: "dist/fail.png" });
	}
	throw e;
} finally {
	await browser?.close();
	await h?.close(context);
	await server.close(context);
}
