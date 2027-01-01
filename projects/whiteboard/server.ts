// The host persists each canvas and retires its data with the thing.
import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { Http, thingServer } from "@earendil-works/pi-roam/v1/server";
import { Canvas, editorPath, Snapshot } from "./contract.ts";
import editorHTML from "./generated/editor.js";
import { whiteboardPlugin } from "./plugin.ts";

const Value = whiteboardPlugin.thingValue(Canvas, "drawing", {
	version: 1,
	schema: Snapshot,
	empty: { revision: 0, scene: '{"elements":[],"files":{},"appState":{}}', preview: "" },
});

function record(value: unknown) {
	return !!value && typeof value === "object" && !Array.isArray(value);
}
function validPoint(p: unknown) {
	return Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
}
export function validate({ scene, preview }: Snapshot) {
	const data = JSON.parse(scene);
	if (
		!Array.isArray(data?.elements) ||
		data.elements.length > 20000 ||
		!record(data.files) ||
		!record(data.appState) ||
		new TextEncoder().encode(scene).length > 8 * 1024 * 1024
	)
		throw new Error("Invalid scene or drawing exceeds 8 MiB.");
	const ids = new Set<string>();
	for (const element of data.elements) {
		if (
			typeof element?.id !== "string" ||
			!element.id.length ||
			element.id.length > 256 ||
			ids.has(element.id) ||
			typeof element.type !== "string" ||
			element.type.length > 64 ||
			((element.type === "text" || element.text !== undefined) && typeof element.text !== "string") ||
			(element.angle !== undefined && !Number.isFinite(element.angle)) ||
			[element.strokeColor, element.backgroundColor].some(
				(c) => c !== undefined && (typeof c !== "string" || c.length > 256),
			) ||
			((["line", "arrow", "freedraw"].includes(element.type) || element.points !== undefined) &&
				(!Array.isArray(element.points) || !element.points.length || !element.points.every(validPoint))) ||
			(element.boundElements != null &&
				(!Array.isArray(element.boundElements) ||
					!element.boundElements.every((b: { id?: unknown }) => typeof b?.id === "string"))) ||
			![element.x, element.y, element.width, element.height].every(Number.isFinite)
		)
			throw new Error("Invalid Excalidraw element.");
		ids.add(element.id);
	}
	validatePreview(preview);
}
function validatePreview(preview: string) {
	if (preview && (!preview.startsWith("/9j/") || /[^a-zA-Z0-9+/=]/.test(preview)))
		throw new Error("Invalid JPEG preview.");
}

export default defineFacet((host) => {
	// srcdoc inherits Roam's script CSP. Serve only the static, offline editor as a
	// separate sandboxed document. No canvas, sign-in or user content on this route.
	contribute(host, whiteboardPlugin.id("editor-frame"), (self) => {
		self.contribute(Http, {
			csp: { "frame-src": ["'self'"] },
			routes: {
				[`GET ${editorPath}`]: {
					public: true,
					handler: async (request) => {
						const ancestors = request.framer ? `'self' ${request.framer}` : "'self'";
						return {
							kind: "html",
							body: editorHTML,
							headers: {
								"Content-Security-Policy": [
									"default-src 'none'",
									"sandbox allow-scripts allow-downloads",
									"style-src 'unsafe-inline'",
									"script-src 'unsafe-inline' 'wasm-unsafe-eval'",
									"font-src data: blob:",
									"img-src data: blob:",
									"connect-src data: blob:",
									"worker-src blob:",
									"base-uri 'none'",
									"form-action 'none'",
									`frame-ancestors ${ancestors}`,
								].join("; "),
								...(request.framer ? {} : { "X-Frame-Options": "SAMEORIGIN" }),
								"Referrer-Policy": "no-referrer",
							},
						};
					},
				},
			},
		});
	});
	thingServer(host, Canvas, {
		values: [Value],
		implement: ({ thing, self }) => {
			const drawing = Value.at(self, thing);
			return {
				snapshot: () => drawing.value,
				fetchScene: async () => drawing.value.value,
				// Editor-generated image for a tool edit. Never advance the scene revision.
				thumbnail: async ({ revision, preview }, ctx) => {
					validatePreview(preview);
					await drawing.update(
						(current) => (current.revision === revision && !current.preview ? { ...current, preview } : current),
						ctx,
					);
					return revision;
				},
				save: async (input, ctx) => {
					validate(input);
					let committed = 0;
					await drawing.update((current) => {
						if (current.revision !== input.revision) return current;
						committed = current.revision + 1;
						return { ...input, revision: committed };
					}, ctx);
					return committed;
				},
			};
		},
	});
});
