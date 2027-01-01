import { BACKGROUND_CONTEXT as ctx, uuidv7 } from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import { Studio } from "../contract.ts";
export async function connect(h, lesson, person, name, at) {
	await h.held(lesson, () => true, ctx);
	const pair = await h.host.root(
		async (c) => (await c.get(Studio, { session: h.session })).enter({ lesson, at }, c),
		ctx,
	);
	const sections = new Map(),
		results = [];
	let messages = [];
	return {
		pair,
		phase: async () => {
			const agent = await (await (await h.harness(ctx)).durable.conversation(conversationId(pair.tutor), ctx)).agent(
				ctx,
			);
			return ["probe", "teach", "practice"].find((p) =>
				agent.tools.some((t) => t.name === `ramtin__learn__lesson__${p}`),
			);
		},
		sections: () => sections,
		results: () => results,
		messages: () => messages,
		ask: async (text, context, key = pair.tutor, author = { kind: "person", person, name }) => {
			const open = await h.harness(context);
			const id = await open.submit(key, { text, requestId: uuidv7(), author }, context);
			const settled = await (await open.durable.submission(id, context)).wait(context);
			const conversation = await open.durable.conversation(conversationId(key), context);
			const entries = await conversation.entries({ order: "ascending" }, 1000, undefined, context);
			messages = entries.items.flatMap((e) => e.model ?? []);
			sections.clear();
			results.length = 0;
			for (const m of messages) {
				if (m.role === "system")
					for (const [k, v] of Object.entries(m.sections ?? {}))
						if (v === null) sections.delete(k);
						else sections.set(k, v);
				if (m.role === "toolResult") results.push({ text: m.content.map((p) => p.text ?? "").join("") });
			}
			return settled;
		},
	};
}
