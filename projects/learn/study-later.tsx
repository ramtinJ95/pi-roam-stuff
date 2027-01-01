import { mayMake, type SessionId } from "@earendil-works/pi-roam/v1";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { useAction, useMakeIn, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { studyLaterNote } from "./export.ts";
import css from "./vault.module.css";

export function StudyLater({ session, excerpt }: { session: SessionId; excerpt: string }) {
	const place = useWorkspace(session, ["makes"] as const);
	const held = place.kind === "ready" ? place.held : undefined;
	const make = useMakeIn();
	const { run, error, pending } = useAction(held);
	const [title, name] = useState("");
	const [saved, remember] = useState<string>();
	if (!held || !mayMake(held.data.makes, DocumentKind)) return null;
	async function save() {
		const result = await run((ctx) => make(session, DocumentKind, studyLaterNote(title, excerpt), ctx));
		if (result.kind === "done") remember(excerpt);
	}
	return (
		<details className={css.later}>
			<summary>Save for later</summary>
			<small>
				Creates a new shared Roam document in this session with only the excerpt above and your title. Find it in
				Vault under #study-later. No model call.
			</small>
			<input
				aria-label="Study note title"
				placeholder="Study note title"
				maxLength={100}
				value={title}
				onChange={(e) => name(e.target.value)}
				disabled={pending}
			/>
			<button
				type="button"
				disabled={pending || !title.trim() || !excerpt.trim() || excerpt.length > 12000 || saved === excerpt}
				onClick={save}
			>
				Save study note
			</button>
			{saved === excerpt && <output>Saved to #study-later</output>}
			{error && <small role="alert">{error}</small>}
		</details>
	);
}
