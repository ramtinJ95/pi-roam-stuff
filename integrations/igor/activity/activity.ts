import { method, nul, obj, oneOf, Server, SessionId, str } from "@earendil-works/pi-roam/v1";
import { feedPlugin } from "./plugin.ts";

// No workspace, actor, thread, arbitrary post body or mention list on the wire.
export const Activity = feedPlugin.remote("activity", {
	version: 2, params: {}, hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	state: {},
	methods: {
		publish: method(obj({
			kind: oneOf("work", "milestone", "review", "blocked"),
			summary: str({ max: 360 }), run: str({ min: 1, max: 64 }),
		}), nul()),
	},
});
