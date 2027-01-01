export type Size = { width: number; height: number };
export type Crop = Size & { x: number; y: number };
export const maxFigureLength = 1_000_000;
const prefix = "data:image/jpeg;base64,";

function invalid(): never {
	throw new Error("Expected a complete JPEG snapshot from the figure picker.");
}

// The server needs dimensions independent of the tutor or upload metadata.
// Check JPEG framing and bounds, not entropy decoding. For uploads accept
// one baseline canvas scan only, without orientation metadata or trailers.
// For a local file, stop after the first frame header, before bitmap decode.
function jpeg(bytes: Uint8Array, snapshot: boolean): Size {
	if (bytes[0] !== 255 || bytes[1] !== 216) invalid();
	const word = (index: number) => bytes[index] * 256 + bytes[index + 1];
	let dimensions: Size | undefined;
	let quant = false,
		huffman = false;
	for (let i = 2; i + 4 < bytes.length; ) {
		if (bytes[i++] !== 255) invalid();
		while (bytes[i] === 255) i++;
		const marker = bytes[i++];
		const length = word(i);
		if (length < 2 || i + length > bytes.length) invalid();
		if (marker === 192 || (!snapshot && (marker === 193 || marker === 194))) {
			if (dimensions || length < 11 || bytes[i + 2] !== 8 || length !== 8 + 3 * bytes[i + 7]) invalid();
			dimensions = { width: word(i + 5), height: word(i + 3) };
			if (!snapshot) return dimensions;
		} else if (marker === 218) {
			if (!dimensions || !quant || !huffman || length < 8 || length !== 6 + 2 * bytes[i + 2]) invalid();
			const end = bytes.length - 2;
			if (i + length >= end || word(end) !== 0xffd9) invalid();
			for (let j = i + length; j < end; j++) {
				if (bytes[j] !== 255) continue;
				const code = bytes[++j];
				if (code !== 0 && (code < 208 || code > 215)) invalid();
			}
			return dimensions;
		} else if (marker === 219) quant = true;
		else if (marker === 196) huffman = true;
		else if (snapshot && ![224, 226, 221].includes(marker)) invalid();
		i += length;
	}
	return invalid();
}

export function figureSize(dataUrl: string): Size {
	if (typeof dataUrl !== "string" || dataUrl.length > maxFigureLength || !dataUrl.startsWith(prefix)) invalid();
	const data = dataUrl.slice(prefix.length);
	if (data.length % 4 || !/^[a-zA-Z0-9+/]+={0,2}$/.test(data)) invalid();
	const bytes = atob(data);
	const view = new Uint8Array(bytes.length);
	for (let i = 0; i < bytes.length; i++) view[i] = bytes.charCodeAt(i);
	const size = jpeg(view, true);
	if (Math.min(size.width, size.height) < 48 || Math.max(size.width, size.height) > 1600)
		throw new Error("Snapshot dimensions must be 48–1600 px per side. Adjust the crop.");
	return size;
}

export function checkRaster(header: Uint8Array): Size {
	const u32 = (i: number) => new DataView(header.buffer, header.byteOffset, header.byteLength).getUint32(i);
	let size: Size;
	if (
		header.length >= 24 &&
		u32(0) === 0x89504e47 &&
		u32(4) === 0x0d0a1a0a &&
		u32(8) === 13 &&
		u32(12) === 0x49484452
	) {
		size = { width: u32(16), height: u32(20) };
	} else if (header[0] === 255 && header[1] === 216) {
		size = jpeg(header, false);
	} else throw new Error("Choose a PNG, JPEG or PDF.");
	if (
		Math.min(size.width, size.height) < 48 ||
		Math.max(size.width, size.height) > 10000 ||
		size.width * size.height > 24_000_000
	)
		throw new Error("Choose an image at least 48 px per side, up to 10,000 px per side and 24 megapixels.");
	return size;
}

export function cropArea(size: Size, x: number, y: number, x2: number, y2: number): Crop {
	function axis(a: number, b: number, end: number) {
		const length = Math.min(end, Math.max(48, Math.round(Math.abs(b - a))));
		const start = Math.min(end - length, Math.max(0, Math.round(Math.min(a, b))));
		return [start, length];
	}
	const [left, width] = axis(x, x2, size.width);
	const [top, height] = axis(y, y2, size.height);
	return { x: left, y: top, width, height };
}

export function snapshotSize(crop: Crop, limit = 1600): Size {
	const scale = Math.min(1, limit / Math.max(crop.width, crop.height));
	const width = Math.round(crop.width * scale),
		height = Math.round(crop.height * scale);
	if (Math.min(width, height) < 48) throw new Error("This crop is too narrow. Include a larger area.");
	return { width, height };
}

// Only the selected pixels, never the source file, enter this encoding loop.
// Return the accepted bytes unchanged to both the preview and the save action.
export function encodeSnapshot(crop: Crop, encode: (size: Size, quality: number) => string): string {
	for (const limit of [1600, 1200, 900]) {
		const size = snapshotSize(crop, limit);
		for (const quality of [0.9, 0.72]) {
			const dataUrl = encode(size, quality);
			if (dataUrl.length > maxFigureLength) continue;
			const actual = figureSize(dataUrl);
			if (actual.width !== size.width || actual.height !== size.height)
				throw new Error("Encoded dimensions do not match this crop.");
			return dataUrl;
		}
		if (Math.max(size.width, size.height) <= 900) break;
	}
	throw new Error("Snapshot is too large. Crop to a smaller region.");
}
