import { Resolver } from "node:dns/promises";
import type { IncomingMessage } from "node:http";
import { get, type RequestOptions } from "node:https";
import { isIP, isIPv4 } from "node:net";
import { type Caller, type Ctx, callerKeyOf, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { OwnerAccess } from "@earendil-works/pi-roam/v1/server";
import type { ResearchRequest, ResearchResult } from "./research.ts";

const byteLimit = 1024 * 1024;
const invalid = "Use a public HTTPS page without credentials, query, fragment or custom port.";
function destination({ mode, input, consent }: ResearchRequest) {
	if (consent !== true) throw new Error("Confirm this lookup before sending.");
	const raw = input.trim();
	if (mode === "wikipedia") {
		if (!raw || raw.length > 200 || /\p{C}/u.test(raw))
			throw new Error("Enter a short public search (up to 200 characters).");
		const target = new URL("https://en.wikipedia.org/w/api.php");
		target.search = new URLSearchParams({
			action: "query",
			list: "search",
			srsearch: raw,
			srlimit: "3",
			srprop: "snippet",
			format: "json",
			formatversion: "2",
		}).toString();
		return target;
	}
	// Reject ambiguous URL syntax before WHATWG canonicalisation (including empty credentials).
	if (
		mode !== "url" ||
		!/^https:\/\/[a-z0-9.-]+(?::443)?(?:\/[^\s\\?#]*)?$/i.test(raw) ||
		/\p{C}/u.test(raw) ||
		/%(?:0[0-9a-f]|1[0-9a-f]|7f)/i.test(raw)
	)
		throw new Error(invalid);
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		throw new Error(invalid);
	}
	const h = url.hostname;
	if (
		url.href.length > 2048 ||
		url.pathname.startsWith("//") ||
		h.length > 253 ||
		isIP(h) ||
		!h.includes(".") ||
		h.split(".").some((part) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)) ||
		/\.(?:localhost|local|lan|home|internal|onion|invalid|test|example|arpa|corp)$/i.test(h)
	)
		throw new Error(invalid);
	return url;
}

// Only IPv4 A records; never pass through mapped IPv6, NAT64 or a resolver's
// automatic family fallback. Reject the entire answer set on any special address.
export function publicIPv4(address: string) {
	if (!isIPv4(address)) return false;
	const [a, b, c] = address.split(".").map(Number);
	return !(
		a === 0 ||
		a === 10 ||
		a === 127 ||
		a >= 224 ||
		(a === 100 && b >= 64 && b <= 127) ||
		(a === 169 && b === 254) ||
		(a === 172 && b >= 16 && b <= 31) ||
		(a === 192 &&
			(b === 168 ||
				(b === 0 && (c === 0 || c === 2)) ||
				(b === 31 && c === 196) ||
				(b === 52 && c === 193) ||
				(b === 88 && c === 99) ||
				(b === 175 && c === 48))) ||
		(a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
		(a === 203 && b === 0 && c === 113) ||
		address === "168.63.129.16"
	);
}

async function addresses(host: string, signal: AbortSignal) {
	const resolver = new Resolver({ timeout: 2000, tries: 2 });
	const stop = () => resolver.cancel();
	signal.addEventListener("abort", stop, { once: true });
	try {
		return await resolver.resolve4(`${host}.`);
	} finally {
		signal.removeEventListener("abort", stop);
	}
}
function open(options: RequestOptions): Promise<IncomingMessage> {
	return new Promise((resolve, reject) => {
		get(options, resolve).on("error", reject);
	});
}
const network = { addresses, open };
async function readPage(url: URL, search: boolean, signal: AbortSignal, net: typeof network) {
	signal.throwIfAborted();
	const ips = await net.addresses(url.hostname, signal);
	signal.throwIfAborted();
	if (!ips.length || !ips.every(publicIPv4)) throw new Error(invalid);
	// Pin the validated address in the TCP connection. SNI, certificate verification
	// and Host still use the original DNS name. No pooled socket, proxy or redirects.
	const res = await net.open({
		hostname: ips[0],
		family: 4,
		port: 443,
		servername: url.hostname,
		rejectUnauthorized: true,
		agent: false,
		path: url.pathname + url.search,
		maxHeaderSize: 16384,
		signal,
		headers: {
			Host: url.hostname,
			Accept: search ? "application/json" : "text/html,text/plain,text/markdown",
			"Accept-Encoding": "identity",
			"User-Agent": "LearnResearch/0.5 (Pi Roam; user-requested educational lookup)",
		},
	});
	// Also interrupt an idle response stream after the HTTPS request has finished sending.
	const stop = () => res.destroy();
	signal.addEventListener("abort", stop, { once: true });
	try {
		signal.throwIfAborted();
		const header = res.headers["content-type"]?.toLowerCase() ?? "";
		const type = header.split(";")[0].trim();
		if (
			res.statusCode !== 200 ||
			res.headers.location ||
			(search ? type !== "application/json" : !["text/html", "text/plain", "text/markdown"].includes(type)) ||
			(res.headers["content-encoding"] ?? "identity") !== "identity" ||
			Number(res.headers["content-length"]) > byteLimit
		)
			throw new Error("Unsupported response.");
		const chunks: Buffer[] = [];
		let size = 0;
		for await (const chunk of res) {
			signal.throwIfAborted();
			size += chunk.length;
			if (size > byteLimit) throw new Error("Page too large.");
			chunks.push(chunk);
		}
		signal.throwIfAborted();
		if (!res.complete) throw new Error("Incomplete response.");
		return { type, text: new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, size)) };
	} finally {
		signal.removeEventListener("abort", stop);
		res.destroy();
	}
}
function clean(s: string, max: number) {
	const text = s
		.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, " ")
		.replace(/\s+/gu, " ")
		.trim();
	return text.length <= max ? text : `${text.slice(0, max - 1).toWellFormed()}…`;
}
const entities: Record<string, string> = { lt: "<", gt: ">", amp: "&", nbsp: " ", quot: '"', apos: "'" };
// Text extraction, not an HTML sanitizer. No returned strings enter an HTML or Markdown renderer.
function plain(html: string) {
	const parts: string[] = [];
	let hidden = "",
		start = 0;
	for (const tag of html.matchAll(/<([^<>]*)>/g)) {
		if (!hidden) parts.push(html.slice(start, tag.index));
		const name = /^\s*(\/?[a-z0-9]+)/i.exec(tag[1])?.[1].toLowerCase();
		if (hidden && name === `/${hidden}`) hidden = "";
		else if (
			!hidden &&
			name &&
			["script", "style", "noscript", "svg", "nav", "footer", "head", "template"].includes(name)
		)
			hidden = name;
		start = tag.index + tag[0].length;
	}
	if (!hidden) parts.push(html.slice(start));
	return parts.join(" ").replace(/&(lt|gt|amp|nbsp|quot|apos|#\d{1,7}|#x[\da-f]{1,6});/gi, (_, code: string) => {
		if (code[0] !== "#") return entities[code.toLowerCase()];
		const n = Number(code.slice(1).replace(/^x/i, "0x"));
		return n <= 0x10ffff ? String.fromCodePoint(n) : " ";
	});
}
function snippets(text: string): ResearchResult["items"] {
	const rows = JSON.parse(text)?.query?.search;
	if (!Array.isArray(rows)) throw new Error("Invalid search.");
	const seen = new Set<number>();
	return rows.slice(0, 3).flatMap((row) => {
		if (
			!row ||
			!Number.isSafeInteger(row.pageid) ||
			row.pageid < 1 ||
			seen.has(row.pageid) ||
			typeof row.title !== "string" ||
			typeof row.snippet !== "string"
		)
			return [];
		const excerpt = clean(plain(row.snippet), 900);
		seen.add(row.pageid);
		return excerpt
			? [{ title: clean(row.title, 200), url: `https://en.wikipedia.org/?curid=${row.pageid}`, excerpt }]
			: [];
	});
}

export async function researchPage(
	request: ResearchRequest,
	signal: AbortSignal,
	net = network,
): Promise<ResearchResult> {
	const url = destination(request);
	const search = request.mode === "wikipedia";
	try {
		const { text, type } = await readPage(url, search, signal, net);
		const items = search
			? snippets(text)
			: [
					{
						title: clean(url.hostname, 200),
						url: url.href,
						excerpt: clean(type === "text/html" ? plain(text) : text, 3000),
					},
				];
		if (!items.length || !items[0].excerpt) throw new Error("Empty.");
		return { at: Date.now(), items };
	} catch {
		// Never send network errors, server responses or resolver details to the client.
		signal.throwIfAborted();
		throw new Error(
			search
				? "No readable Wikipedia results. Try a different query."
				: "Cannot read this page. Use a direct, public UTF-8 page up to 1 MiB. Redirects are blocked.",
		);
	}
}

type ServerCtx = Ctx<PiRoamPrincipal>;
async function requireOwner(caller: Caller, ctx: ServerCtx) {
	if (caller.kind === "person" && (await ctx.get(OwnerAccess, { callerKey: callerKeyOf(caller) })).owner.value)
		return caller.person;
	throw new Error("Only a Pi owner can request web research.");
}

// Scoped to the live server facet. The RPC owns the whole job; no detached task,
// lesson writes or transcript messages. Different clients cannot cancel one another.
export function createResearchService(run = researchPage) {
	const active = new Map<string, { id: string; controller: AbortController }>();
	return {
		methods(thing: string, caller: Caller) {
			return {
				async research(request: ResearchRequest, ctx: ServerCtx) {
					const who = await requireOwner(caller, ctx);
					const key = JSON.stringify([thing, who]);
					if (active.has(key) || active.size >= 4)
						throw new Error("A lookup is already running. Try again shortly.");
					const controller = new AbortController();
					const timeout = AbortSignal.timeout(12000);
					const signal = AbortSignal.any([
						controller.signal,
						timeout,
						...(ctx.abortSignal ? [ctx.abortSignal] : []),
					]);
					active.set(key, { id: request.id, controller });
					try {
						signal.throwIfAborted();
						const result = await run(request, signal);
						signal.throwIfAborted();
						return result;
					} catch (error) {
						if (signal.aborted) throw new Error(timeout.aborted ? "Lookup timed out." : "Lookup cancelled.");
						throw error;
					} finally {
						active.delete(key);
					}
				},
				async cancelResearch({ id }: { id: string }, ctx: ServerCtx) {
					const job = active.get(JSON.stringify([thing, await requireOwner(caller, ctx)]));
					if (!job || job.id !== id) return false;
					job.controller.abort();
					return true;
				},
			};
		},
	};
}
