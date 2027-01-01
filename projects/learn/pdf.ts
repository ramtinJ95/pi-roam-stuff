import { getDocument } from "./generated/pdf.js";

async function openPdf(file: File) {
	if (file.size > 25 * 1024 * 1024) throw new Error("Choose a PDF up to 25 MiB.");
	const data = new Uint8Array(await file.arrayBuffer());
	if (!new TextDecoder().decode(data.subarray(0, 5)).startsWith("%PDF-")) throw new Error("Expected a PDF.");
	return getDocument({
		data,
		useWorkerFetch: false,
		useWasm: false,
		maxImageSize: 16_000_000,
		enableXfa: false,
		stopAtErrors: true,
	});
}

export async function renderPage(file: File, page: number) {
	const task = await openPdf(file);
	try {
		const doc = await task.promise;
		if (!Number.isInteger(page) || page < 1 || page > doc.numPages)
			throw new Error(`Choose a page from 1 to ${doc.numPages}.`);
		const sheet = await doc.getPage(page);
		const { width, height } = sheet.getViewport({ scale: 1 });
		if (!Number.isFinite(width + height) || Math.min(width, height) <= 0) throw new Error("Invalid page size.");
		const viewport = sheet.getViewport({ scale: 1600 / Math.max(width, height) });
		const canvas = document.createElement("canvas");
		canvas.width = Math.ceil(viewport.width);
		canvas.height = Math.ceil(viewport.height);
		await sheet.render({ canvas, viewport }).promise;
		return { canvas, pages: doc.numPages };
	} finally {
		await task.destroy();
	}
}

export async function pdfText(file: File) {
	const task = await openPdf(file);
	try {
		const doc = await task.promise;
		if (doc.numPages > 250) throw new Error("Split the document into PDFs of at most 250 pages.");
		const pages: string[] = [];
		let total = 0;
		for (let n = 1; n <= doc.numPages; n++) {
			const page = await doc.getPage(n);
			const reader = page.streamTextContent().getReader();
			const chunks: string[] = [];
			try {
				while (true) {
					const chunk = await reader.read();
					if (chunk.done) break;
					for (const item of chunk.value.items) {
						if (!("str" in item)) continue;
						total += item.str.length + 1;
						if (total > 1_000_000 || chunks.length >= 100000) {
							await reader.cancel();
							throw new Error("Split this document into shorter sections.");
						}
						chunks.push(item.str + (item.hasEOL ? "\n" : " "));
					}
				}
			} finally {
				reader.releaseLock();
				page.cleanup();
			}
			const text = chunks.join("").trim();
			if (text) pages.push(`Page ${n}\n${text}`);
		}
		if (!pages.length) throw new Error("No readable PDF text. Use a page as a figure instead (no OCR).");
		return pages.join("\n\n");
	} finally {
		await task.destroy();
	}
}
