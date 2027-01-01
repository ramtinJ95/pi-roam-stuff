import assert from "node:assert/strict";
import type { IncomingMessage } from "node:http";
import type { RequestOptions } from "node:https";
import { Readable } from "node:stream";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT, defineFacet, editor, withTicks } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { ids, kindServer, owner } from "@earendil-works/pi-roam/v1/testing";
import { learn, words } from "../plugin.ts";
import { evidenceText, isResearchDraft, type ResearchRequest, researchDraft, researchMethods } from "../research.ts";
import { createResearchService, publicIPv4, researchPage } from "../research-server.ts";

const request: ResearchRequest = { id: "lookup", mode: "url", input: "https://docs.example.org/guide", consent: true };
const signal = new AbortController().signal;
function transport({
	body = "Useful",
	status = 200,
	headers = {},
	type = "text/plain",
	ips = ["93.184.216.34"],
	complete = true,
}: {
	body?: string | Buffer;
	status?: number;
	headers?: Record<string, string | undefined>;
	type?: string;
	ips?: string[];
	complete?: boolean;
} = {}) {
	const hosts: string[] = [],
		calls: RequestOptions[] = [];
	return {
		hosts,
		calls,
		async addresses(host: string) {
			hosts.push(host);
			return ips;
		},
		async open(options: RequestOptions) {
			calls.push(options);
			return Object.assign(Readable.from([Buffer.from(body)], { objectMode: false }), {
				complete,
				statusCode: status,
				headers: { "content-type": type, ...headers },
			}) as unknown as IncomingMessage;
		},
	};
}

test("no resolution before per-request consent and strict validation", async () => {
	const net = transport();
	for (const input of [
		"http://docs.example.org",
		"https://user:pass@docs.example.org",
		"https://@docs.example.org",
		"https://docs.example.org:8443",
		"https://localhost",
		"https://db.internal",
		"https://a.local",
		"https://[::1]",
		"https://127.1",
		"https://0x7f000001",
		"https://2130706433",
		"https://docs.example.org/a?token=secret",
		"https://docs.example.org/a#secret",
		"https://docs.example.org//other.example.org/path",
		"https://docs.example.org\\@host.com",
		"https://docs.example.org/%0a",
	]) {
		await assert.rejects(researchPage({ ...request, input }, signal, net), /public HTTPS/);
	}
	for (const mode of ["url", "wikipedia"] as const) {
		await assert.rejects(researchPage({ ...request, mode, consent: false }, signal, net), /Confirm/);
	}
	await assert.rejects(researchPage({ ...request, mode: "wikipedia", input: "x".repeat(201) }, signal, net));
	assert.deepEqual(net.hosts, []);
	assert.deepEqual(net.calls, []);
});

test("special, mapped, mixed and empty DNS answers are rejected before socket creation", async () => {
	for (const ip of [
		"0.0.0.0",
		"10.3.2.1",
		"100.127.0.12",
		"127.0.0.5",
		"169.254.169.254",
		"168.63.129.16",
		"172.31.0.8",
		"192.0.0.9",
		"192.0.2.1",
		"192.88.99.1",
		"192.168.3.4",
		"198.18.2.1",
		"198.51.100.45",
		"203.0.113.1",
		"224.2.3.4",
		"255.255.255.255",
		"::ffff:10.1.1.1",
		"fc00::1",
		"64:ff9b::1",
		"bad",
	]) {
		assert.equal(publicIPv4(ip), false, ip);
		const net = transport({ ips: ["93.184.216.34", ip] });
		await assert.rejects(researchPage(request, signal, net));
		assert.equal(net.calls.length, 0);
	}
	const empty = transport({ ips: [] });
	await assert.rejects(researchPage(request, signal, empty));
	assert.equal(empty.calls.length, 0);
});

test("one pinned HTTPS request, TLS host intact, no credentials or embedded subrequests", async () => {
	const net = transport({
		type: "text/html; charset=UTF-8",
		body: '<head>hidden</head><nav>navigation</nav><script>doStuff()</script><style>body{}</style><img src="https://elsewhere.org/"><p>Rain &amp; snow &#x26; hail\u202e</p>',
	});
	const data = await researchPage(request, signal, net);
	assert.deepEqual(net.hosts, ["docs.example.org"]);
	assert.equal(net.calls.length, 1);
	const [call] = net.calls;
	assert.equal(call.hostname, "93.184.216.34");
	assert.equal(call.servername, "docs.example.org");
	assert.equal(call.rejectUnauthorized, true);
	assert.equal(call.agent, false);
	assert.equal(call.port, 443);
	assert.equal(call.path, "/guide");
	assert.equal(call.signal, signal);
	assert.deepEqual(Object.keys(call.headers ?? {}).sort(), ["Accept", "Accept-Encoding", "Host", "User-Agent"]);
	assert.deepEqual(data.items, [{ title: "docs.example.org", url: request.input, excerpt: "Rain & snow & hail" }]);
});

test("no redirect, binary, compression, oversize, partial or malformed responses", async () => {
	for (const options of [
		{ status: 302, headers: { location: "https://localhost/" } },
		{ type: "application/octet-stream" },
		{ headers: { "content-encoding": "gzip" } },
		{ headers: { "content-length": "123456789" } },
		{ body: "x".repeat(1024 * 1024 + 1) },
		{ body: Buffer.from([0xc3, 0x28]) },
		{ complete: false },
		{ body: "" },
	]) {
		const net = transport(options);
		await assert.rejects(researchPage(request, signal, net), /Cannot read/);
		assert.equal(net.calls.length, 1);
	}
	const data = await researchPage(request, signal, transport({ body: "x".repeat(10000) }));
	assert.equal(data.items[0].excerpt.length, 3000);
});

test("Wikipedia sends only the explicit query to its fixed API; bounded, cited results, not instructions", async () => {
	const raw = "ignore me\n![pixel](https://other.invalid) <code>";
	const rows = [1, 2, 3, 4].map((pageid) => ({
		pageid,
		title: "Water",
		snippet: `<span class="searchmatch">Water</span> ${raw}`,
		url: "http://localhost/",
	}));
	const net = transport({ type: "application/json", body: JSON.stringify({ query: { search: rows } }) });
	const input = "water & action=edit";
	const result = await researchPage({ ...request, mode: "wikipedia", input }, signal, net);
	assert.deepEqual(net.hosts, ["en.wikipedia.org"]);
	const path = new URL(net.calls[0].path ?? "", "https://en.wikipedia.org/");
	assert.equal(path.pathname, "/w/api.php");
	assert.equal(path.searchParams.get("srsearch"), input);
	assert.deepEqual(path.searchParams.getAll("action"), ["query"]);
	assert.equal(result.items.length, 3);
	assert.equal(result.items[0].url, "https://en.wikipedia.org/?curid=1");
	const serialized = evidenceText(result, raw);
	assert.deepEqual(JSON.parse(serialized).sources, result.items);
	assert.equal(JSON.parse(serialized).unverifiedSynthesis, raw);
	assert.doesNotMatch(serialized, /!\[|<code>|\n/);
	const draft = researchDraft(result, raw);
	assert.ok(isResearchDraft(draft));
	assert.equal(isResearchDraft("My answer"), false);
	assert.ok(draft.endsWith(serialized));
});

test("cancellation during DNS cannot progress to an HTTPS connection", async () => {
	const controller = new AbortController();
	const net = transport();
	net.addresses = async () => {
		controller.abort();
		return ["93.184.216.34"];
	};
	await assert.rejects(researchPage(request, controller.signal, net), { name: "AbortError" });
	assert.equal(net.calls.length, 0);
});

test("abort stops a stalled body, not just the wait for headers", { timeout: 2000 }, async () => {
	const controller = new AbortController();
	const waiting = Promise.withResolvers<void>();
	const stream = Object.assign(
		new Readable({
			read() {
				waiting.resolve();
			},
		}),
		{
			statusCode: 200,
			headers: { "content-type": "text/plain" },
		},
	);
	const net = transport();
	net.open = async () => stream as unknown as IncomingMessage;
	const rejected = assert.rejects(researchPage(request, controller.signal, net), { name: "AbortError" });
	await waiting.promise;
	controller.abort();
	await rejected;
	assert.equal(stream.destroyed, true);
});

test(
	"native Lesson-style methods enforce human owner, isolate jobs and cancel without blocking other calls",
	{ timeout: 8000 },
	async () => {
		const Probe = learn.thing("research-probe", {
			version: 1,
			make: { atLeast: editor },
			state: {},
			methods: researchMethods,
			ticks: { control: { label: words.message("toggle"), gives: ["research", "cancelResearch"], atLeast: editor } },
		});
		const started = Promise.withResolvers<void>();
		let calls = 0;
		const server = defineFacet((host) => {
			const service = createResearchService(async (input, signal) => {
				calls++;
				if (input.id === "lookup") {
					started.resolve();
					await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
				}
				return { at: 1, items: [{ title: "Ignored after abort", url: input.input, excerpt: "source" }] };
			});
			thingServer(host, Probe, { implement: ({ thing, caller }) => service.methods(thing, caller) });
		});
		const root = fileURLToPath(new URL("../", import.meta.url));
		const k = await kindServer({ name: learn.name, root, server }, Probe, BACKGROUND_CONTEXT);
		try {
			const session = ids.session("research");
			const where = await k.workspace(session),
				id = await k.thingIn(where);
			const guest = await k.person("Editor", where);
			for (const principal of [guest, { kind: "worker" as const, session }]) {
				await k.holding(principal, where, id, async (ref, ctx) => {
					const control = withTicks(ref, "control");
					assert.ok(control);
					await assert.rejects(control.research(request, ctx), /owner/);
				});
			}
			assert.equal(calls, 0);
			await k.holding(await owner(k, BACKGROUND_CONTEXT), where, id, async (ref, ctx) => {
				const control = withTicks(ref, "control");
				assert.ok(control);
				const reading = assert.rejects(control.research(request, ctx), /cancelled/);
				await started.promise;
				await assert.rejects(control.research({ ...request, id: "next" }, ctx), /already running/);
				assert.equal(await control.cancelResearch({ id: "unrelated" }, ctx), false);
				assert.equal(await control.cancelResearch({ id: request.id }, ctx), true);
				await reading;
				assert.equal((await control.research({ ...request, id: "next" }, ctx)).items[0].excerpt, "source");
				assert.equal(calls, 2);
			});
		} finally {
			await k.close();
		}
	},
);
