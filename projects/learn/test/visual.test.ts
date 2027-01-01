import assert from "node:assert/strict";
import { it } from "node:test";
import { checkValue } from "@earendil-works/pi-roam/v1";
import { labelBounds, type Mark, VisualSpec, validateVisual, visualGuide } from "../visual.ts";
import { checkRaster, cropArea, encodeSnapshot, figureSize, maxFigureLength, snapshotSize } from "../visual-image.ts";

const label: Mark = { kind: "label", x: 130, y: 110, text: "Input" };
const arrow: Mark = { kind: "arrow", x: 226, y: 110, x2: 390, y2: 110, color: "blue" };
const example: VisualSpec = {
	title: "Inputs",
	description: "The input feeds the model.",
	width: 640,
	height: 240,
	marks: [
		{ kind: "box", x: 40, y: 70, w: 180, h: 80 },
		label,
		arrow,
		{ kind: "box", x: 400, y: 70, w: 180, h: 80 },
		{ kind: "label", x: 490, y: 110, text: "Model" },
	],
};
it("allows a complete diagram and an annotation, and explains how to retry", () => {
	assert.equal(checkValue(VisualSpec, example), undefined);
	validateVisual(example);
	validateVisual({ ...example, figure: "figure-1", marks: [label] });
	assert.match(visualGuide, /retry/);
});

it("admits only bounded declarative marks, never SVG nodes or style/URL fields", () => {
	for (const bad of [
		{ kind: "foreignObject", x: 42, y: 40 },
		{ ...arrow, color: "url(https://example.invalid)" },
		{ ...arrow, style: "display:none" },
		{ ...label, onload: "alert(1)" },
		{ ...arrow, x2: Infinity },
		{ ...arrow, x: 1.5 },
		{ ...arrow, x: -2 },
		{ ...arrow, y2: undefined },
		{ ...label, text: "a".repeat(49) },
	]) {
		assert.throws(() => validateVisual({ ...example, marks: [bad] as Mark[] }), /Revise visual:/);
	}
	for (const change of [
		{ title: "   " },
		{ description: "\n" },
		{ figure: "https://example.invalid" },
		{ width: 1601 },
		{ height: 47 },
		{ marks: [] },
		{ marks: Array(65).fill(arrow) },
		{ marks: [label] },
		{ marks: [arrow, { ...label, text: "\u200B" }] },
		{ marks: [arrow, { ...label, text: "x\ny" }] },
	]) {
		assert.throws(() => validateVisual({ ...example, ...change }), /Revise visual:/);
	}
});

it("rejects clipped and vanishing marks with actionable coordinates", () => {
	for (const mark of [
		{ kind: "circle", x: 22, y: 33, r: 19 },
		{ kind: "box", x: 8, y: 20, w: 630, h: 24 },
		{ ...arrow, x2: 637 },
		{ ...label, x: 28 },
	] satisfies Mark[]) {
		assert.throws(
			() => validateVisual({ ...example, figure: "figure-1", marks: [mark] }),
			/mark 1 .*fit it inside 640×240/,
		);
	}
	for (const mark of [
		{ kind: "circle", x: 100, y: 100, r: 5 },
		{ kind: "box", x: 80, y: 40, w: 100, h: 0 },
		{ kind: "line", x: 45, y: 30, x2: 45, y2: 30 },
		{ ...arrow, x2: 240 },
	] satisfies Mark[]) {
		assert.throws(() => validateVisual({ ...example, marks: [mark] }), /mark 1 .*needs/);
	}
});

it("checks label-to-label, segment and shape edges, not just bounding boxes", () => {
	const diagonal: Mark = { kind: "line", x: 30, y: 10, x2: 230, y2: 210 };
	const circle: Mark = { kind: "circle", x: 130, y: 110, r: 70 };
	for (const obstruction of [
		{ ...label, x: 185 },
		{ ...circle, r: 33 },
		{ kind: "box", x: 55, y: 108, w: 120, h: 84 },
		diagonal,
		{ ...arrow, x: 30, x2: 230 },
	] satisfies Mark[]) {
		assert.throws(
			() => validateVisual({ ...example, figure: "figure-1", marks: [label, obstruction] }),
			/label 1 .*overlaps mark 2.*Move/,
		);
	}
	validateVisual({ ...example, marks: [label, circle] });
	validateVisual({ ...example, marks: [label, { ...diagonal, x: 100, x2: 300 }] });
	assert.deepEqual(labelBounds({ ...label, text: "漢字" }), { left: 104, top: 94, right: 156, bottom: 126 });
});

it("repeated cropping remains within the selected page and keeps aspect ratio", () => {
	const size = { width: 4000, height: 3000 };
	const crop = cropArea(size, 3500, 2200, 300, 600);
	assert.deepEqual(crop, { x: 300, y: 600, width: 3200, height: 1600 });
	assert.deepEqual(snapshotSize(crop), { width: 1600, height: 800 });
	assert.deepEqual(snapshotSize(crop, 900), { width: 900, height: 450 });
	const tiny = cropArea(size, 3999, 2999, 4000, 3000);
	assert.deepEqual(tiny, { x: 3952, y: 2952, width: 48, height: 48 });
	assert.deepEqual(snapshotSize(tiny), { width: 48, height: 48 });
	assert.throws(() => snapshotSize({ ...crop, height: 48 }), /too narrow/);
});

// A flat 64×48 baseline JPEG. Each 8×8 block encodes DC(0) and EOB,
// using one single-bit symbol per table.
function jpeg(width = 64, height = 48) {
	const table = [1, ...Array(15).fill(0), 0];
	return Uint8Array.from([
		255,
		216,
		255,
		219,
		0,
		67,
		0,
		...Array(64).fill(1),
		255,
		192,
		0,
		11,
		8,
		height >> 8,
		height,
		width >> 8,
		width,
		1,
		1,
		17,
		0,
		255,
		196,
		0,
		38,
		0,
		...table,
		16,
		...table,
		255,
		218,
		0,
		8,
		1,
		1,
		0,
		0,
		63,
		0,
		...Array(12).fill(0),
		255,
		217,
	]);
}
function data(bytes: Uint8Array) {
	return `data:image/jpeg;base64,${Buffer.from(bytes).toString("base64")}`;
}

it("previews the first bounded encoding at the crop's dimensions without further changes", () => {
	const crop = { x: 150, y: 60, width: 64, height: 48 };
	const url = data(jpeg());
	const large = "x".repeat(maxFigureLength + 1);
	const qualities: number[] = [];
	const preview = encodeSnapshot(crop, (size, quality) => {
		assert.deepEqual(size, { width: 64, height: 48 });
		qualities.push(quality);
		return quality > 0.8 ? large : url;
	});
	assert.equal(preview, url);
	assert.deepEqual(qualities, [0.9, 0.72]);
	assert.throws(() => encodeSnapshot(crop, () => data(jpeg(128))), /dimensions/);
	const widths: number[] = [];
	assert.throws(
		() =>
			encodeSnapshot({ ...crop, width: 3200, height: 1800 }, (size) => {
				widths.push(size.width);
				return large;
			}),
		/too large/,
	);
	assert.deepEqual(widths, [1600, 1600, 1200, 1200, 900, 900]);
});

it("checks uploaded JPEG frames without trusting extensions or tutor metadata", () => {
	assert.deepEqual(figureSize(data(jpeg())), { width: 64, height: 48 });
	assert.throws(() => figureSize(data(jpeg(1601))), /dimensions/);
	assert.throws(() => figureSize(data(jpeg(32))), /dimensions/);
	const malformed = jpeg();
	malformed[4] = 255;
	for (const value of [
		data(malformed),
		data(jpeg().slice(0, -2)),
		data(new Uint8Array([...jpeg(), 0])),
		data(new TextEncoder().encode("<svg/>")),
		data(jpeg()).replace("/jpeg", "/svg+xml"),
		"https://example.invalid/private.jpg",
		data(jpeg()) + "x".repeat(maxFigureLength),
	]) {
		assert.throws(() => figureSize(value), /complete JPEG/);
	}
});

it("preflights raster type and pixel budget before invoking a browser decoder", () => {
	const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 1, 0, 0, 0, 0, 80]);
	assert.deepEqual(checkRaster(png), { width: 256, height: 80 });
	assert.deepEqual(checkRaster(jpeg()), { width: 64, height: 48 });
	assert.throws(() => checkRaster(jpeg(8000, 8000)), /24 megapixels/);
	assert.throws(() => checkRaster(new TextEncoder().encode("<svg/>")), /PNG/);
	png[17] = 1;
	assert.throws(() => checkRaster(png), /10,000/);
});
