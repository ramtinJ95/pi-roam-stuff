// Helpers for the compact agent view and native Excalidraw relationships.
import type { Snapshot } from "./contract.ts";

function sample(points: unknown) {
	if (!Array.isArray(points)) return;
	if (points.length <= 64) return points;
	// Preserve the shape and both endpoints even before an editor renders the JPEG.
	return Array.from({ length: 64 }, (_, i) => points[Math.round((i * (points.length - 1)) / 63)]);
}

export type Linked = {
	text?: string;
	fileId?: string;
	id: string;
	frameId?: string | null;
	containerId?: string | null;
	startBinding?: { elementId: string } | null;
	endBinding?: { elementId: string } | null;
	boundElements?: { id: string }[] | null;
	version?: number;
	versionNonce?: number;
	updated?: number;
};

// Never delete a user's label or connector implicitly. Detach it in place.
export function removeElements<T extends Linked>(elements: T[], ids: string[]) {
	const removed = new Set(ids);
	const kept = elements.filter((e) => !removed.has(e.id));
	if (elements.length - kept.length !== ids.length) throw new Error("Supply valid unique ids.");
	if (!removed.size) return kept;
	for (const e of kept) {
		let changed = false;
		for (const key of ["frameId", "containerId"] as const) {
			const id = e[key];
			if (id && removed.has(id)) {
				e[key] = null;
				changed = true;
			}
		}
		for (const key of ["startBinding", "endBinding"] as const) {
			const binding = e[key];
			if (binding && removed.has(binding.elementId)) {
				e[key] = null;
				changed = true;
			}
		}
		if (e.boundElements?.some((b) => removed.has(b.id))) {
			e.boundElements = e.boundElements.filter((b) => !removed.has(b.id));
			changed = true;
		}
		if (changed) {
			e.version = (e.version ?? 1) + 1;
			e.versionNonce = Math.floor(Math.random() * 2147483647);
			e.updated = Date.now();
		}
	}
	return kept;
}

export function overview(s: Snapshot, start = 0, limit = 40000) {
	const { elements } = JSON.parse(s.scene);
	const items = [];
	let bytes = 0;
	const encoder = new TextEncoder();
	for (const e of elements.slice(start)) {
		const { id, type, x, y, width, height, text, angle, strokeColor, backgroundColor, points } = e;
		const item = {
			id,
			type,
			x,
			y,
			width,
			height,
			text: typeof text === "string" ? text.slice(0, 4000) : undefined,
			angle,
			strokeColor,
			backgroundColor,
			points: sample(points),
			sampled: points?.length > 64 ? true : undefined,
		};
		bytes += encoder.encode(JSON.stringify(item)).length + 1;
		if (bytes > limit) {
			// A legacy oversized item must not trap a read at the same offset.
			if (!items.length && limit === 40000) items.push({ truncated: true, position: start });
			break;
		}
		items.push(item);
	}
	const next = start + items.length;
	return { revision: s.revision, items: JSON.stringify(items), ...(next < elements.length ? { next } : {}) };
}
