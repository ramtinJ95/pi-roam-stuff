import assert from "node:assert/strict";
import { it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
	AllPeople,
	BACKGROUND_CONTEXT as context,
	defineFacet,
	sessionOf,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { ids, kindServer, owner, person } from "@earendil-works/pi-roam/v1/testing";
import { Atlas, Lesson, Snapshot } from "../contract.ts";
import { emptyMemory } from "../memory.ts";
import { learn } from "../plugin.ts";
import { emptyRecall } from "../recall.ts";
import server from "../server.ts";

const root = fileURLToPath(new URL("../dist/learn/", import.meta.url));
const plugin = { name: learn.name, root, server };
const event = {
	id: "s:1",
	at: 1,
	topic: "fractions",
	kind: "quiz",
	outcome: "sound",
	confidence: "high",
	hints: 0,
} as const;

async function waitForRemoval(gone: () => Promise<boolean>) {
	for (let i = 0; i < 200; i++) {
		if (await gone()) return;
		await delay(10);
	}
	assert.fail("private data survived person removal");
}

for (const kind of [Lesson, Atlas]) {
	it(`person removal clears only their private data in ${kind.name}`, async () => {
		const k = await kindServer(plugin, kind, context);
		try {
			const workspace = await k.workspace(ids.session("other"));
			const session = sessionOf(workspace);
			await k.role(workspace, workspace, { kind: "agent", session }, "editor");
			const ann = await person(k, { name: "Ann", in: [workspace] }, context);
			const ben = await person(k, { name: "Ben", in: [workspace] }, context);
			const thing = await k.thingIn(workspace);
			const worker = { kind: "worker" as const, session };
			const lesson = kind === Lesson;
			const history = (answer: string) =>
				JSON.stringify({
					project: "p",
					sources: [
						{ lesson: "prior", title: "Facts", entries: [{ kind: "Answer", item: 1, question: "Why?", answer }] },
					],
				});
			await Promise.all(
				[ann, ben].map(async (principal) => {
					await k.host.root(
						async (ctx) => {
							if (lesson) {
								const ref = withTicks(await ctx.get(Lesson.contract, { workspace, thing }), "write");
								assert.ok(ref);
								await ref.shareHistory({ revision: 0, json: history(principal.name) }, ctx);
							} else {
								const ref = withTicks(await ctx.get(Atlas.contract, { workspace, thing }), "coach");
								assert.ok(ref);
								await ref.track({ enabled: true }, ctx);
							}
						},
						context,
						{ principal },
					);
					if (!lesson)
						await k.host.root(
							async (ctx) => {
								const ref = withTicks(await ctx.get(Atlas.contract, { workspace, thing }), "coach");
								assert.ok(ref);
								assert.equal(await ref.log({ person: principal.person, event }, ctx), true);
							},
							context,
							{ principal: worker },
						);
				}),
			);
			const read = ({ person }: typeof ann) =>
				k.host.root(
					async (ctx) => {
						if (lesson) {
							const ref = withTicks(await ctx.get(Lesson.contract, { workspace, thing }), "write");
							assert.ok(ref);
							return ref.historyFor({ person }, ctx);
						}
						const ref = withTicks(await ctx.get(Atlas.contract, { workspace, thing }), "coach");
						assert.ok(ref);
						return ref.recall({ person }, ctx);
					},
					context,
					{ principal: worker },
				);
			const before = await read(ben);
			assert.deepEqual(
				JSON.parse(before.json),
				lesson ? JSON.parse(history("Ben")) : { version: 1, events: [event] },
			);
			assert.deepEqual(
				JSON.parse((await read(ann)).json),
				lesson ? JSON.parse(history("Ann")) : { version: 1, events: [event] },
			);
			await k.reload();
			await k.host.root(
				async (ctx) => (await ctx.get(AllPeople, {})).removePerson({ person: ann.person }, ctx),
				context,
				{ principal: await owner(k, context) },
			);
			const empty = lesson ? JSON.stringify(emptyRecall()) : "null";
			await waitForRemoval(async () => (await read(ann)).json === empty);
			await k.reload();
			assert.equal((await read(ann)).json, empty);
			assert.deepEqual(await read(ben), before);
		} finally {
			await k.close();
		}
	});
}

it("loads an existing v0.4 learning thingValue without a migration", async () => {
	const legacy = learn.thingValue(Atlas, "learning", {
		version: 1,
		schema: Snapshot,
		empty: { revision: 0, json: "{}" },
	});
	let json = "";
	const previous = defineFacet((host) => {
		thingServer(host, Atlas, {
			values: [legacy],
			making: async ({ thing }, ctx) => {
				await legacy.start(thing, { revision: 1, json }, ctx);
			},
			implement: () => {
				throw new Error("seed only");
			},
		});
	});
	const k = await kindServer({ ...plugin, server: previous }, Atlas, context);
	try {
		const learner = await k.person("Ben");
		json = JSON.stringify({ [learner.person]: emptyMemory() });
		const thing = await k.thingIn(k.pi);
		await k.world.reload(learn.name, context, server);
		await k.holding(learner, k.pi, thing, async (ref) => {
			const read = withTicks(ref, "read");
			assert.ok(read);
			assert.deepEqual(JSON.parse(read.progress.value.json), emptyMemory());
		});
	} finally {
		await k.close();
	}
});
