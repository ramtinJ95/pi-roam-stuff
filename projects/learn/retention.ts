import {
	bool,
	type Caller,
	type Context,
	type Ctx,
	type FacetHost,
	keyed,
	method,
	obj,
	opt,
	PersonId,
	type PiRoamPrincipal,
	type Self,
	type Static,
	ThingId,
} from "@earendil-works/pi-roam/v1";
import { People, PersonsRemoved } from "@earendil-works/pi-roam/v1/server";
import { Snapshot } from "./contract.ts";
import { learn } from "./plugin.ts";

type Value = Static<typeof Snapshot>;
type Call = Ctx<PiRoamPrincipal>;

// Keep the v1 thingValue owner, key and document format. The local contract now
// owns the document explicitly so it can also visit unopened things on removal.
function personal(name: string) {
	const schema = obj({ value: Snapshot });
	const Documents = learn.document(name, {
		version: 1,
		schema,
		keyed: true,
		persist: true,
		initial: () => ({ value: { revision: 0, json: "{}" } }),
		checkpointWhen: () => true,
	});
	const Store = learn.local(name, {
		version: 2,
		params: {},
		members: {
			values: keyed(schema),
			save: method(obj({ thing: ThingId, value: Snapshot, by: opt(PersonId) }), bool()),
			retire: method(obj({ thing: ThingId })),
		},
	});
	function serve(host: FacetHost<PiRoamPrincipal>) {
		host.serve(Store, (_, self) => {
			const values = self.document(Documents);
			const people = self.get(People, {});
			function forget(key: string, persons: readonly string[], ctx: Context) {
				return values.change(
					key,
					(draft) => {
						const rows = JSON.parse(draft.value.json);
						let changed = false;
						for (const id of persons) {
							if (!Object.hasOwn(rows, id)) continue;
							delete rows[id];
							changed = true;
						}
						if (changed) draft.value = { json: JSON.stringify(rows), revision: draft.value.revision + 1 };
					},
					ctx,
				);
			}
			self.contribute(PersonsRemoved, async (persons, ctx) => {
				for await (const key of values.keys(ctx)) await forget(key, persons, ctx);
			});
			return {
				values,
				save: async ({ thing, value, by }, ctx) => {
					const saved = await values.change(
						thing,
						(draft) => {
							if (draft.value.revision + 1 !== value.revision) return false;
							draft.value = value;
							return true;
						},
						ctx,
					);
					// A person's already admitted opt-in can race the removal step.
					if (saved && by && !(await people.named({ person: by }, ctx))) await forget(thing, [by], ctx);
					return saved;
				},
				retire: async ({ thing }, ctx) => {
					await values.retire(thing, ctx);
					return null;
				},
			};
		});
	}
	return {
		serve,
		deleted: async (thing: ThingId, ctx: Call) => {
			await (await ctx.get(Store, {})).retire({ thing }, ctx);
		},
		at(self: Self<PiRoamPrincipal>, thing: ThingId, caller: Caller) {
			const by = caller.kind === "person" ? caller.person : undefined;
			const store = self.get(Store, {});
			const value = self.derive([store.values.at(thing)], ([row]) => row.value);
			return {
				value,
				async update(change: (old: Value) => Value, ctx: Call) {
					// Retry on a concurrent edit or purge, never replay the stale dictionary.
					for (;;) {
						const old = value.value;
						const next = change(old);
						if (next === old) return;
						if (next.revision !== old.revision + 1) throw new Error("Missing private store revision.");
						if (await store.save({ thing, value: next, by }, ctx)) return;
					}
				},
			};
		},
	};
}

export const References = personal("references");
export const Learning = personal("learning");
