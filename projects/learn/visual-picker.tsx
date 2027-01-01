import { type PointerEvent, useLayoutEffect, useRef, useState } from "react";
import { renderPage } from "./pdf.ts";
import css from "./visual.module.css";
import { type Crop, checkRaster, cropArea, encodeSnapshot } from "./visual-image.ts";

type Page = {
	file: File;
	canvas: HTMLCanvasElement;
	page: number;
	pages: number;
};
type Snapshot = { dataUrl: string; source: string };
type Props = { save: (dataUrl: string, source: string) => Promise<void> };

function paint(canvas: HTMLCanvasElement) {
	const context = canvas.getContext("2d", { alpha: false });
	if (!context) throw new Error("Image canvas unavailable.");
	context.fillStyle = "white";
	context.fillRect(0, 0, canvas.width, canvas.height);
	context.imageSmoothingQuality = "high";
	return context;
}

async function readPage(file: File, page: number): Promise<Page> {
	if (!file.size || file.size > 24 * 1024 * 1024) throw new Error("Choose a nonempty file up to 24 MiB.");
	if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
		const { canvas, pages } = await renderPage(file, page);
		if (Math.min(canvas.width, canvas.height) < 48 || canvas.width * canvas.height > 24_000_000)
			throw new Error("Choose another page size.");
		return { file, canvas, page, pages };
	}
	const size = checkRaster(new Uint8Array(await file.slice(0, 1024 * 1024).arrayBuffer()));
	const bitmap = await createImageBitmap(file);
	try {
		if (
			!(bitmap.width === size.width && bitmap.height === size.height) &&
			!(bitmap.width === size.height && bitmap.height === size.width)
		)
			throw new Error("Image dimensions changed during decoding.");
		const canvas = document.createElement("canvas");
		canvas.width = bitmap.width;
		canvas.height = bitmap.height;
		paint(canvas).drawImage(bitmap, 0, 0);
		return { canvas, file, page: 0, pages: 0 };
	} finally {
		bitmap.close();
	}
}

async function snapshot({ canvas, file, page }: Page, crop: Crop): Promise<Snapshot> {
	const { x, y, width, height } = crop;
	const name = Array.from(file.name.replace(/[\p{Cc}\p{Cf}]/gu, ""))
		.slice(0, 60)
		.join("");
	const fileLabel = page ? `${name} · page ${page}` : name;
	const source = `${fileLabel} · crop ${x},${y} ${width}×${height} of ${canvas.width}×${canvas.height}`;
	// Isolate the crop before downsampling so the smoothing filter can't
	// sample neighboring pixels that the learner deliberately left out.
	const region =
		width === canvas.width && height === canvas.height
			? undefined
			: await createImageBitmap(canvas, x, y, width, height);
	try {
		const output = document.createElement("canvas");
		output.width = 0;
		const dataUrl = encodeSnapshot(crop, (size, quality) => {
			if (output.width !== size.width || output.height !== size.height) {
				output.width = size.width;
				output.height = size.height;
				paint(output).drawImage(region ?? canvas, 0, 0, output.width, output.height);
			}
			return output.toDataURL("image/jpeg", quality);
		});
		return { dataUrl, source };
	} finally {
		region?.close();
	}
}

function full(canvas: HTMLCanvasElement): Crop {
	return { x: 0, y: 0, width: canvas.width, height: canvas.height };
}

function Cropper({ canvas, crop, change }: { canvas: HTMLCanvasElement; crop: Crop; change: (next: Crop) => void }) {
	const preview = useRef<HTMLCanvasElement>(null);
	const drag = useRef<{ id: number; x: number; y: number } | undefined>(undefined);
	const { width, height } = canvas;
	useLayoutEffect(() => {
		const node = preview.current;
		if (!node) return;
		const scale = Math.min(1, 1000 / Math.max(canvas.width, canvas.height));
		node.width = Math.max(1, Math.round(canvas.width * scale));
		node.height = Math.max(1, Math.round(canvas.height * scale));
		paint(node).drawImage(canvas, 0, 0, node.width, node.height);
		drag.current = undefined;
	}, [canvas]);
	function point(e: PointerEvent<HTMLCanvasElement>) {
		const box = e.currentTarget.getBoundingClientRect();
		return {
			x: Math.min(width, Math.max(0, ((e.clientX - box.left) * width) / box.width)),
			y: Math.min(height, Math.max(0, ((e.clientY - box.top) * height) / box.height)),
		};
	}
	const right = crop.x + crop.width,
		bottom = crop.y + crop.height;
	function edge(label: string, value: number, max: number, move: (offset: number) => Crop) {
		return (
			<label>
				{label} · {value}px
				<input
					type="range"
					aria-label={label}
					min={0}
					max={max}
					value={value}
					onChange={(e) => change(move(e.currentTarget.valueAsNumber))}
				/>
			</label>
		);
	}
	return (
		<>
			<small>Drag over the area to share, or trim each edge below.</small>
			<div className={css.crop} style={{ width: `min(100%, ${(55 * width) / height}vh)` }}>
				<canvas
					ref={preview}
					aria-label="Crop selection"
					onPointerDown={(e) => {
						if (e.button !== 0 || !e.isPrimary) return;
						e.currentTarget.setPointerCapture(e.pointerId);
						drag.current = { id: e.pointerId, ...point(e) };
					}}
					onPointerMove={(e) => {
						const start = drag.current;
						if (!start || start.id !== e.pointerId) return;
						const end = point(e);
						change(cropArea(canvas, start.x, start.y, end.x, end.y));
					}}
					onLostPointerCapture={(e) => {
						if (drag.current?.id === e.pointerId) drag.current = undefined;
					}}
				/>
				<div
					style={{
						left: `${(crop.x / width) * 100}%`,
						top: `${(crop.y / height) * 100}%`,
						width: `${(crop.width / width) * 100}%`,
						height: `${(crop.height / height) * 100}%`,
					}}
				/>
			</div>
			<div className={css.edges}>
				{edge("Left", crop.x, right - 48, (x) => ({ ...crop, x, width: right - x }))}
				{edge("Top", crop.y, bottom - 48, (y) => ({ ...crop, y, height: bottom - y }))}
				{edge("Right", width - right, width - crop.x - 48, (x) => ({ ...crop, width: width - crop.x - x }))}
				{edge("Bottom", height - bottom, height - crop.y - 48, (y) => ({ ...crop, height: height - crop.y - y }))}
			</div>
		</>
	);
}

export function FigurePicker({ save }: Props) {
	const [page, setPage] = useState<Page>();
	const [crop, setCrop] = useState<Crop>();
	const [review, setReview] = useState<Snapshot>();
	const [ready, setReady] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [status, setStatus] = useState("");

	function clear() {
		setPage(undefined);
		setReview(undefined);
		setCrop(undefined);
		setReady(false);
		setStatus("");
		setError("");
	}
	async function attempt(action: () => Promise<void>) {
		if (busy) return;
		setBusy(true);
		setError("");
		setStatus("");
		try {
			await action();
		} catch (e) {
			setError(e instanceof Error ? e.message : "Unable to process the figure.");
		} finally {
			setBusy(false);
		}
	}
	function open(file: File, number: number) {
		void attempt(async () => {
			const p = await readPage(file, number);
			setPage(p);
			setCrop(full(p.canvas));
		});
	}
	return (
		<details className={css.picker}>
			<summary>Add figure</summary>
			<fieldset disabled={busy}>
				{!review && (
					<>
						<small>PNG, JPEG or PDF · up to 24 MiB. Stays local until shared.</small>
						<input
							type="file"
							accept="image/png,image/jpeg,application/pdf"
							aria-label="Choose image or PDF"
							onChange={(e) => {
								const file = e.currentTarget.files?.[0];
								e.currentTarget.value = "";
								if (file) {
									clear();
									open(file, 1);
								}
							}}
						/>
						{page && crop && (
							<>
								<strong dir="auto">{page.file.name}</strong>
								{page.pages > 1 && (
									<form
										className={css.row}
										key={page.page}
										onSubmit={(e) => {
											e.preventDefault();
											const value = Number(new FormData(e.currentTarget).get("page"));
											if (Number.isInteger(value) && value >= 1 && value <= page.pages)
												open(page.file, value);
										}}
									>
										<label>
											PDF page{" "}
											<input
												type="number"
												name="page"
												min={1}
												max={page.pages}
												required
												defaultValue={page.page}
											/>
										</label>
										<small>of {page.pages}</small>
										<button type="submit">Show page</button>
									</form>
								)}
								{page.page > 0 && <small>Previewing page {page.page}</small>}
								<Cropper canvas={page.canvas} crop={crop} change={setCrop} />
								<div className={css.row}>
									<button type="button" onClick={() => setCrop(full(page.canvas))}>
										Reset crop
									</button>
									<button
										className={css.primary}
										type="button"
										onClick={() =>
											void attempt(async () => {
												setReady(false);
												setReview(await snapshot(page, crop));
											})
										}
									>
										Preview snapshot
									</button>
								</div>
							</>
						)}
					</>
				)}
				{review && (
					<>
						<strong>Snapshot preview</strong>
						<img
							alt="JPEG snapshot to share"
							src={review.dataUrl}
							onLoad={() => setReady(true)}
							onError={() => setError("JPEG preview failed. Choose another image.")}
						/>
						<small dir="auto">{review.source}</small>
						<p>Share this crop and source name with the lesson and its tutor? The full file is not sent.</p>
						<div className={css.row}>
							<button
								type="button"
								onClick={() => {
									setReview(undefined);
									setError("");
								}}
							>
								Edit crop
							</button>
							<button
								className={css.primary}
								type="button"
								disabled={!ready}
								onClick={() =>
									void attempt(async () => {
										await save(review.dataUrl, review.source);
										clear();
										setStatus("Snapshot shared. Ask the tutor about this figure.");
									})
								}
							>
								Share snapshot
							</button>
						</div>
					</>
				)}
				{page && (
					<button type="button" onClick={clear}>
						Discard selection
					</button>
				)}
			</fieldset>
			{error && <p role="alert">{error}</p>}
			<output>{busy ? "Working…" : status}</output>
		</details>
	);
}
