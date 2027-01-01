import { bindingMatches } from "./evidence.ts";
import type { LessonState } from "./lesson.ts";

type Passage = NonNullable<LessonState["passages"]>[number];

/** Never infer provenance from claim keys, source labels or text. */
function draftPassages(s: LessonState, project: string) {
	const ids = s.draftEntries;
	if (!ids?.length || s.draft?.binding?.project !== project || new Set(ids).size !== ids.length) return;
	const found: Passage[] = [];
	for (const entry of ids) {
		const matching = s.passages?.filter((p) => p.entry === entry);
		if (matching?.length !== 1) return;
		const p = matching[0];
		if (p.project !== project || p.queued || p.error) return;
		found.push(p);
	}
	return found;
}

export type DraftAction = { retry?: boolean; entry?: number };

export function draftStatus(s: LessonState, project: string, map?: string, revision?: number) {
	const draft = s.draft;
	const moved = !!draft?.binding && draft.binding.project !== project;
	const stale =
		!!draft &&
		(!draft.binding ||
			moved ||
			(!!draft.binding.map && draft.binding.map !== map) ||
			(!!map && revision !== undefined && !bindingMatches(draft, project, map, revision)));
	const waiting = s.passages?.filter((p) => p.queued || p.error) ?? [];
	const local = waiting.filter((p) => p.project === project);
	return {
		moved,
		stale,
		origins: draftPassages(s, project),
		queued: local.filter((p) => p.queued).length,
		skipped: local.filter((p) => p.error && !p.queued),
		other: waiting.length - local.length,
	};
}

// Retrying a quarantined passage never acknowledges an open draft, even if an
// automatic offer arrived since the UI read this revision. Offers are unversioned.
export function reviewDraft(s: LessonState, { retry, entry }: DraftAction, project?: string): LessonState {
	if (entry !== undefined && !retry) throw new Error("Choose a passage to retry.");
	const next = { ...s, draft: s.drafts?.[0], drafts: s.drafts?.slice(1), draftEntries: undefined };
	if (!retry) {
		if (!s.draft) throw new Error("No draft to discard.");
		return next;
	}
	if (!s.active || !s.enhanced) throw new Error("Resume the lesson and enable specialists before retrying.");
	if (!project) throw new Error("Return to the original project to retry.");
	let entries: Passage[];
	if (entry !== undefined) {
		const matching = s.passages?.filter((p) => p.entry === entry);
		if (matching?.length !== 1 || !matching[0].error || matching[0].queued || matching[0].project !== project)
			throw new Error("No skipped passage here to retry.");
		entries = matching;
	} else {
		const origins = draftPassages(s, project);
		if (!origins) throw new Error("Cannot verify the original passages for this project.");
		entries = origins;
	}
	return {
		...(entry === undefined ? next : s),
		passages: s.passages?.map((p) => (entries.includes(p) ? { ...p, queued: true, error: undefined } : p)),
		mapError: entries.some((p) => p.error === s.mapError) ? undefined : s.mapError,
	};
}
