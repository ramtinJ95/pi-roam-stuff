import type { LessonState } from "./lesson.ts";
import type { NoteDetail, NoteSummary, SpaceInfo } from "./vendor/vault/contract.ts";

export const titleLimit = 100;
export const takeawayLimit = 1200;

function line(value: string) {
	return value
		.toWellFormed()
		.replace(/[\p{Cc}\p{Bidi_Control}]/gu, " ")
		.replace(/\s+/gu, " ")
		.trim();
}

function clip(value: string, limit: number) {
	const text = line(value);
	return text.length > limit ? `${text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, "")}…` : text;
}

// Only the route is suggested. Passages are opt-in, never answers, learner history or source metadata.
export function suggestions({
	plan,
	cursor,
	requires,
	passages,
}: Pick<LessonState, "plan" | "cursor" | "requires" | "passages">) {
	const topics = plan
		.slice(0, cursor + 1)
		.map((topic, i) => {
			const previous = (requires[i] ?? []).map((j) => plan[j]).filter(Boolean);
			return {
				id: `topic:${i}`,
				label: clip(topic, 80),
				title: clip(topic, titleLimit),
				takeaway: previous.length ? clip(`Builds on: ${previous.join(", ")}`, takeawayLimit) : "",
			};
		})
		.reverse();
	return [
		...topics,
		{ id: "custom", label: "Write my own", title: "", takeaway: "" },
		...(passages ?? [])
			.slice(-40)
			.reverse()
			.map((p) => ({
				id: `passage:${p.entry}`,
				label: `Passage ${p.entry} · ${clip(p.topic, 60)}`,
				title: clip(p.topic, titleLimit),
				takeaway: clip(p.text, takeawayLimit),
			})),
	];
}

export function localDay(date = new Date()) {
	return [
		date.getFullYear(),
		String(date.getMonth() + 1).padStart(2, "0"),
		String(date.getDate()).padStart(2, "0"),
	].join("-");
}

// Vault indexes even Markdown the document reader doesn't render. Don't forward markup,
// frontmatter, embeds, or extra wikilinks from a lesson passage.
function literal(text: string) {
	return text.replace(
		/[&<>[\]!*_~\x60\\#|$^{}]|:(?=\S)|^[-+=](?=\s|[-=])|(?<=^\d{1,9})[.)](?=\s)/gu,
		(char) => `&#${char.charCodeAt(0)};`,
	);
}

type Source = Pick<NoteSummary, "id" | "space" | "path" | "title">;
export function sourceRef({ id, space, path, title }: Source): Source {
	return { id, space, path, title };
}
export type Draft = {
	title: string;
	takeaway: string;
	sources: Source[];
	target:
		| { kind: "concept"; space: string }
		| { kind: "daily"; space: string; folder: string; day: string }
		| { kind: "source"; note: Source };
};

export type Reader = {
	overview(): Promise<{ spaces: Pick<SpaceInfo, "id" | "name">[]; notes: (Source & Pick<NoteSummary, "aliases">)[] }>;
	get(id: string): Promise<NoteDetail>;
	resolve(space: string, targetRaw: string, fromNoteId?: string): Promise<string | undefined>;
};

function key(text: string) {
	return line(text).normalize("NFKC").toLowerCase();
}

function conceptPath(title: string) {
	const stem = title
		.replace(/[^\p{L}\p{M}\p{N} ()+,_-]+/gu, " ")
		.replace(/\s+/gu, " ")
		.trim();
	if (!/[\p{L}\p{N}]/u.test(stem)) throw new Error("Use a title containing letters or numbers.");
	return `Learn/${stem}.md`;
}

function dailyPath(folder: string, day: string) {
	const parts = folder
		.trim()
		.replaceAll("\\", "/")
		.replace(/^\/+|\/+$/g, "")
		.split("/");
	if (folder.length > 120 || parts.some((p) => !p || p === "." || p === ".." || line(p) !== p))
		throw new Error("Check the daily folder in Vault settings.");
	return `${parts.join("/")}/${day}.md`;
}

export function isDocument(n: NoteDetail) {
	return !!n.workspaceId && !!n.thingId && n.id === `doc:${n.thingId}` && (!n.space || n.space === n.workspaceId);
}

function sameSource(n: Source | undefined, source: Source) {
	return n?.id === source.id && n.path === source.path && n.space === source.space && n.title === source.title;
}

async function sourceLinks(reader: Reader, sources: Source[], notes: Source[], space: string, dest?: string) {
	const links: string[] = [];
	const unique = new Map(sources.filter((n) => n.id !== dest).map((n) => [n.id, n]));
	if (unique.size > 8) throw new Error("Select up to eight sources or turn off source links.");
	for (const n of unique.values()) {
		if (
			!sameSource(
				notes.find((x) => x.id === n.id),
				n,
			)
		)
			throw new Error("A source changed or is unavailable. Select it again.");
		const doc = n.id.startsWith("doc:");
		const raw = doc ? n.path.replace(/\.md$/i, "") : n.title;
		if (
			!raw ||
			raw.length > 512 ||
			raw !== line(raw) ||
			!/^[\p{L}\p{M}\p{N} (),._+/'’-]+$/u.test(raw) ||
			raw.split("/").some((part) => !part || part === "." || part === "..") ||
			notes.some(
				(other) => other.id !== n.id && (doc ? key(other.path) === key(n.path) : key(other.title) === key(raw)),
			) ||
			(await reader.resolve(space, raw, dest)) !== n.id
		)
			throw new Error("A source link is ambiguous or unsafe. Deselect that note or turn off source links.");
		links.push(`[[${raw}]]`);
	}
	return links.join(" · ");
}

export type Review = {
	space: string;
	place: string;
	path: string;
	addition: string;
	existing?: Pick<NoteDetail, "workspaceId" | "thingId" | "content" | "id">;
};

// The person-facing openDaily may create before review and doesn't guarantee createOnly.
// Use Vault's effective folder and exact space; getNoteByPath(project) also finds child sessions.
export async function inspect(draft: Draft, reader: Reader): Promise<Review> {
	const { target, sources } = draft;
	const title = line(draft.title),
		takeaway = line(draft.takeaway);
	if (!title || title.length > titleLimit || takeaway.length > takeawayLimit)
		throw new Error("Check the title and takeaway length.");
	const { notes, spaces } = await reader.overview();
	const space = target.kind === "source" ? target.note.space : target.space;
	const place = spaces.find((x) => x.id === space);
	if (!place || (!space && target.kind !== "source")) throw new Error("Destination unavailable. Check Vault access.");
	let path: string;
	let existing: NoteDetail | undefined;
	if (target.kind === "concept") {
		path = conceptPath(title);
		const duplicate = notes.find(
			(n) =>
				key(n.path) === key(path) ||
				[n.title, ...n.aliases, n.path.split("/").at(-1)?.replace(/\.md$/i, "") ?? ""].some(
					(s) => key(s) === key(title),
				),
		);
		if (duplicate) {
			const name = spaces.find((x) => x.id === duplicate.space)?.name ?? "Vault";
			throw new Error(`Already in ${name}: ${duplicate.path}. Change the title or select that note to append.`);
		}
	} else if (target.kind === "daily") {
		if (localDay() !== target.day) throw new Error("The date changed. Review today’s note again.");
		path = dailyPath(target.folder, target.day);
		const matches = notes.filter((n) => n.space === space && key(n.path) === key(path));
		if (matches.length > 1) throw new Error("Multiple daily notes match. Select one to append.");
		if (matches[0]) {
			existing = await reader.get(matches[0].id);
			if (!sameSource(existing, matches[0])) throw new Error("The daily note changed. Review it again.");
		}
	} else {
		path = target.note.path;
		existing = await reader.get(target.note.id);
		if (!sameSource(existing, target.note)) throw new Error("The selected note changed. Select it again.");
	}
	if (existing && (!isDocument(existing) || existing.space !== space || key(existing.path) !== key(path)))
		throw new Error("Only the selected Roam document can be edited.");
	// A new daily note would capture a link to the same path in a different workspace.
	if (!existing && sources.some((n) => key(n.path) === key(path)))
		throw new Error("A source shares this destination path. Turn off source links.");
	const links = await sourceLinks(reader, sources, notes, space, existing?.id);
	const heading = literal(title),
		body = literal(takeaway);
	const core =
		target.kind === "concept"
			? `# ${heading}${body ? `\n\n${body}` : ""}`
			: `- Learned: ${heading}${body ? ` — ${body}` : ""}`;
	const prefix = existing
		? "\n\n"
		: target.kind === "daily"
			? `---\ntype: daily\ntitle: ${target.day}\ntags: [daily]\n---\n\n# ${target.day}\n\n## Notes\n\n`
			: "";
	const citations = links ? (target.kind === "concept" ? "\n\nSources: " : " · ") + links : "";
	const addition = `${prefix}${core}${citations}\n`;
	if (existing) {
		if (existing.content.split("\n").some((l) => l === core || l.startsWith(`${core} · [[`)))
			throw new Error("This takeaway is already in the note.");
		appendEdits(existing.content, addition);
	}
	return { space, place: place.name, path: existing?.path ?? path, addition, existing };
}

export async function publish(
	draft: Draft,
	review: Review,
	reader: Reader,
	writer: {
		active(): boolean;
		create(input: { space: string; path: string; content: string; createOnly: true }): Promise<unknown>;
		document?: {
			read(): Promise<string>;
			edit(input: ReturnType<typeof appendEdits>): Promise<unknown>;
		};
	},
) {
	const fresh = await inspect(draft, reader);
	if (
		review.space !== fresh.space ||
		review.place !== fresh.place ||
		review.path !== fresh.path ||
		review.addition !== fresh.addition ||
		review.existing?.id !== fresh.existing?.id ||
		review.existing?.workspaceId !== fresh.existing?.workspaceId ||
		review.existing?.content !== fresh.existing?.content
	)
		throw new Error("The destination changed. Review again before saving.");
	const { existing, space, path, addition } = review;
	if (!writer.active()) return;
	if (!existing) {
		await writer.create({ space, path, content: addition, createOnly: true });
		return;
	}
	if (!writer.document) throw new Error("Write permission required.");
	const markdown = await writer.document.read();
	if (markdown !== existing.content) throw new Error("The document changed. Review again before appending.");
	if (writer.active()) await writer.document.edit(appendEdits(markdown, addition));
}

// DocumentKind.edit requires unique matches and applies the batch atomically. Keep a
// short anchor (preserve other people's cursors/comments), then finish the line only
// if the new block occurs once. A competing identical append aborts the whole batch.
export function appendEdits(content: string, addition: string) {
	if (new TextEncoder().encode(content + addition).length > 512 * 1024)
		throw new Error("The note would exceed Vault’s 512 KB limit.");
	const end = Array.from(content.slice(-512)).slice(-256);
	for (let size = 1; size < 2 * end.length; size *= 2) {
		const tail = end.slice(-size).join("");
		if (content.indexOf(tail) !== content.length - tail.length) continue;
		const block = addition.trim();
		return {
			edits: [
				{ old: tail, new: `${tail}\n\n${block}` },
				{ old: block, new: `${block}\n` },
			],
		};
	}
	throw new Error("No safe append point. Choose a nonempty note with a unique ending.");
}
