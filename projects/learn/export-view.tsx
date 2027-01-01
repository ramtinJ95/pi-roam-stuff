import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Files } from "@earendil-works/pi-roam/v1/files";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { useState } from "react";
import { saveNotes } from "./export.ts";
import css from "./learn.module.css";
import type { LessonState } from "./lesson.ts";

type Props = { workspace: WorkspaceId; location?: Location; lesson: LessonState };
export function ExportLesson({ workspace, location, lesson }: Props) {
	if (!location) return null;
	return (
		<ExportControl
			key={JSON.stringify([workspace, location.machine, location.folder])}
			workspace={workspace}
			location={location}
			lesson={lesson}
		/>
	);
}

const ACCESS = ["access"] as const;
function ExportControl({ workspace, location, lesson }: Required<Props>) {
	const [open, setOpen] = useState(false);
	const [saved, setSaved] = useState<string>();
	const machines = useMachines(workspace);
	const machine = machines.kind === "ready" ? machines.rows.find((r) => r.machine === location.machine) : undefined;
	const hold = useHeld(
		Files,
		open && machine?.access === "use" ? { workspace, machine: location.machine } : undefined,
		ACCESS,
	);
	const files = hold.kind === "ready" && hold.held.data.access.kind === "use" ? hold.held.plain : undefined;
	const action = useAction(files);
	if (!open)
		return (
			<button type="button" onClick={() => setOpen(true)}>
				Save notes
			</button>
		);
	async function save() {
		if (!files) return;
		const result = await action.run((ctx) => saveNotes(files, location.folder, lesson, ctx));
		if (result.kind === "done") setSaved(result.value);
	}
	const close = () => {
		setOpen(false);
		setSaved(undefined);
	};
	const loading = machines.kind === "loading" || (machine?.access === "use" && hold.kind === "loading");
	return (
		<div>
			<div>
				<bdi>{machine?.name ?? "Learning folder"}</bdi> · <bdi>{location.folder}</bdi>
			</div>
			{saved ? (
				<output>Saved {saved}</output>
			) : (
				<>
					<small>
						Save a new Markdown file with lesson passages, questions, answers, feedback and source references.
						Anyone with folder access can read it.
					</small>
					{!files && !loading && <div role="alert">You need Use access to this machine to save notes.</div>}
					{action.error && <div role="alert">{action.error}</div>}
				</>
			)}
			<div className={css.line}>
				{!saved && (
					<button
						type="button"
						className={css.confirm}
						disabled={!files || action.pending}
						onClick={() => void save()}
					>
						{action.pending ? "Saving…" : "Save Markdown"}
					</button>
				)}
				<button type="button" disabled={action.pending} onClick={close}>
					{saved ? "Done" : "Cancel"}
				</button>
			</div>
		</div>
	);
}
