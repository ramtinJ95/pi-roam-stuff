import { passageLimit } from "./library.ts";
import type { NoteDetail } from "./vendor/vault/contract.ts";

type Source = Pick<NoteDetail, "id" | "space" | "path" | "title" | "content" | "updatedAt">;
type Range = { start: number; length: number; hash: string };
export type VaultReference = { citation: string; id: string; updatedAt: number; range?: Range };

export function sameSource(a: Source, b: Source) {
	return (
		a.id === b.id &&
		a.space === b.space &&
		a.path === b.path &&
		a.title === b.title &&
		a.updatedAt === b.updatedAt &&
		a.content === b.content
	);
}

export type Selection = { note: Source; excerpt: string; revision: number };

// Check the active UI as well as a fresh Vault read. On a project/map move,
// lost grant, ambiguous map or deselection the keyed editor unmounts and
// clears its active selection, even if the outstanding Vault read succeeds.
export function verifySelection(expected: Selection, active: Selection | undefined, fresh: Source) {
	if (!active || active.revision !== expected.revision) throw new Error("Project map changed. Review again.");
	if (
		expected.excerpt !== active.excerpt ||
		!sameSource(expected.note, active.note) ||
		!sameSource(expected.note, fresh)
	)
		throw new Error("Vault selection changed. Reselect the note and review a new excerpt.");
}

// The Vault timestamp is not a content revision. Fingerprint only an explicitly
// submitted, verbatim excerpt, never other text the reader chose to redact.
async function fingerprint(text: string) {
	const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
	return Array.from(new Uint8Array(bytes, 0, 12), (b) => b.toString(16).padStart(2, "0")).join("");
}

const noteId = /^[\w:.-]{1,768}$/;
const unsafe = /[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u;

export async function vaultCitation(note: Source, label: string, excerpt: string) {
	const title = label.trim();
	if (!noteId.test(note.id)) throw new Error("Cannot cite this Vault ID.");
	if (!title || title.length > 240 || unsafe.test(title))
		throw new Error("Use a plain citation label up to 240 characters.");
	if (!excerpt.trim() || excerpt.length > passageLimit) throw new Error("Choose an excerpt of 1–24,000 characters.");
	const start = note.content.indexOf(excerpt);
	const stamp =
		start >= 0 && globalThis.crypto?.subtle
			? [start, excerpt.length, await fingerprint(excerpt)].join(":")
			: "manual";
	return ["Vault", title, new Date(note.updatedAt).toISOString(), note.id, stamp].join(" · ");
}

// Map citations are arbitrary user input. Decode only a complete reference,
// never a link embedded somewhere in a statement or a local file name.
export function vaultReference(citation: string): VaultReference | undefined {
	if (!citation.startsWith("Vault · ") || unsafe.test(citation)) return;
	const parts = citation.slice(8).split(" · ");
	const stamp = parts.pop();
	const id = parts.pop();
	const date = parts.pop();
	const label = parts.join(" · ");
	if (!label.trim() || label.length > 240 || !id || !noteId.test(id) || !date) return;
	const updatedAt = Date.parse(date);
	if (!Number.isFinite(updatedAt) || new Date(updatedAt).toISOString() !== date) return;
	if (stamp === "manual") return { citation, id, updatedAt };
	const match = /^(\d{1,9}):(\d{1,5}):([a-f0-9]{24})$/.exec(stamp ?? "");
	if (!match || !Number(match[2]) || Number(match[2]) > passageLimit) return;
	return { citation, id, updatedAt, range: { start: Number(match[1]), length: Number(match[2]), hash: match[3]! } };
}

export async function checkEvidence(ref: VaultReference, note: Source) {
	if (note.id !== ref.id) throw new Error("Vault source unavailable.");
	if (note.updatedAt !== ref.updatedAt) return "changed";
	const range = ref.range;
	if (!range || !globalThis.crypto?.subtle) return "manual";
	const current = note.content.slice(range.start, range.start + range.length);
	return current.length === range.length && (await fingerprint(current)) === range.hash ? "match" : "changed";
}
