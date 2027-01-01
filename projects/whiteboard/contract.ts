// One shareable Excalidraw drawing. No workspace-wide grant is needed to hold one.
import { editor, type IdOf, int, method, obj, participant, type Static, str, viewer } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { whiteboardPlugin as plugin } from "./plugin.ts";

export const editorPath = plugin.route("editor");
export const CanvasView = plugin.view("canvas");
export const Snapshot = obj({
	revision: int({ min: 0 }),
	scene: str({ max: 8 * 1024 * 1024 }),
	preview: str({ max: 1024 * 1024 }),
});
export type Snapshot = Static<typeof Snapshot>;
export const Canvas = plugin.thing("canvas", {
	version: 1,
	make: { atLeast: editor },
	state: { snapshot: Snapshot },
	methods: {
		fetchScene: method(obj({}), Snapshot),
		// Compare-and-swap. Zero is a conflict, never a committed revision.
		save: method(Snapshot, int()),
		thumbnail: method(obj({ revision: int(), preview: str({ max: 1024 * 1024 }) }), int()),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["snapshot", "fetchScene"], atLeast: viewer },
		write: { label: messages.message("tickWrite"), gives: ["read", "save", "thumbnail"], atLeast: participant },
	},
});
export const CanvasId = str<IdOf<typeof Canvas>>();
