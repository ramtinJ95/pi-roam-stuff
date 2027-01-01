import { idOf, mayMake, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import {
	type ThingViewProps,
	useAction,
	useMakeIn,
	useThing,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { LocationPicker, useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { useState, useSyncExternalStore } from "react";
import { Folder } from "./contract.ts";
import css from "./learn.module.css";
import { words } from "./plugin.ts";

// The cap and the area below the composer are separate Roam slots. Share only
// the transient open flag; the actual destination lives on the permissioned thing.
const open = new Set<WorkspaceId>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}
function show(workspace: WorkspaceId, on: boolean) {
	if (on) open.add(workspace);
	else open.delete(workspace);
	for (const notify of listeners) notify();
}
const READ = ["destination"] as const;
const INFO = ["info", "makes"] as const;
function WorktreeTip() {
	return (
		<small>
			Learning a codebase? Choose a git-ignored notes folder in this worktree. This won’t change the session’s
			working directory.
		</small>
	);
}
export function useDestination(workspace: WorkspaceId, parent: WorkspaceId | null | undefined) {
	const visible = useSyncExternalStore(subscribe, () => open.has(workspace));
	const above = useWorkspace(parent ?? undefined, INFO);
	const project = above.kind === "ready" && above.held.data.info.kind === "pi.coding.project" ? above.held : undefined;
	const shared = project && mayMake(project.data.makes, Folder);
	const list = useThings(workspace, { kind: Folder });
	const rows = list.kind === "ready" ? list.rows.filter((r) => !r.hidden) : [];
	const local = rows.filter((r) => r.from === null);
	const candidates = local.length ? local : rows.filter((r) => project && r.from === parent);
	const row = candidates.length === 1 ? candidates[0] : undefined;
	const hold = useThing(Folder, workspace, row ? idOf(Folder, row) : undefined, READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const home = row?.from ?? (row ? workspace : shared && parent ? parent : workspace);
	const make = useMakeIn(),
		action = useAction(held);
	const ready =
		parent !== undefined &&
		(!parent || above.kind !== "loading") &&
		list.kind === "ready" &&
		(!row || hold.kind !== "loading");
	const problem =
		candidates.length > 1
			? "Multiple learning folders. Keep one per project or session."
			: row && !held && hold.kind !== "loading"
				? "Cannot read the learning folder."
				: undefined;
	return {
		ready,
		visible,
		configured: !!held,
		problem,
		editable: !!held?.can.write,
		location: held?.data.destination.location,
		toggle: () => show(workspace, !visible),
		panel: (start: (enhanced: boolean) => Promise<void>, first: boolean, close?: () => void) => (
			<Setup
				first={first}
				home={home}
				location={held?.data.destination.location}
				label={home === workspace ? "this session" : `project “${project?.data.info.name}”`}
				busy={action.pending}
				error={action.error}
				cancel={close ?? (() => show(workspace, false))}
				save={async (location, enhanced) => {
					const input = location ? { location } : {};
					const edit = held?.can.write;
					if (row && !edit) return;
					const result = edit
						? await action.run((ctx) => edit.choose(input, ctx))
						: await action.run((ctx) => make(home, Folder, { name: "Learning folder", input }, ctx));
					if (result.kind === "done") {
						show(workspace, false);
						await start(enhanced);
					}
				}}
			/>
		),
	};
}
function Setup({
	first,
	home,
	label,
	location,
	cancel,
	save,
	busy,
	error,
}: {
	first: boolean;
	home: WorkspaceId;
	label: string;
	location?: Location;
	cancel: () => void;
	save: (location: Location | undefined, enhanced: boolean) => Promise<void>;
	busy: boolean;
	error?: string;
}) {
	const [extra, setExtra] = useState(false);
	const [choice, pick] = useState<Location | null>(location ?? null);
	const defaults = useNearestDefaults(home);
	const preset = defaults.kind === "ready" && defaults.home === home ? defaults.defaults?.location : undefined;
	return (
		<fieldset className={css.bar} aria-label="Learning folder setup">
			<b>Where should Learn save your materials?</b>
			<div>
				For {label}. Choose or create a folder for exports. Readers here can see the path. Lessons and maps stay in
				Roam.
			</div>
			<WorktreeTip />
			<div className={css.line}>
				<LocationPicker
					workspace={home}
					look="pill"
					empty={words.message("choose")}
					value={choice}
					onChange={pick}
				/>
				{!choice && preset?.kind === "folder" && (
					<button type="button" title={preset.location.folder} onClick={() => pick(preset.location)}>
						Use project folder
					</button>
				)}
			</div>
			{choice && (
				<div>
					<bdi>{choice.folder}</bdi>
				</div>
			)}
			{first && (
				<label className={css.extra}>
					<input type="checkbox" checked={extra} onChange={(e) => setExtra(e.target.checked)} /> Enable specialist
					tutors and automatic map drafts for this session (extra model calls)
				</label>
			)}
			<div className={css.line}>
				<button
					type="button"
					className={css.confirm}
					disabled={busy || !choice}
					onClick={() => choice && void save(choice, extra)}
				>
					Use this folder
				</button>
				<button type="button" disabled={busy} onClick={() => void save(undefined, extra)}>
					Roam only
				</button>
				<button type="button" disabled={busy} onClick={cancel}>
					Cancel
				</button>
			</div>
			{error && <small role="alert">{error}</small>}
		</fieldset>
	);
}
export function FolderViewPage({ held, workspace }: ThingViewProps<typeof Folder, ["destination"]>) {
	const edit = held.can.write,
		action = useAction(held);
	return (
		<div className={css.page}>
			<h2>Learning folder</h2>
			<p>Destination for requested materials. Existing files are not moved.</p>
			<WorktreeTip />
			<LocationPicker
				workspace={workspace}
				look="pill"
				empty={words.message("choose")}
				value={held.data.destination.location ?? null}
				onChange={edit ? (location) => void action.run((ctx) => edit.choose({ location }, ctx)) : undefined}
			/>
			<p>
				<bdi>{held.data.destination.location?.folder ?? "Roam only"}</bdi>
			</p>
			{action.error && <small role="alert">{action.error}</small>}
		</div>
	);
}
