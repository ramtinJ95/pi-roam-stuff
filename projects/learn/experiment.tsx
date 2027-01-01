import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { createContext, useContext, useState } from "react";
import { DemoView } from "./answer-view.tsx";
import { type DrawingReview, Studio } from "./contract.ts";
import { LabView } from "./lab-view.tsx";
import type { Check, LessonState } from "./lesson.ts";
import type { VisualSpec } from "./visual.ts";
import { VisualView } from "./visual-view.tsx";

export const Figures = createContext<LessonState["figures"]>(undefined);
type Props = { check: Check; session: SessionId; lesson: string };
export function Experiment(props: Props) {
	const { lab, demo, visual } = props.check;
	return (
		<>
			{visual && <Drawing {...props} spec={visual} />}
			{lab && <LabView spec={lab} />}
			{demo && <DemoView demo={demo} />}
		</>
	);
}

// Render only the bounded SVG subtree authored by VisualView, never a screenshot
// of the lesson, composer or surrounding application. No network resources.
async function rasterize(svg: SVGSVGElement, spec: VisualSpec) {
	const copy = svg.cloneNode(true) as SVGSVGElement;
	copy.removeAttribute("style");
	const rendered = new Image();
	rendered.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
	await rendered.decode();
	const canvas = document.createElement("canvas");
	canvas.width = spec.width;
	canvas.height = spec.height;
	const g = canvas.getContext("2d");
	if (!g) throw new Error("Cannot render image.");
	g.fillStyle = "white";
	g.fillRect(0, 0, spec.width, spec.height);
	g.drawImage(rendered, 0, 0);
	for (const quality of [0.9, 0.7, 0.5]) {
		const data = canvas.toDataURL("image/jpeg", quality);
		if (data.length <= 1000000) return data;
	}
	throw new Error("Image too large.");
}

function Drawing({ session, lesson, check, spec }: Props & { spec: VisualSpec }) {
	const figures = useContext(Figures);
	const figure = figures?.find((f) => f.id === spec.figure);
	const connection = useHeld(Studio, { session }, [] as const);
	const held = connection.kind === "ready" ? connection.held : undefined;
	const send = held?.can.send;
	const action = useAction(held);
	const [review, setReview] = useState<DrawingReview>();
	const [error, setError] = useState("");
	async function inspect(svg: SVGSVGElement) {
		if (!send || action.pending) return;
		setError("");
		setReview(undefined);
		const res = await action.run(async (ctx) =>
			send.inspectDrawing(
				{ lesson, entry: check.openedAt ?? check.askedAt, image: await rasterize(svg, spec) },
				ctx,
			),
		);
		if (res.kind !== "done") {
			setError("Could not check the rendering. Use an image-capable session model and try again.");
			return;
		}
		const { replacement } = res.value;
		if (
			replacement &&
			(replacement.width !== spec.width || replacement.height !== spec.height || replacement.figure !== spec.figure)
		) {
			setError("Rejected a revision that changed the original figure or canvas.");
			return;
		}
		setReview(res.value);
	}
	return (
		<>
			{send && (
				<small>
					Optional check: sends the rendered drawing and its specification to your session model. May incur a
					charge.
				</small>
			)}
			<VisualView spec={spec} image={figure?.data} inspect={send && !action.pending ? inspect : undefined} />
			{action.pending && <output>Checking the rendered drawing…</output>}
			{error && <p role="alert">{error}</p>}
			{review && (
				<section aria-label="Drawing review">
					<strong>Model review</strong>
					<p>{review.note}</p>
					{review.replacement && (
						<>
							<small>Proposed revision · preview only</small>
							<VisualView spec={review.replacement} image={figure?.data} />
						</>
					)}
					<button type="button" onClick={() => setReview(undefined)}>
						Close review
					</button>
				</section>
			)}
		</>
	);
}
