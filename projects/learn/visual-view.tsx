import { useMemo, useRef, useState } from "react";
import css from "./visual.module.css";
import { labelBounds, type Mark, type VisualSpec, validateVisual } from "./visual.ts";
import { figureSize } from "./visual-image.ts";

export { FigurePicker } from "./visual-picker.tsx";

const palette = { ink: "#223751", blue: "#1554bb", teal: "#046a60", red: "#b52a25", violet: "#7839aa" };

function Stroke({ mark, halo = false }: { mark: Mark; halo?: boolean }) {
	const { x, y } = mark;
	const color = halo ? "white" : palette[mark.color ?? "ink"];
	const pen = { stroke: color, strokeWidth: halo ? 7 : 3, fill: "none" };
	switch (mark.kind) {
		case "label": {
			if (halo) return null;
			const rect = labelBounds(mark);
			const width = rect.right - rect.left;
			return (
				<g>
					<rect x={rect.left} y={rect.top} width={width} height={32} rx={6} fill="white" />
					<text
						fill={color}
						fontSize={17}
						fontWeight={600}
						fontFamily="ui-monospace, monospace"
						x={x}
						y={y}
						textAnchor="middle"
						dominantBaseline="central"
						textLength={width - 16}
						lengthAdjust="spacingAndGlyphs"
					>
						{mark.text}
					</text>
				</g>
			);
		}
		case "circle":
			return <circle {...pen} cx={x} cy={y} r={mark.r} />;
		case "box":
			return <rect {...pen} x={x} y={y} width={mark.w} height={mark.h} rx={4} />;
		case "line":
			return <line {...pen} x1={x} y1={y} x2={mark.x2} y2={mark.y2} />;
		case "arrow": {
			const { x2, y2 } = mark;
			const angle = (Math.atan2(y2 - y, x2 - x) * 180) / Math.PI;
			return (
				<g {...pen}>
					<line x1={x} y1={y} x2={x2} y2={y2} />
					<polyline transform={`translate(${x2} ${y2}) rotate(${angle})`} points="-11,-4 0,0 -11,4" />
				</g>
			);
		}
	}
}

export function VisualView({
	spec,
	image,
	inspect,
}: {
	spec: VisualSpec;
	image?: string;
	inspect?: (svg: SVGSVGElement) => void;
}) {
	const svg = useRef<SVGSVGElement>(null);
	const [actual, setActual] = useState(false);
	const [original, setOriginal] = useState(false);
	const [failedImage, setFailedImage] = useState<string>();
	const error = useMemo(() => {
		try {
			validateVisual(spec);
			if (spec.figure) {
				if (!image) return "Saved figure unavailable.";
				const size = figureSize(image);
				if (size.width !== spec.width || size.height !== spec.height)
					return "The saved figure does not match this annotation.";
			}
		} catch {
			return "Cannot display this visual safely.";
		}
	}, [spec, image]);
	if (error) return <p role="alert">{error}</p>;
	if (spec.figure && image === failedImage) return <p role="alert">Could not decode the saved figure.</p>;
	const { width, height, title, description, marks } = spec;
	return (
		<figure className={css.visual}>
			<figcaption>
				<strong>{title}</strong>
				<div>{description}</div>
			</figcaption>
			<div className={css.frame}>
				<svg
					ref={svg}
					role="img"
					aria-label={title}
					viewBox={`0 0 ${width} ${height}`}
					width={width}
					height={height}
					style={{ width: actual ? width : "100%", maxWidth: actual ? "none" : width }}
					strokeLinecap="round"
					strokeLinejoin="round"
				>
					<title>{title}</title>
					<desc>{description}</desc>
					{spec.figure && (
						<image href={image} x={0} y={0} width={width} height={height} onError={() => setFailedImage(image)} />
					)}
					{spec.figure &&
						!original &&
						marks.map((mark, i) => <Stroke key={`halo:${mark.kind}:${i}`} mark={mark} halo />)}
					{(!spec.figure || !original) &&
						marks.map((mark, i) => <Stroke key={`mark:${mark.kind}:${i}`} mark={mark} />)}
				</svg>
			</div>
			<div className={css.row}>
				<button type="button" aria-pressed={actual} onClick={() => setActual(!actual)}>
					Actual size
				</button>
				{spec.figure && (
					<button type="button" aria-pressed={original} onClick={() => setOriginal(!original)}>
						Original only
					</button>
				)}
				{inspect && !original && (
					<button
						type="button"
						onClick={() => {
							if (svg.current) inspect(svg.current);
						}}
					>
						Check drawing with model
					</button>
				)}
				<small>
					{width} × {height}
				</small>
			</div>
		</figure>
	);
}
