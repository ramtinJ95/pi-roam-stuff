// Deliberate, project-safe summaries only. The agent judges significance and
// supplies the evidence. A successful turn or a tool call proves neither.
export const headings = {
	milestone: "Milestone",
	review: "Significant finding",
	blocked: "Owner needed",
} as const;

const required = {
	milestone: "Verified",
	review: "Impact",
	blocked: "Action",
} as const;

export function publishable(kind: keyof typeof headings, summary: string) {
	const [what, detail] = summary.split(new RegExp("\\s+" + required[kind] + ":\\s+", "i"));
	return !!what?.trim() && !!detail?.trim() && summary.length <= 360;
}

export function milestone(answer: string) {
	const line = answer.trimStart().split(/\r?\n/, 1)[0]!;
	const match = /^(?:#{1,4} +)?(?:\*\*)?([^:*]+?)(?:\*\*)?:(?:\*\*)?[ \t]+(.+)$/i.exec(line);
	if (!match) return;
	const kind = (Object.keys(headings) as (keyof typeof headings)[]).find(
		key => headings[key].toLowerCase() === match[1]!.toLowerCase(),
	);
	const summary = match[2]!.trim();
	if (kind && publishable(kind, summary)) return { kind, summary };
}

// A project name is a search alias, never a key or an authorization decision.
export function projectTag(name: string) {
	return name.normalize("NFKC").toLowerCase()
		.replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "project";
}

// Never turn generated status into a mention, tag, embedded image or link.
export function plain(summary: string) {
	if (/https?:|www\.|:\/\/|(?:^|\s)\/(?:Users|home|private)\/|(?:password|bearer|secret|token|api[_ -]?key)\b|[\w+/=-]{32,}/i.test(summary))
		return "Details in the source session.";
	return summary.replace(/@[\w.-]+/g, "").replace(/[#\x60*_[\]\\<>~&@\p{C}]/gu, " ")
		.replace(/\s+/g, " ").trim();
}
