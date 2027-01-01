import assert from "node:assert/strict";
import { it } from "node:test";
import { type Linked, overview, removeElements } from "../scene.ts";
import { validate } from "../server.ts";

function snapshot(elements: unknown[]) {
	return { revision: 0, preview: "", scene: JSON.stringify({ elements, files: {}, appState: {} }) };
}
const original = { x: 0, y: 0, width: 120, height: 30, id: "label", type: "text", text: "Hello" };
it("rejects malformed labels, point arrays and IDs before persisting them", () => {
	validate(snapshot([original]));
	for (const invalid of [{ text: 123 }, { id: "a".repeat(257) }, { type: "freedraw", points: [[2, "x"]] }]) {
		assert.throws(() => validate(snapshot([{ ...original, ...invalid }])), /Invalid Excalidraw/);
	}
});
it("keeps the freehand path readable while a preview is unavailable", () => {
	const points = Array.from({ length: 301 }, (_, x) => [x, x % 17]);
	const input = snapshot([{ ...original, type: "freedraw", points }]);
	validate(input);
	const [item] = JSON.parse(overview(input).items);
	assert.equal(item.points.length, 64);
	assert.deepEqual(item.points[0], points[0]);
	assert.deepEqual(item.points.at(-1), points.at(-1));
});
it("moves past oversized legacy records and reads subsequent items", () => {
	const s = snapshot([{ ...original, id: "x".repeat(50000) }, original]);
	const page = overview(s);
	assert.equal(page.next, 1);
	assert.equal(JSON.parse(overview(s, page.next).items)[0].id, "label");
});
it("detaches arrows, labels and frame members without cascading deletion", () => {
	const elements: Linked[] = [
		{ id: "box", boundElements: [{ id: "label" }, { id: "arrow" }] },
		{ id: "arrow", startBinding: { elementId: "box" }, endBinding: { elementId: "keep" } },
		{ id: "label", text: "Important", containerId: "box" },
		{ id: "keep", frameId: "frame", boundElements: [{ id: "arrow" }] },
		{ id: "frame" },
	];
	const kept = removeElements(elements, ["frame", "box"]);
	assert.equal(kept.length, 3);
	assert.deepEqual(kept[0].startBinding, null);
	assert.equal(kept[0].endBinding?.elementId, "keep");
	assert.deepEqual(kept[1].containerId, null);
	assert.equal(kept[1].text, "Important");
	assert.equal(kept[2].frameId, null);
	assert.deepEqual(removeElements(kept, ["arrow"])[1].boundElements, []);
	assert.throws(() => removeElements(kept, ["label", "label"]), /unique/);
});
