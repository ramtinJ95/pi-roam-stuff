import { arr, checkValue, int, lit, obj, oneOf, opt, type Static, str, union } from "@earendil-works/pi-roam/v1";

const coord = int({ min: 0, max: 1600 });
const point = { x: coord, y: coord, color: opt(oneOf("ink", "blue", "teal", "red", "violet")) };
const mark = union([
	obj({ ...point, kind: lit("label"), text: str({ min: 1, max: 48 }) }),
	obj({ ...point, kind: lit("box"), w: coord, h: coord }),
	obj({ ...point, kind: lit("circle"), r: coord }),
	obj({ ...point, kind: oneOf("line", "arrow"), x2: coord, y2: coord }),
]);
const size = int({ min: 48, max: 1600 });
export const VisualSpec = obj({
	title: str({ min: 1, max: 120 }),
	description: str({ min: 1, max: 600 }),
	width: size,
	height: size,
	figure: opt(str({ min: 1, max: 120 })),
	marks: arr(mark, { min: 1, max: 64 }),
});
export type VisualSpec = Static<typeof VisualSpec>;
export type Mark = VisualSpec["marks"][number];
type Label = Extract<Mark, { kind: "label" }>;
type Bounds = { left: number; top: number; right: number; bottom: number };

// Shared by SVG and validation. Fixed textLength makes bounds independent of
// the client's fonts. Reserve extra advance for wide scripts and symbols.
export function labelBounds({ x, y, text }: Label): Bounds {
	let width = 16;
	for (const glyph of text) width += glyph.codePointAt(0)! < 0x1100 ? 10 : 18;
	return { left: x - width / 2, top: y - 16, right: x + width / 2, bottom: y + 16 };
}

function bounds(m: Mark): Bounds {
	const { x, y } = m;
	switch (m.kind) {
		case "label":
			return labelBounds(m);
		case "box":
			return { left: x, top: y, right: x + m.w, bottom: y + m.h };
		case "circle":
			return { left: x - m.r, top: y - m.r, right: x + m.r, bottom: y + m.r };
		default:
			return {
				left: Math.min(x, m.x2),
				top: Math.min(y, m.y2),
				right: Math.max(x, m.x2),
				bottom: Math.max(y, m.y2),
			};
	}
}

// A label may sit inside a shape, but never hide its boundary or obscure
// an arrow. For a segment the third separating axis is its normal.
function touches(m: Mark, rect: Bounds) {
	const gap = m.kind === "arrow" ? 8 : 4;
	const l = rect.left - gap,
		t = rect.top - gap,
		r = rect.right + gap,
		b = rect.bottom + gap;
	const a = bounds(m);
	if (a.left >= r || a.right <= l || a.top >= b || a.bottom <= t) return false;
	const { x, y } = m;
	switch (m.kind) {
		case "label":
			return true;
		case "box":
			return a.left > l || a.top > t || a.right < r || a.bottom < b;
		case "circle": {
			const near = Math.hypot(Math.max(l - x, 0, x - r), Math.max(t - y, 0, y - b));
			const far = Math.hypot(Math.max(x - l, r - x), Math.max(y - t, b - y));
			return near <= m.r && m.r <= far;
		}
		default: {
			const dx = m.x2 - x,
				dy = m.y2 - y;
			const distance = Math.abs(dx * (t + b - 2 * y) - dy * (l + r - 2 * x));
			return distance <= Math.abs(dx) * (b - t) + Math.abs(dy) * (r - l);
		}
	}
}
function revise(reason: string): never {
	throw new Error(`Revise visual: ${reason}`);
}
function readable(value: string) {
	return !!value.trim() && !/[\p{Cc}\u2028-\u202e\u2066-\u2069]/u.test(value) && /[^\p{Cf}\s]/u.test(value);
}

export function validateVisual(spec: VisualSpec): void {
	const problem = checkValue(VisualSpec, spec);
	if (problem) revise(problem);
	const { title, description, width, height, marks } = spec;
	if (!readable(title) || !readable(description))
		revise("give a short title and a plain-text description of the relationship.");
	if (spec.figure !== undefined && !/^[a-zA-Z0-9_-]+$/.test(spec.figure)) revise("use the saved figure ID.");
	if (!spec.figure && !marks.some((m) => m.kind !== "label")) revise("include a shape or connector, not just text.");
	for (const [i, m] of marks.entries()) {
		const where = `mark ${i + 1} (${m.kind})`;
		if (m.kind === "label" && !readable(m.text)) revise(`${where} needs visible, single-line text.`);
		if (m.kind === "box" && Math.min(m.w, m.h) < 12) revise(`${where} needs width and height ≥12.`);
		if (m.kind === "circle" && m.r < 6) revise(`${where} needs radius ≥6.`);
		if (m.kind === "line" || m.kind === "arrow") {
			const min = m.kind === "arrow" ? 20 : 8;
			if (Math.hypot(m.x2 - m.x, m.y2 - m.y) < min) revise(`${where} needs length ≥${min}.`);
		}
		const { left, top, right, bottom } = bounds(m);
		const margin = m.kind === "arrow" ? 8 : 4;
		if (left < margin || top < margin || right > width - margin || bottom > height - margin)
			revise(
				`${where} spans (${left},${top})–(${right},${bottom}); fit it inside ${width}×${height} with ${margin}px margin.`,
			);
	}
	for (const [i, label] of marks.entries()) {
		if (label.kind !== "label") continue;
		const rect = labelBounds(label);
		for (const [j, m] of marks.entries()) {
			if (i !== j && touches(m, rect))
				revise(
					`label ${i + 1} (${rect.right - rect.left}×32 at center ${label.x},${label.y}) overlaps mark ${j + 1} (${m.kind}). Move or shorten it; allow 4px clearance, 8px for arrows.`,
				);
		}
	}
}

export const visualGuide =
	"For spatial relationships provide visual:{title,description,width,height,marks}. Describe what to notice in words. Use integer pixels from top left, e.g. 640×320. Up to 64 marks with x,y and optional color ink/blue/teal/red/violet. kind: box (top left,w,h), circle (center,r), line or arrow (to x2,y2), label (center,text; allow 16+10 per Latin character ×32). Keep 4px margin and label clearance (8 for arrows); never cross a label. For annotations inspect the saved image first, set visual.figure to its ID and use its exact dimensions. Never send markup, URLs or image data as marks. On rejection adjust the indicated marks and retry.";
