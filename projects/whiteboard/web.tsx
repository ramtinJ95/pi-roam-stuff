// The host holds the canvas and mediates saves. Never interpolate scene data in HTML.

import { Button } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	DrawIcon,
	ManageDialog,
	type ThingViewProps,
	thingPage,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { thingMention } from "@earendil-works/pi-roam/v1/web/mentions";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useLayoutEffect, useRef, useState } from "react";
import { Canvas, CanvasView, editorPath, type Snapshot } from "./contract.ts";
import { messages } from "./messages.ts";
import { whiteboardPlugin } from "./plugin.ts";
import { useBoardToggle, WhiteboardShortcut } from "./shortcut.tsx";

export default defineFacet((_host, self) => {
	composerPart(self, { slot: "controls", part: whiteboardPlugin.id("shortcut"), component: WhiteboardShortcut });
	thingPage(self, Canvas, {
		title: messages.message("kindTitle"),
		icon: DrawIcon,
		views: [
			{
				id: CanvasView,
				title: messages.message("view"),
				area: "main",
				component: Screen,
				read: ["snapshot"],
				keepMounted: true,
			},
		],
	});
	thingMention(self, Canvas, { title: messages.message("kindTitle"), icon: DrawIcon });
	self.contribute(Translations, messages.translations);
});

type Props = ThingViewProps<typeof Canvas, ["snapshot"]>;
function Screen(props: Props) {
	return <Drawing key={props.thing + (props.held.can.write ? "edit" : "view")} {...props} />;
}
function Drawing({ held, thing, workspace }: Props) {
	const { snapshot } = held.data;
	const write = held.can.write;
	const { overlap } = useAction(held);
	const { t } = useMessages(messages);
	const [share, setShare] = useState(false);
	const [copy, setCopy] = useState<"copy" | "copied" | "manual">("copy");
	const frame = useRef<HTMLIFrameElement>(null);
	const port = useRef<MessagePort | null>(null);
	useBoardToggle(thing, port);
	const [token, setToken] = useState(() => crypto.randomUUID());
	const [phase, setPhase] = useState<"loading" | "ready" | "failed">("loading");
	const [initialTheme] = useState(roamTheme);
	const [theme, setTheme] = useState(initialTheme);
	useLayoutEffect(() => {
		const system = matchMedia("(prefers-color-scheme: dark)");
		const update = () => setTheme(roamTheme());
		const observer = new MutationObserver(update);
		observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-color-scheme"] });
		system.addEventListener("change", update);
		update();
		return () => {
			observer.disconnect();
			system.removeEventListener("change", update);
		};
	}, []);
	useLayoutEffect(() => {
		port.current?.postMessage({ theme });
	}, [theme]);
	useLayoutEffect(() => {
		port.current?.postMessage({ snapshot });
	}, [snapshot]);
	useLayoutEffect(() => {
		if (phase !== "loading") return;
		const timer = setTimeout(() => setPhase("failed"), 20000);
		return () => clearTimeout(timer);
	}, [phase]);
	useLayoutEffect(
		() => () => {
			port.current?.close();
			port.current = null;
		},
		[],
	);
	useLayoutEffect(() => {
		const connect = (event: MessageEvent) => {
			if (
				event.source !== frame.current?.contentWindow ||
				event.origin !== "null" ||
				event.data?.whiteboard !== token ||
				!event.ports[0]
			)
				return;
			port.current?.close();
			const port1 = event.ports[0];
			port.current = port1;
			port1.onmessage = async ({ data }: MessageEvent<Snapshot & { thumbnail?: boolean; ready?: boolean }>) => {
				if (data.ready) {
					setPhase("ready");
					return;
				}
				if (!write) return;
				if (data.thumbnail) {
					await overlap((ctx) => write.thumbnail({ revision: data.revision, preview: data.preview }, ctx));
					return;
				}
				const result = await overlap((ctx) => write.save(data, ctx));
				if (result.kind === "done" && result.value) port1.postMessage({ revision: result.value });
				else port1.postMessage({ failed: data.scene, error: result.kind === "failed" ? result.error : "" });
			};

			port1.postMessage({ init: true, snapshot, editable: !!write, theme });
		};
		window.addEventListener("message", connect);
		return () => window.removeEventListener("message", connect);
	}, [token, theme, snapshot, write, overlap]);
	return (
		<div style={{ display: "flex", flexDirection: "column", width: "100%", height: "100%", minHeight: 0, flex: 1 }}>
			<div style={{ display: "flex", alignItems: "center", padding: "4px 10px", gap: 8, flexWrap: "wrap" }}>
				<span style={{ fontSize: 12, opacity: 0.7, marginRight: "auto" }}>Excalidraw · v{snapshot.revision}</span>
				{copy === "manual" ? (
					<input aria-label={t("copy")} value={thing} readOnly onFocus={(e) => e.currentTarget.select()} />
				) : (
					<Button
						hierarchy="tertiary"
						onClick={async () => {
							try {
								await navigator.clipboard.writeText(thing);
								setCopy("copied");
							} catch {
								setCopy("manual");
							}
						}}
					>
						{t(copy)}
					</Button>
				)}
				<Button onClick={() => setShare(true)}>{t("share")}</Button>
			</div>
			{share && <ManageDialog workspace={workspace} thing={thing} onClose={() => setShare(false)} />}
			{phase === "failed" && (
				<div role="alert">
					{t("failed")}{" "}
					<Button
						onClick={() => {
							setPhase("loading");
							setToken(crypto.randomUUID());
						}}
					>
						{t("retry")}
					</Button>
				</div>
			)}
			<iframe
				title="Excalidraw whiteboard"
				key={token}
				ref={frame}
				data-editor={phase}
				sandbox="allow-scripts allow-downloads"
				referrerPolicy="no-referrer"
				style={{
					width: "100%",
					height: "100%",
					display: "block",
					border: 0,
					flex: 1,
					minHeight: 280,
					background: theme === "dark" ? "#121212" : "#fff",
					colorScheme: theme,
				}}
				src={`${editorPath}#${initialTheme}:${token}`}
			/>
		</div>
	);
}

// Pi Roam sets this attribute for an explicit preference, and removes it for System.
function roamTheme() {
	const chosen = document.documentElement.dataset.colorScheme;
	return chosen === "dark" || chosen === "light"
		? chosen
		: matchMedia("(prefers-color-scheme: dark)").matches
			? "dark"
			: "light";
}
