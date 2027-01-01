import { IconButton } from "@earendil-works/elanor-react";
import { compareNames, mayMake, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	AddThing,
	DrawIcon,
	ExpandMoreIcon,
	Menu,
	useLinks,
	useMessages,
	usePopup,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import { usePaneShown } from "@earendil-works/pi-roam/v1/web/layout";
import { type ComposerButtonProps, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { type RefObject, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Canvas } from "./contract.ts";
import { messages } from "./messages.ts";

// SessionTabs.shown tracks keyboard focus, not the side pane visible next
// to chat. Register only visible editors, scoped to this window's session area.
type Visible = { area: string; thing: ThingId; close: () => void };
const visible = new Set<Visible>();
const listeners = new Set<() => void>();
function subscribe(fn: () => void) {
	listeners.add(fn);
	return () => {
		listeners.delete(fn);
	};
}
export function useBoardToggle(thing: ThingId, port: RefObject<MessagePort | null>) {
	const area = useSessionSide()?.area;
	const tabs = useSessionTabs();
	const shown = usePaneShown();
	// Coding identifies a thing pane by its id (not its mutable, non-unique title).
	const pane = tabs?.views.find((v) => v.kind === "thing" && v.closable && v.pane === `thing:${thing}`)?.pane;

	useLayoutEffect(() => {
		if (!area || !shown || !pane || !tabs) return;
		const entry: Visible = {
			area,
			thing,
			close: () => {
				const active = port.current;
				if (!active) {
					tabs.close([pane]);
					return;
				}
				// Do not detach an editor mid-stroke or during its debounce window.
				const channel = new MessageChannel();
				const timer = setTimeout(() => channel.port1.close(), 15000);
				channel.port1.onmessage = () => {
					clearTimeout(timer);
					channel.port1.close();
					if (port.current === active && [...visible].some((v) => v.area === area && v.thing === thing))
						tabs.close([pane]);
				};
				active.postMessage({ close: true }, [channel.port2]);
			},
		};
		visible.add(entry);
		for (const fn of listeners) fn();
		return () => {
			visible.delete(entry);
			for (const fn of listeners) fn();
		};
	}, [shown, area, pane, thing, port, tabs]);
}

const MAKES = ["makes"] as const;

export function WhiteboardShortcut({ where }: ComposerButtonProps) {
	return <BoardMenu key={where.workspace} workspace={where.workspace} />;
}

function BoardMenu({ workspace }: { readonly workspace: WorkspaceId }) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const side = useSessionSide();
	const links = useLinks();
	const tabs = useSessionTabs();
	const active = useSyncExternalStore(subscribe, () => {
		const showing = [...visible].filter((v) => v.area === side?.area);
		return showing.find((v) => tabs?.shown === `thing:${v.thing}`) ?? showing.at(-1);
	});
	const [last, setLast] = useState<ThingId>();
	const [adding, setAdding] = useState(false);
	const place = useWorkspace(workspace, MAKES);
	const canAdd = place.kind === "ready" && mayMake(place.held.data.makes, Canvas);
	const listed = useThings(workspace, { kind: Canvas });
	const boards = useMemo(
		() => (listed.kind === "ready" ? listed.rows.filter((row) => !row.hidden).sort(compareNames) : []),
		[listed],
	);
	if (!active && (listed.kind === "loading" || (!canAdd && !boards.length && listed.kind !== "failed"))) return null;

	// In a chat keep the conversation in place. A composer outside a session uses its host's navigation.
	const open = (thing: ThingId) => {
		setLast(thing);
		if (side) side.open(thing);
		else links.open({ kind: "thing", thing, workspace });
	};
	const label = t("kindTitle");
	const toggle = () => {
		if (active) {
			setLast(active.thing);
			active.close();
			return;
		}
		const target = boards.find((row) => row.thing === last) ?? boards.find((row) => row.from === "here") ?? boards[0];
		if (target) open(target.thing);
		else if (canAdd && listed.kind === "ready") setAdding(true);
	};
	const hint = active ? t("closeBoard") : label;
	return (
		<>
			<span style={{ display: "inline-flex", alignItems: "center" }}>
				<IconButton
					aria-label={label}
					aria-pressed={!!active}
					title={hint}
					hierarchy={active ? "secondary" : "tertiary"}
					onClick={toggle}
				>
					<DrawIcon />
				</IconButton>
				<Menu.Root popup={popup}>
					<Menu.Trigger render={<IconButton aria-label={t("boards")} title={t("boards")} hierarchy="tertiary" />}>
						<ExpandMoreIcon />
					</Menu.Trigger>
					<Menu.Portal>
						<Menu.Positioner side="top" align="start" sideOffset={6}>
							<Menu.Popup aria-label={label}>
								{canAdd && (
									<Menu.Item icon={<AddIcon />} onClick={() => setAdding(true)}>
										{t("newBoard")}
									</Menu.Item>
								)}
								{canAdd && boards.length > 0 && <Menu.Separator />}
								{boards.map(({ thing, name }) => (
									<Menu.Item key={thing} icon={<DrawIcon />} title={name} onClick={() => open(thing)}>
										{name}
									</Menu.Item>
								))}
								{listed.kind === "failed" && <Menu.Item disabled>{listed.error}</Menu.Item>}
							</Menu.Popup>
						</Menu.Positioner>
					</Menu.Portal>
				</Menu.Root>
			</span>
			{canAdd && adding && (
				<AddThing
					workspace={workspace}
					start={{ kind: Canvas.name }}
					onClose={() => setAdding(false)}
					onAdded={(added) => {
						setAdding(false);
						if (added.kind === "thing") open(added.thing);
					}}
				/>
			)}
		</>
	);
}
