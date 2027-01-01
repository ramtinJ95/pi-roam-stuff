import {
	type BlockNode,
	githubTags,
	type InlineNode,
	type ListItemNode,
	type PhrasingNode,
	parse,
} from "@earendil-works/elanor-markdown/core";
import { inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import type { Check, LessonState } from "./lesson.ts";

export function numberOf(q: Check) {
	return q.openedAt ?? q.askedAt;
}

// Only the labels are shared by all three types of experiment.
type ExampleCheck = Check & { lab?: { title?: string }; visual?: { title?: string } };
export function exampleTitle(check: ExampleCheck) {
	if (check.lab) return check.lab.title || "Lab";
	if (check.visual) return check.visual.title || "Visual";
	return check.demo?.title;
}

export type Line = {
	at: number;
	kind: "Heading" | "Message" | "Question" | "Demo";
	label: string;
	author?: "Tutor" | "Learner";
	person?: string;
	heading?: number;
	inCheck?: boolean;
};

// Parse the same Markdown as Pi's answer renderer, not raw # lines. Preserve
// the heading's ordinal, including nested and repeated headings in one entry.
type Node = BlockNode | InlineNode | ListItemNode | PhrasingNode;
function words(node: Node): string {
	if ("children" in node) return node.children.map(words).join("");
	switch (node.type) {
		case "text":
			return node.value;
		case "inlineCode":
			return node.code;
		case "math":
			return node.tex;
		case "mention":
			return `@${node.name}`;
		case "fileReference":
			return node.path;
		case "image":
			return node.alt;
		default:
			return " ";
	}
}
export function headings(markdown: string) {
	const labels: string[] = [];
	function walk(node: Node) {
		if (node.type === "heading") labels.push(words(node).trim() || "Untitled");
		else if ("children" in node) node.children.forEach(walk);
	}
	parse(markdown, { breaks: true, allowedTags: githubTags }).forEach(walk);
	return labels;
}

// Index the same visible message parts as Transcript. Never traverse arbitrary
// entry data, tool calls/results, reasoning, sender or mention expansion blocks.
export function messageLines(entry: EntryRecord): Line[] {
	const m = entry.model?.[0];
	if (!m) return [];
	let text = "";
	const tutor = entry.kind === "pi.assistant" && m.role === "assistant";
	if (tutor) {
		text = m.content.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n\n");
	} else if (m.role === "user" && inputAuthor(entry)?.kind === "person") {
		text =
			typeof m.content === "string"
				? m.content
				: saidParts(m.content, entry)
						.flatMap((p) => (p.type === "text" ? [p.text] : []))
						.join("\n\n");
	}
	if (!text.trim()) return [];
	const at = entry.id;
	const author = inputAuthor(entry);
	const result: Line[] = [
		{
			at,
			kind: "Message",
			label: text,
			author: tutor ? "Tutor" : "Learner",
			...(author?.kind === "person" && author.person ? { person: author.person } : {}),
		},
	];
	if (tutor)
		headings(text).forEach((label, heading) => {
			result.push({ at, kind: "Heading", label, heading });
		});
	return result;
}

export function lessonLines(s: LessonState): Line[] {
	const lines: Line[] = [];
	for (const check of [...s.history, s.pending]) {
		if (!check) continue;
		const at = numberOf(check);
		if (check.teaching)
			headings(check.teaching).forEach((label, heading) => {
				lines.push({ at, kind: "Heading", label, heading, inCheck: true });
			});
		lines.push({
			at,
			kind: "Question",
			label:
				check === s.pending && (check.kind === "quiz" || check.kind === "explain")
					? "Check your understanding"
					: check.question,
		});
		const title = exampleTitle(check);
		if (title) lines.push({ at, kind: "Demo", label: title });
	}
	return lines;
}
export function filterLines(lines: Line[], kind: string, query: string, me?: string) {
	const term = query.trim().toLowerCase();
	return lines
		.filter(
			(line) =>
				(kind === "All" || line.kind === kind || (kind === "Mine" && !!me && line.person === me)) &&
				line.label.toLowerCase().includes(term),
		)
		.sort((a, b) => a.at - b.at);
}

export type Citation = {
	at: number;
	quote: string;
	source: "Lesson" | "Message" | "Discussion";
	offset?: number;
	field?: string;
	thread?: number;
};
export function cite(c: Citation) {
	const thread = c.thread === undefined ? "" : ` · lesson #${c.thread}`;
	const position = c.offset === undefined ? "" : `, position ${c.offset + 1}`;
	return `[${c.source} #${c.at}${thread}${c.field ? ` · ${c.field}` : ""}${position}]\n${c.quote
		.split("\n")
		.map((line) => `> ${line}`)
		.join("\n")}`;
}
export type Geometry = { left: number; top: number; width: number; height: number };
export function fit(box: Geometry, bounds: Pick<Geometry, "width" | "height">): Geometry {
	const width = Math.min(bounds.width, Math.max(310, box.width));
	const height = Math.min(bounds.height, Math.max(360, box.height));
	return {
		width,
		height,
		left: Math.max(0, Math.min(bounds.width - width, box.left)),
		top: Math.max(0, Math.min(bounds.height - height, box.top)),
	};
}
