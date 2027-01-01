// Runs in an opaque-origin sandbox. Only the parent has a port to the canvas.

import { Excalidraw, exportToCanvas, getCommonBounds } from "@excalidraw/excalidraw";
import { createRoot } from "react-dom/client";
import "@excalidraw/excalidraw/index.css";

const root = createRoot(document.getElementById("root"));
const notice = document.getElementById("notice");
let editor;
let theme = location.hash.startsWith("#dark:") ? "dark" : "light";
document.documentElement.dataset.theme = theme;
let renderTheme;
let port,
	editable,
	base,
	remote,
	dirty,
	saving = false,
	timer,
	generation = 0,
	conflict = false;

// A local rescue copy does not depend on filesystem picker APIs (unavailable in the sandbox).
function download() {
	if (!dirty) return;
	const file = new Blob([JSON.stringify({ type: "excalidraw", version: 2, source: "ramtin.whiteboard", ...dirty })], {
		type: "application/json",
	});
	const url = URL.createObjectURL(file);
	const link = document.createElement("a");
	link.href = url;
	link.download = "whiteboard-local.excalidraw";
	link.click();
	setTimeout(() => URL.revokeObjectURL(url), 30000);
}
let afterSave;
function status(text, button, callback) {
	if (text !== "Saving…" && text) {
		afterSave?.close();
		afterSave = undefined;
	}
	notice.textContent = text;
	if (dirty && text !== "Saving…") {
		const save = document.createElement("button");
		save.textContent = "Download local copy";
		save.onclick = download;
		notice.append(save);
	}
	if (button) {
		const b = document.createElement("button");
		b.textContent = button;
		b.onclick = callback;
		notice.append(b);
	}
}

function receive(snapshot) {
	if (snapshot.revision <= base) return;
	remote = snapshot;
	if (saving) return;
	if (dirty) {
		conflict = true;
		status("Another edit was saved. Export your local copy before reloading.", "Discard local & reload", () => {
			status("Discard unsaved changes?", "Yes, load latest", () => mount(remote));
		});
	} else mount(snapshot);
}

async function jpeg({ elements, appState, files }) {
	if (!elements.length) return "";
	const [x, y, r, b] = getCommonBounds(elements);
	const scale = Math.min(2, 1500 / Math.max(r - x + 20, b - y + 20));
	const canvas = await exportToCanvas({
		elements,
		files,
		appState: { ...appState, exportBackground: true },
		getDimensions: (w, h) => ({ width: Math.max(1, w * scale), height: Math.max(1, h * scale), scale }),
	});
	const data = canvas.toDataURL("image/jpeg", 0.85).split(",")[1];
	return data?.length <= 1024 * 1024 ? data : "";
}

async function flush() {
	if (!dirty || saving || conflict) return;
	saving = true;
	const pending = dirty;
	dirty = null;
	status("Saving…");
	const scene = JSON.stringify(pending);
	if (new TextEncoder().encode(scene).length > 8 * 1024 * 1024) {
		saving = false;
		dirty = pending;
		status("Not saved: over 8 MiB. Remove large images or export a copy.");
		return;
	}
	// Preview failure or a broken pasted asset must never block saving the drawing.
	const preview = await Promise.race([
		jpeg(JSON.parse(scene)).catch(() => ""),
		new Promise((resolve) => setTimeout(() => resolve(""), 3000)),
	]);
	port.postMessage({ revision: base, scene, preview });
}

function mount(snapshot) {
	const key = ++generation;
	base = snapshot.revision;
	dirty = null;
	conflict = false;
	remote = null;
	clearTimeout(timer);
	const data = JSON.parse(snapshot.scene);
	// Keep the person's place during agent edits, but center the first drawing on a blank canvas.
	const stay = data.elements.length && editor?.getSceneElements().length;
	if (stay) {
		const { scrollX, scrollY, zoom } = editor.getAppState();
		Object.assign(data.appState, { scrollX, scrollY, zoom });
	}
	editor = undefined;
	let signature;
	const change = (all, state, files) => {
		if (!editable || generation !== key) return;
		const elements = all.filter((e) => !e.isDeleted);
		const appState = {
			viewBackgroundColor: state.viewBackgroundColor,
			gridSize: state.gridSize,
			gridStep: state.gridStep,
			gridModeEnabled: state.gridModeEnabled,
		};
		const next = JSON.stringify([
			appState,
			elements.map((e) => [e.id, e.version, e.versionNonce, e.index, e.status]),
		]);
		if (signature === next) return;
		const first = signature === undefined;
		signature = next;
		if (first) {
			if (!snapshot.preview && elements.length) {
				const initial = { elements, appState, files };
				jpeg(initial)
					.then((preview) => {
						if (key === generation && !dirty && !saving && preview)
							port.postMessage({ thumbnail: true, revision: snapshot.revision, preview });
					})
					.catch(() => {
						/* the scene remains readable even if rendering failed */
					});
			}
			return;
		}
		const used = new Set(elements.map((e) => e.fileId).filter(Boolean));
		dirty = { elements, appState, files: Object.fromEntries(Object.entries(files).filter(([id]) => used.has(id))) };
		if (!conflict) {
			status("Saving…");
			clearTimeout(timer);
			timer = setTimeout(flush, 300);
		}
	};
	renderTheme = () =>
		root.render(
			<Excalidraw
				key={key}
				theme={theme}
				excalidrawAPI={(api) => {
					if (key === generation) {
						editor = api;
						requestAnimationFrame(() => {
							if (key === generation && document.querySelector("canvas.interactive"))
								port.postMessage({ ready: true });
						});
					}
				}}
				initialData={{ ...data, scrollToContent: !stay }}
				viewModeEnabled={editable ? undefined : true}
				onChange={change}
				validateEmbeddable={() => false}
				onLinkOpen={(_, event) => event.preventDefault()}
				UIOptions={{
					canvasActions: { export: { saveFileToDisk: true }, loadScene: editable, saveToActiveFile: false },
				}}
			/>,
		);
	renderTheme();
	status(editable ? "" : "View only");
}

// A new document owns a new port. An about:blank load or a moved pane
// cannot consume the only connection before the editor script runs.
const channel = new MessageChannel();
port = channel.port1;
port.onmessage = ({ data, ports }) => {
	if (data.close) {
		if (conflict) {
			ports[0]?.close();
			return;
		}
		if (!saving && !dirty) {
			ports[0]?.postMessage(true);
			return;
		}
		afterSave?.close();
		afterSave = ports[0];
		clearTimeout(timer);
		flush();
		return;
	}
	if (data.theme) {
		theme = data.theme;
		document.documentElement.dataset.theme = theme;
		if (renderTheme) renderTheme();
	}
	if (data.init) {
		editable = data.editable;
		mount(data.snapshot);
		return;
	}
	if (data.theme) return;
	if (data.snapshot) return receive(data.snapshot);
	saving = false;
	if (!data.revision) {
		if (!dirty) dirty = JSON.parse(data.failed);
		if (remote) return receive(remote);
		status(data.error || "Not saved. Canvas changed.", "Retry", flush);
		return;
	}
	base = data.revision;
	if (remote && remote.revision > base) return receive(remote);
	remote = null;
	if (dirty) flush();
	else {
		status("");
		afterSave?.postMessage(true);
		afterSave = undefined;
	}
};
parent.postMessage({ whiteboard: location.hash.split(":")[1] }, "*", [channel.port2]);
document.addEventListener("visibilitychange", () => {
	if (document.hidden) flush();
});
