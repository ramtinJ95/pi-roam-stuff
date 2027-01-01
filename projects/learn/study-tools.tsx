import type { IdOf, SessionId } from "@earendil-works/pi-roam/v1";
import { useAction, useHeld, useThing } from "@earendil-works/pi-roam/v1/web";
import { Lesson, Studio } from "./contract.ts";
import css from "./learn.module.css";
import type { LessonState } from "./lesson.ts";
import { RecallView } from "./recall-view.tsx";
import { ResearchView } from "./research-view.tsx";
import { FigurePicker } from "./visual-view.tsx";

export function checked<T>(result: { kind: "done"; value: T } | { kind: "failed"; error: string } | { kind: "busy" }) {
	if (result.kind === "done") return result.value;
	throw new Error(result.kind === "busy" ? "Finish the current operation first." : result.error);
}

export function useStudyTools(session: SessionId, lesson: string) {
	const link = useHeld(Studio, { session }, [] as const);
	const held = link.kind === "ready" ? link.held : undefined;
	const send = held?.can.send;
	const extraction = useAction(held);
	const summary = useAction(held);
	return {
		extract: send
			? async (text: string) => checked(await extraction.run((ctx) => send.extractSource({ lesson, text }, ctx)))
			: undefined,
		synthesize: send
			? async (query: string, evidence: string) =>
					checked(await summary.run((ctx) => send.synthesize({ lesson, query, evidence }, ctx)))
			: undefined,
	};
}
export function StudyTools({
	workspace,
	id,
	s,
	draft,
	synthesize,
}: {
	workspace: SessionId;
	id: IdOf<typeof Lesson>;
	s: LessonState;
	draft: (text: string) => void;
	synthesize: ReturnType<typeof useStudyTools>["synthesize"];
}) {
	const local = useThing(Lesson, workspace, id, [] as const);
	const held = local.kind === "ready" ? local.held : undefined;
	const control = held?.can.control;
	const action = useAction(held);
	return (
		<details className={css.map}>
			<summary>Study tools · Figures, history & research</summary>
			{control && (
				<FigurePicker
					save={async (data, source) => {
						checked(await action.run((ctx) => control.figure({ source, data }, ctx)));
					}}
				/>
			)}
			{s.figures?.map((f) => (
				<div key={f.id} className={css.line}>
					<img src={f.data} width={66} alt={f.source} />
					<span>
						{f.id} · {f.source}
					</span>
					<button
						type="button"
						disabled={!!s.pending || s.proposedAt !== undefined}
						onClick={() =>
							draft(
								"Inspect " +
									f.id +
									" and teach me what it shows. Annotate the relevant parts on the original figure.",
							)
						}
					>
						Ask about figure
					</button>
				</div>
			))}
			<RecallView workspace={workspace} id={id} />
			<ResearchView
				control={control}
				blocked={!!s.pending || s.proposedAt !== undefined}
				draft={draft}
				synthesize={synthesize}
			/>
		</details>
	);
}
