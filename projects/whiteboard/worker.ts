// Tool and @mention access always use the calling agent's ticks on this exact thing.
import {
	arr,
	defineFacet,
	int,
	lit,
	num,
	obj,
	oneOf,
	opt,
	type Static,
	str,
	uuidv7,
	WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	makeAsAgents,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { thingMention } from "@earendil-works/pi-roam/v1/worker/mentions";
import { Canvas, CanvasId, type Snapshot } from "./contract.ts";
import { overview, removeElements } from "./scene.ts";

const coord = num({ min: -1000000, max: 1000000 });
const Mark = obj({
	type: oneOf("rectangle", "ellipse", "diamond", "text", "arrow", "line"),
	x: coord,
	y: coord,
	width: opt(coord),
	height: opt(coord),
	text: opt(str({ min: 1, max: 4000 })),
	fontSize: opt(num({ min: 8, max: 200 })),
	stroke: opt(str({ max: 32 })),
	fill: opt(str({ max: 32 })),
});

// Native Excalidraw records, including unbound connectors with signed deltas.
function element(m: Static<typeof Mark>) {
	const linear = m.type === "line" || m.type === "arrow";
	const size = m.fontSize ?? 20;
	const label = m.type === "text";
	if (label && !m.text) throw new Error("Text needs text.");
	const lines = m.text?.split("\n") ?? [];
	const width = m.width ?? 160,
		height = m.height ?? (linear ? 0 : 90);
	const now = Date.now();
	return {
		id: uuidv7(),
		type: m.type,
		x: m.x,
		y: m.y,
		width: label ? Math.max(...lines.map((l) => l.length)) * size * 0.65 : Math.abs(width),
		height: label ? size * 1.25 * lines.length : Math.abs(height),
		angle: 0,
		strokeColor: m.stroke ?? "#1e1e1e",
		backgroundColor: m.fill ?? "transparent",
		fillStyle: "solid",
		strokeWidth: 2,
		strokeStyle: "solid",
		roughness: 1,
		opacity: 100,
		groupIds: [],
		frameId: null,
		index: null,
		roundness: null,
		seed: Math.floor(Math.random() * 2147483647),
		version: 1,
		versionNonce: now % 2147483647,
		isDeleted: false,
		boundElements: null,
		updated: now,
		link: null,
		locked: false,
		...(linear
			? {
					points: [
						[0, 0],
						[width, height],
					],
					startBinding: null,
					endBinding: null,
					startArrowhead: null,
					endArrowhead: m.type === "arrow" ? "arrow" : null,
				}
			: {}),
		...(label
			? {
					text: m.text,
					originalText: m.text,
					fontFamily: 5,
					fontSize: size,
					textAlign: "left",
					verticalAlign: "top",
					lineHeight: 1.25,
					autoResize: true,
					containerId: null,
				}
			: {}),
	};
}

function picture(s: Snapshot) {
	return s.preview ? { type: "image" as const, mimeType: "image/jpeg", data: s.preview } : undefined;
}
export default defineFacet((_host, self) => {
	thingMention(self, Canvas, {
		expand: async (ref, budget, ctx) => {
			const reader = withTicks(ref, "read");
			if (!reader) return { kind: "unavailable" } as const;
			const s = await reader.fetchScene({}, ctx);
			const summary = overview(s, 0, budget.bytes - 100);
			const image = picture(s);
			return {
				kind: "expanded" as const,
				content: [
					...(image && budget.images ? [image] : []),
					{ type: "text" as const, text: `Whiteboard revision ${s.revision}: ${summary.items}` },
				],
				...(summary.next !== undefined ? { cut: "Read the canvas for more elements." } : {}),
			};
		},
	});
	thingTools(self, Canvas, {
		description: "Whiteboard: shared Excalidraw canvases. Make, read visually, draw.",
		instructions:
			"Use a canvas id from things, a mention or make. Open it with things.open. For another project's agent, have the owner share the specific canvas with that session's agents first. Read before drawing. Images are editor previews; after tool edits rely on the element list until refreshed.",
		tools: ({ here }) => [
			defineTool({
				name: "make",
				description: "Make a blank canvas in workspace (project id) or here. Returns canvas id.",
				parameters: obj({ name: str({ min: 1, max: 200 }), workspace: opt(WorkspaceId) }),
				structuredOutputSchema: obj({ canvas: CanvasId }),
				execute: async ({ name, workspace }, _api, context) =>
					answered({
						canvas: await chord(
							(ctx) => makeAsAgents(here, workspace, Canvas, { name, input: {} }, ctx),
							context,
						),
					}),
			}),
			defineTool({
				name: "read",
				description:
					"Read drawing as compact JSON items and optional JPEG image. Long paths have sampled points relative to x,y. Pass next as start for more.",
				parameters: obj({ canvas: CanvasId, start: opt(int({ min: 0 })) }),
				replay: "safe",
				structuredOutputSchema: obj({
					revision: int(),
					items: str(),
					next: opt(int()),
					image: opt(obj({ type: lit("image"), data: str(), mimeType: str() })),
				}),
				execute: async ({ canvas, start }, _api, context) => {
					const s = await chord(
						async (ctx) => (await getThingWith(Canvas, canvas, "read", ctx)).fetchScene({}, ctx),
						context,
					);
					const image = start ? undefined : picture(s);
					const summary = overview(s, start);
					return {
						output: [...(image ? [image] : []), { type: "text" as const, text: JSON.stringify(summary) }],
						structuredOutput: { ...summary, ...(image ? { image } : {}) },
					};
				},
			}),
			defineTool({
				name: "draw",
				description:
					"Append shapes and/or remove ids at revision from read. x,y top left; width,height signed deltas for arrows/lines. Text requires text. Colors CSS hex.",
				parameters: obj({
					canvas: CanvasId,
					revision: int({ min: 0 }),
					add: opt(arr(Mark, { max: 200 })),
					remove: opt(arr(str(), { max: 200 })),
				}),
				structuredOutputSchema: obj({ revision: int(), ids: arr(str()) }),
				execute: async ({ canvas, revision, add = [], remove = [] }, _api, context) =>
					chord(async (ctx) => {
						const ref = await getThingWith(Canvas, canvas, "write", ctx);
						const s = await ref.fetchScene({}, ctx);
						if (s.revision !== revision) throw new Error("Canvas changed. Read again.");
						const data = JSON.parse(s.scene);
						const added = add.map(element);
						const retained = removeElements(data.elements, remove);
						if (!added.length && !remove.length) throw new Error("Supply shapes or valid unique ids.");
						data.elements = [...retained, ...added];
						const used = new Set(retained.map((e: { fileId?: string }) => e.fileId));
						data.files = Object.fromEntries(Object.entries(data.files).filter(([id]) => used.has(id)));
						const result = await ref.save({ revision, scene: JSON.stringify(data), preview: "" }, ctx);
						if (!result) throw new Error("Canvas changed. Read again.");
						return answered({ revision: result, ids: added.map((e) => e.id) });
					}, context),
			}),
		],
	});
});
