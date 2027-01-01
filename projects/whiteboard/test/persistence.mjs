// Real project scopes, persisted scenes, cross-project access, and fresh browser sessions.
// Everything including sign-ins and drawings lives on a disposable Pi.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, SIGN_IN_STORAGE, sessionOf, Workspace } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { owner, targetPath, testServer } from "@earendil-works/pi-roam/v1/testing";
import { getThingWith } from "@earendil-works/pi-roam/v1/worker/harness";
import { chromium } from "playwright-core";
import { Canvas } from "../contract.ts";

const root = fileURLToPath(
	new URL(process.env.WB_STAGE ? "../dist/staging/whiteboard/" : "../dist/whiteboard/", import.meta.url),
);
let server = await testServer({ plugins: [root] }, context);
let browser, page;
const as = (principal, fn) => server.host.root(fn, context, { principal });
const errors = [];
async function startBrowser(person) {
	const origin = `http://127.0.0.1:${server.port}`;
	const { token } = await server.host.root(
		async (ctx) =>
			(await ctx.get(SignIns, {})).issue(
				{
					person: person.person,
					name: person.name,
					provider: "test",
					subject: person.person,
					label: "Whiteboard persistence test",
					kind: "browser",
				},
				ctx,
			),
		context,
	);
	browser = await chromium.launch({
		executablePath: process.env.CHROMIUM_BIN || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	});
	page = await browser.newPage({
		colorScheme: "dark",
		viewport: { width: 1520, height: 930 },
		serviceWorkers: "block",
	});
	page.setDefaultTimeout(9000);
	page.on("pageerror", (e) => errors.push(e.message));
	await page.goto(`${origin}/_pi-roam/signed-in`);
	await page.evaluate(([k, v]) => localStorage.setItem(k, v), [SIGN_IN_STORAGE, token]);
	return origin;
}
async function restart() {
	await browser?.close();
	browser = undefined;
	page = undefined;
	assert.deepEqual(errors, []);
	assert.deepEqual(server.errors, []);
	const storage = server.dataDir;
	server = await server.restart(context);
	assert.equal(server.dataDir, storage);
}
try {
	const user = await owner(server, context);
	const by = { kind: "person", person: user.person };
	const { pi, alpha, beta, a1, a2, b1, boards } = await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const project = async (name) => {
			const folder = join(server.home, name);
			await mkdir(folder);
			return (await makeWorkspace(things, Project, { workspace: pi, name, by, input: { folder, model: null } }, ctx))
				.workspace;
		};
		const session = async (workspace, name) =>
			(
				await makeWorkspace(
					things,
					SessionWorkspace,
					{ workspace, name, by, input: { model: null, location: null } },
					ctx,
				)
			).workspace;
		const board = async (workspace, name, type) => ({
			workspace,
			name,
			type,
			thing: (await makeThing(things, Canvas, { workspace, name, by, input: {} }, ctx)).thing,
		});
		const alpha = await project("Alpha"),
			beta = await project("Beta");
		const a1 = await session(alpha, "First"),
			a2 = await session(alpha, "Second"),
			b1 = await session(beta, "Third");
		const boards = [
			await board(alpha, "Map", "rectangle"),
			await board(alpha, "Flow", "ellipse"),
			await board(beta, "Map", "diamond"),
			await board(a1, "Notes", "freedraw"),
		];
		return { pi, alpha, beta, a1, a2, b1, boards };
	}, context);
	assert.equal(new Set(boards.map((b) => b.thing)).size, 4);
	const [map, flow, other, notes] = boards;
	const snapshot = (b) =>
		as(user, async (ctx) =>
			(await ctx.get(Canvas.contract, { workspace: b.workspace, thing: b.thing })).fetchScene({}, ctx),
		);
	const agent = (session, b, tick = "read", fn = (ref, ctx) => ref.fetchScene({}, ctx)) =>
		as({ kind: "worker", session: sessionOf(session) }, async (ctx) =>
			fn(await getThingWith(Canvas, b.thing, tick, ctx), ctx),
		);
	const grant = (b, role) =>
		as(user, async (ctx) => {
			const place = await ctx.get(Workspace, { workspace: b.workspace });
			const subject = { party: { kind: "agent", session: sessionOf(b1) }, thing: b.thing };
			return role ? place.setRole({ ...subject, role }, ctx) : place.unsetRole(subject, ctx);
		});
	const denied = (session, b, tick) =>
		assert.rejects(agent(session, b, tick), /you may|no role|can reach|may not|not given|cannot reach/);
	const visit = async (origin, project, workspace, names) => {
		await page.goto(origin + targetPath([pi, project, workspace], { kind: "workspace", workspace }));
		await page.getByRole("button", { name: "Choose whiteboard", exact: true }).first().click();
		await page.getByRole("menuitem", { name: names[0], exact: true }).waitFor();
		const rows = await page.getByRole("menuitem").allTextContents();
		assert.deepEqual(
			rows
				.map((v) => v.trim())
				.filter((v) => !v.startsWith("New whiteboard"))
				.sort(),
			[...names].sort(),
		);
		await page.keyboard.press("Escape");
	};
	const open = async (b) => {
		await page.getByRole("button", { name: "Choose whiteboard", exact: true }).first().click();
		await page.getByRole("menuitem", { name: b.name, exact: true }).click();
		const iframe = page.locator('iframe[title="Excalidraw whiteboard"]');
		await iframe.contentFrame().locator("canvas.interactive").waitFor();
		return iframe;
	};
	const close = async (iframe) => {
		await page.getByRole("button", { name: "Whiteboard", exact: true }).first().click();
		await iframe.waitFor({ state: "detached" });
	};
	const draw = async (b, i) => {
		const iframe = await open(b);
		const box = await iframe.boundingBox();
		const tool = b.type;
		await iframe.contentFrame().locator(`[data-testid="toolbar-${tool}"]`).locator("..").click();
		await page.mouse.move(box.x + 80, box.y + 170);
		await page.mouse.down();
		await page.mouse.move(box.x + 170, box.y + 250 + i * 10, { steps: 12 });
		await page.mouse.move(box.x + 230, box.y + 275 + i * 15, { steps: 12 });
		await page.mouse.up();
		await close(iframe);
		const s = await snapshot(b);
		assert.ok(s.revision > 0);
		assert.ok(s.preview.startsWith("/9j/"));
		assert.deepEqual(
			JSON.parse(s.scene).elements.map((e) => e.type),
			[b.type],
		);
		console.log("saved", b.name, b.type, s.revision, s.scene.length, s.preview.length);
		return s;
	};
	let origin = await startBrowser(user);
	await visit(origin, alpha, a1, ["Map", "Flow", "Notes"]);
	const expected = new Map();
	for (const b of [map, flow, notes]) expected.set(b, await draw(b, expected.size));
	await visit(origin, alpha, a2, ["Flow", "Map"]);
	await visit(origin, beta, b1, ["Map"]);
	expected.set(other, await draw(other, 3));
	console.log("PASS distinct menus in three sessions, same-name Map boards have different drawings");
	await denied(b1, map);
	await grant(map, "viewer");
	assert.deepEqual(await agent(b1, map), expected.get(map));
	await denied(b1, map, "write");
	await denied(b1, flow);
	await denied(a2, notes);
	await denied(a1, other);
	await denied(b1, notes);

	console.log("PASS per-canvas viewer access, sibling and session isolation");
	await restart();
	for (const b of boards) assert.deepEqual(await snapshot(b), expected.get(b));
	assert.deepEqual(await agent(b1, map), expected.get(map));
	await denied(b1, map, "write");
	await denied(b1, flow);
	console.log("PASS restart 1: all scenes, previews and revisions byte-identical; grant survived");
	origin = await startBrowser(user);
	for (const [project, session, names, group] of [
		[alpha, a1, ["Map", "Flow", "Notes"], [map, flow, notes]],
		[alpha, a2, ["Map", "Flow"], [map]],
		[beta, b1, ["Map"], [other]],
	]) {
		await visit(origin, project, session, names);
		for (const b of group) {
			const iframe = await open(b);
			await page.getByText(`Excalidraw · v${expected.get(b).revision}`, { exact: true }).waitFor();
			// Don't mistake an empty drawing surface with a matching revision label for a restored scene.
			await iframe
				.contentFrame()
				.locator("canvas.static")
				.evaluate(async (el) => {
					const end = performance.now() + 3000;
					while (performance.now() < end) {
						const pixels = el.getContext("2d").getImageData(0, 0, el.width, el.height).data;
						for (let i = 4; i < pixels.length; i += 4) {
							if (pixels[i] !== pixels[0] || pixels[i + 3] !== pixels[3]) return;
						}
						await new Promise((resolve) => requestAnimationFrame(resolve));
					}
					throw new Error("Reopened scene didn't render any markings");
				});
			await close(iframe);
			assert.deepEqual(await snapshot(b), expected.get(b));
		}
	}
	console.log(
		"PASS clean browser after restart: reopened all boards including shared project Map from a second session",
	);
	await grant(map, "participant");
	const initial = expected.get(map);
	const changed = JSON.parse(initial.scene);
	changed.elements[0].strokeColor = "#1971c2";
	changed.elements[0].version++;
	const update = { ...initial, scene: JSON.stringify(changed), preview: "" };
	const write = () => agent(b1, map, "write", (ref, ctx) => ref.save(update, ctx));
	assert.equal(await write(), initial.revision + 1);
	assert.equal(await write(), 0);
	expected.set(map, { ...update, revision: initial.revision + 1 });
	await grant(map, undefined);
	await denied(b1, map);
	await restart();
	for (const b of boards) assert.deepEqual(await snapshot(b), expected.get(b));
	await denied(b1, map);
	await denied(b1, flow);
	console.log(
		"PASS restart 2: agent edit retained, stale write refused, revocation persisted, three siblings unchanged",
	);
} catch (e) {
	if (page && !page.isClosed()) {
		console.log((await page.locator("body").innerText()).slice(0, 450));
		await page.screenshot({ path: "dist/persistence-failure.png" });
	}
	throw e;
} finally {
	await browser?.close();
	await server.close(context);
}
