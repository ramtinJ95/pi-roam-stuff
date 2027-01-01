import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids, type KindServer, kindServer } from "@earendil-works/pi-roam/v1/testing";
import { type ExpandAt, MentionExpanders } from "@earendil-works/pi-roam/v1/worker/mentions";
import { Canvas } from "../contract.ts";
import { whiteboardPlugin } from "../plugin.ts";
import server from "../server.ts";

const root = fileURLToPath(
	new URL(process.env.WB_STAGE ? "../dist/staging/whiteboard/" : "../dist/whiteboard/", import.meta.url),
);
let k: KindServer<typeof Canvas>;
beforeEach(async () => {
	k = await kindServer({ name: whiteboardPlugin.name, root, server }, Canvas, context);
});
afterEach(() => k.close());

it("commits one concurrent write, isolates canvases and persists across reload", async () => {
	const person = await k.person("Ann");
	const a = await k.thingIn(k.pi);
	const b = await k.thingIn(k.pi);
	const input = {
		scene: '{"elements":[],"files":{},"appState":{"viewBackgroundColor":"#eeeeee"}}',
		revision: 0,
		preview: "",
	};
	await k.holding(person, k.pi, a, async (ref, ctx) => {
		const writes = await Promise.all([ref.save!(input, ctx), ref.save!(input, ctx)]);
		assert.deepEqual(writes.sort(), [0, 1]);
	});
	await k.reload();
	for (const id of [a, b])
		await k.holding(person, k.pi, id, async (ref, ctx) => {
			const s = await ref.fetchScene!({}, ctx);
			assert.equal(s.revision, id === a ? 1 : 0);
			if (id === a) assert.equal(s.scene, input.scene);
		});
});

it("a different session's agent only sees the one shared canvas, until revoked", async () => {
	const session = ids.session("visitor");
	const workspace = await k.workspace(session);
	const other = await k.workspace(ids.session("author"));
	const thing = await k.thingIn(other);
	const sibling = await k.thingIn(other);
	const party = { kind: "agent", session } as const;
	const entry = (await k.worker(session))
		.contributions(MentionExpanders)
		.flatMap((c) => c.value)
		.find((c) => c.type.name === String(Canvas.name));
	assert.ok(entry);
	const expand = (id: typeof thing) =>
		k.host.root(
			(ctx) =>
				entry.worker.expand({ workspace, thing: id }, {} as ExpandAt, { bytes: 2000, lines: 20, images: 1 }, ctx),
			context,
			{ principal: { kind: "worker", session } },
		);
	assert.equal((await expand(thing)).kind, "unavailable");
	const author = await k.person("Owner", other);
	await k.holding(author, other, thing, async (ref, ctx) => {
		const s = await ref.fetchScene!({}, ctx);
		await ref.save!({ ...s, preview: "/9j/2Q==" }, ctx);
	});
	await k.role(other, thing, party, "viewer");
	const shared = await expand(thing);
	assert.ok(shared.kind === "expanded");
	assert.equal(shared.content[0].type, "image");
	assert.equal((await expand(sibling)).kind, "unavailable");
	await k.holding({ kind: "worker", session }, other, thing, async (ref) => {
		assert.equal(ref.save, undefined);
	});
	await k.role(other, thing, party, undefined);
	assert.equal((await expand(thing)).kind, "unavailable");
});
