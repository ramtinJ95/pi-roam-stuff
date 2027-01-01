import { useId, useMemo, useState } from "react";
import css from "./lab.module.css";
import { type LabSpec, type LabValue, runLab } from "./lab.ts";

export function LabView({ spec }: { spec: LabSpec }) {
	// Preservation across snapshot refreshes, not across changes to the program.
	return <Experiment key={JSON.stringify(spec)} spec={spec} />;
}

function display(value: LabValue) {
	if (typeof value !== "object") return String(value) || "∅";
	if (!value.length) return "Empty";
	return (
		<ol className={css.items}>
			{value.map((item, i) => (
				<li key={`${i}:${item}`}>{item || "∅"}</li>
			))}
		</ol>
	);
}

function Experiment({ spec }: { spec: LabSpec }) {
	const title = useId();
	const hint = useId();
	const [stream, setStream] = useState(spec.stream.value);
	const [fields, setFields] = useState<Record<string, string>>({});
	const [position, seek] = useState(0);
	const { frames, error } = useMemo(() => {
		const controls = Object.fromEntries(
			(spec.controls ?? []).map((c) => {
				const raw = fields[c.id];
				if (raw === undefined) return [c.id, c.value];
				return [c.id, "choices" in c ? raw : raw.trim() ? Number(raw) : NaN];
			}),
		);
		try {
			return { frames: runLab(spec, { stream, controls }) };
		} catch (e) {
			return {
				frames: [],
				error: e instanceof Error ? e.message.replace(/^Revise lab: /, "") : "Check your inputs.",
			};
		}
	}, [spec, stream, fields]);
	const frame = frames[position - 1];
	const mode = spec.stream.mode;
	return (
		<section className={css.lab} data-learn-lab="" aria-labelledby={title}>
			<h3 id={title}>{spec.title}</h3>
			<p>{spec.instruction}</p>
			<label>
				{spec.stream.label}
				<input
					type="text"
					spellCheck={false}
					autoComplete="off"
					maxLength={512}
					aria-describedby={hint}
					value={stream}
					onChange={(e) => {
						setStream(e.target.value);
						seek(0);
					}}
				/>
			</label>
			<small id={hint}>
				{mode === "ticks"
					? "Number of steps · 1–96"
					: mode === "characters"
						? "One step per character · up to 96"
						: "Separate up to 96 entries with spaces or commas."}
			</small>
			<div className={css.fields}>
				{spec.controls?.map((c) => {
					const field = `${title}-${c.id}`;
					const value = fields[c.id] ?? c.value;
					const change = (text: string) => {
						setFields({ ...fields, [c.id]: text });
						seek(0);
					};
					return (
						<label key={c.id} htmlFor={field}>
							{c.label}
							{"choices" in c ? (
								<select id={field} value={value} onChange={(e) => change(e.target.value)}>
									{c.choices.map((option) => (
										<option key={option} value={option}>
											{option}
										</option>
									))}
								</select>
							) : (
								<input
									id={field}
									type="number"
									step={c.integer ? 1 : "any"}
									min={c.min}
									max={c.max}
									value={value}
									onChange={(e) => change(e.target.value)}
								/>
							)}
						</label>
					);
				})}
			</div>
			<div className={css.actions}>
				<button type="button" disabled={position < 2} onClick={() => seek(position - 1)}>
					Back
				</button>
				<button type="button" disabled={position >= frames.length} onClick={() => seek(position + 1)}>
					Step
				</button>
				<button type="button" className={css.run} disabled={!frames.length} onClick={() => seek(frames.length)}>
					Run
				</button>
				<button
					type="button"
					title="Restore original inputs and rewind"
					onClick={() => {
						setStream(spec.stream.value);
						setFields({});
						seek(0);
					}}
				>
					Reset
				</button>
			</div>
			{error && <p role="alert">{error}</p>}
			<div aria-live="polite" aria-atomic="true">
				{frame ? (
					<div className={css.frame}>
						<div>
							Step {position} of {frames.length} · <strong>{frame.event}</strong>
						</div>
						<dl>
							{spec.outputs.map((o) => (
								<div key={o.id}>
									<dt>{o.label}</dt>
									<dd>{display(frame.values[o.id])}</dd>
								</div>
							))}
						</dl>
					</div>
				) : (
					!error && <small>{frames.length} steps · Step advances once. Run shows the final result.</small>
				)}
			</div>
			{frame && frames.length > 1 && (
				<input
					type="range"
					min={1}
					max={frames.length}
					step={1}
					value={position}
					aria-label="Inspect simulation step"
					onChange={(e) => seek(Number(e.target.value))}
				/>
			)}
		</section>
	);
}
