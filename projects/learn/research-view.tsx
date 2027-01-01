import { type Context, uuidv7 } from "@earendil-works/pi-roam/v1";
import { type Owned, useAction } from "@earendil-works/pi-roam/v1/web";
import { useRef, useState } from "react";
import css from "./research.module.css";
import { evidenceText, type ResearchRequest, type ResearchResult, researchDraft } from "./research.ts";

type Lookup = Owned & {
	research: (request: ResearchRequest, ctx: Context) => Promise<ResearchResult>;
	cancelResearch: (request: { id: string }, ctx: Context) => Promise<boolean>;
};
type Props = {
	control?: Lookup;
	blocked: boolean;
	draft: (text: string) => void;
	synthesize?: (query: string, evidence: string) => Promise<string>;
};

export function ResearchView({ control, ...props }: Props) {
	// Unmount the form on permission loss so an old answer cannot enter a new visit.
	return control ? <ResearchPanel control={control} {...props} /> : null;
}
function ResearchPanel({ control, draft, blocked, synthesize }: Props & { control: Lookup }) {
	const lookup = useAction(control),
		cancel = useAction(control);
	const [mode, setMode] = useState<ResearchRequest["mode"]>("url");
	const [input, setInput] = useState("");
	const [consent, setConsent] = useState(false);
	const [result, setResult] = useState<ResearchResult>();
	const [note, setNote] = useState("");
	const [question, setQuestion] = useState("");
	const [synthesis, setSynthesis] = useState("");
	const [thinking, setThinking] = useState(false);
	const current = useRef<string | undefined>(undefined);
	const search = mode === "wikipedia";
	const evidence = result && evidenceText(result);
	async function start() {
		if (!consent || !input.trim() || current.current) return;
		const id = uuidv7();
		current.current = id;
		setConsent(false);
		setNote("");
		const response = await lookup.run((ctx) => control.research({ id, input: input.trim(), mode, consent }, ctx));
		if (current.current !== id) return;
		current.current = undefined;
		if (response.kind === "done") {
			setResult(response.value);
			setQuestion(search ? input.trim() : "");
		} else if (response.kind === "failed") setNote(response.error);
	}
	async function stop() {
		const id = current.current;
		if (!id) return;
		current.current = undefined;
		setNote("Cancelling…");
		const response = await cancel.run((ctx) => control.cancelResearch({ id }, ctx));
		setNote(
			response.kind === "done" && response.value
				? "Lookup cancelled."
				: "Result discarded. The request may already have reached the site.",
		);
	}
	async function summarize() {
		if (!evidence || !synthesize || !question.trim() || thinking) return;
		setThinking(true);
		setNote("");
		try {
			const output = await synthesize(question.trim(), evidence);
			if (!output.trim() || output.length > 4000) throw new Error("No usable synthesis.");
			setSynthesis(output.trim());
		} catch {
			setNote("Synthesis unavailable. Your sources are still here.");
		} finally {
			setThinking(false);
		}
	}
	const pending = lookup.pending || cancel.pending;
	return (
		<details className={css.research}>
			<summary>
				Research{pending ? " · Looking up…" : thinking ? " · Synthesizing…" : result ? " · Review sources" : ""}
			</summary>
			{!result ? (
				<div className={css.group}>
					<small>Pi owners only. Keep learning here while this runs. Closing Learn discards the result.</small>
					<select
						aria-label="Research source"
						disabled={pending}
						value={mode}
						onChange={(event) => {
							setMode(event.target.value === "url" ? "url" : "wikipedia");
							setInput("");
							setConsent(false);
							setNote("");
						}}
					>
						<option value="url">Public HTTPS page</option>
						<option value="wikipedia">English Wikipedia search</option>
					</select>
					<input
						aria-label={search ? "Wikipedia query" : "Public HTTPS URL"}
						disabled={pending}
						type="text"
						autoComplete="off"
						spellCheck={false}
						placeholder={search ? "Search topic" : "https://…"}
						value={input}
						maxLength={search ? 200 : 1600}
						onChange={(event) => {
							setInput(event.target.value);
							setConsent(false);
							setNote("");
						}}
					/>
					<small>
						{search
							? "Search returns up to three snippets."
							: "Use a direct public page under 1 MiB. No credentials, query, fragment or redirect."}{" "}
						Never send private material or secret links.
					</small>
					<label>
						<input
							type="checkbox"
							checked={consent}
							disabled={pending || !input.trim()}
							onChange={(event) => setConsent(event.target.checked)}
						/>{" "}
						Send this {search ? "query to English Wikipedia" : "URL to the site"} from my Pi. No lesson or chat
						attached.
					</label>
					{pending ? (
						<div className={css.line}>
							<progress aria-label="Looking up source" />
							<button type="button" disabled={cancel.pending} onClick={stop}>
								Cancel lookup
							</button>
						</div>
					) : (
						<button type="button" disabled={!consent || !input.trim()} onClick={start}>
							Look up
						</button>
					)}
				</div>
			) : (
				<div className={css.group}>
					<small>
						Unverified {search ? "search snippets" : "page excerpt"} · {new Date(result.at).toLocaleString()}.
						Check before sharing.
					</small>
					{result.items.map((item) => (
						<div className={css.source} key={item.url}>
							<strong>{item.title}</strong>
							<small>{item.url}</small>
							<div>{item.excerpt}</div>
						</div>
					))}
					{synthesis ? (
						<div className={css.source}>
							<strong>Model synthesis · unverified</strong>
							<div>{synthesis}</div>
							<button type="button" onClick={() => setSynthesis("")}>
								Remove synthesis
							</button>
						</div>
					) : (
						synthesize &&
						evidence &&
						(evidence.length > 16000 ? (
							<small>Too much text to synthesize.</small>
						) : (
							<>
								<input
									type="text"
									aria-label="Research question"
									maxLength={500}
									placeholder="What should the model look for?"
									value={question}
									disabled={thinking}
									onChange={(event) => setQuestion(event.target.value)}
								/>
								<small>
									Optional paid call: send this question and the sources above to the session model, separately
									from the lesson.
								</small>
								<button type="button" disabled={thinking || !question.trim()} onClick={summarize}>
									{thinking ? "Synthesizing…" : "Synthesize with model"}
								</button>
							</>
						))
					)}
					<small>
						{blocked
							? "Finish the open question or plan before sharing."
							: "Review the evidence draft before sending it to the tutor. Sent messages are shared in this session."}
					</small>
					<div className={css.line}>
						<button
							type="button"
							disabled={blocked || thinking}
							onClick={() => draft(researchDraft(result, synthesis || undefined))}
						>
							Draft evidence
						</button>
						<button
							type="button"
							disabled={thinking}
							onClick={() => {
								setResult(undefined);
								setSynthesis("");
								setNote("");
								setQuestion("");
								setInput("");
							}}
						>
							Discard
						</button>
					</div>
				</div>
			)}
			{note && <output>{note}</output>}
		</details>
	);
}
