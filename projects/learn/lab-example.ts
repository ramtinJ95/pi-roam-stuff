import type { LabSpec } from "./lab.ts";

// Just data: the interpreter and renderer have no cache-specific operations.
export const cacheLab: LabSpec = {
	title: "Which request survives?",
	instruction:
		"Step through the requests. The leftmost item is evicted first. Switch to FIFO and watch what changes on a hit.",
	stream: { label: "Requests", value: "A B A C A" },
	controls: [
		{ id: "capacity", label: "Capacity", value: 2, min: 1, max: 32, integer: true },
		{ id: "policy", label: "Policy", value: "LRU", choices: ["LRU", "FIFO"] },
	],
	state: [
		{ id: "cache", initial: [], next: "nextCache" },
		{ id: "hits", initial: 0, next: "total" },
	],
	rules: [
		{ id: "hit", op: "has", args: ["$cache", "$event"] },
		{ id: "fifo", op: "eq", args: ["$policy", "FIFO"] },
		{ id: "keep", op: "and", args: ["$hit", "$fifo"] },
		{ id: "other", op: "remove", args: ["$cache", "$event"] },
		{ id: "recent", op: "push", args: ["$other", "$event"] },
		{ id: "trimmed", op: "last", args: ["$recent", "$capacity"] },
		{ id: "nextCache", op: "if", args: ["$keep", "$cache", "$trimmed"] },
		{ id: "increment", op: "if", args: ["$hit", 1, 0] },
		{ id: "total", op: "add", args: ["$hits", "$increment"] },
		{ id: "result", op: "if", args: ["$hit", "Hit", "Miss"] },
	],
	outputs: [
		{ id: "cache", label: "Cache · oldest first" },
		{ id: "result", label: "Result" },
		{ id: "hits", label: "Hits" },
	],
	tests: [
		{
			stream: "A B A C A",
			expect: [
				{ id: "cache", value: ["C", "A"] },
				{ id: "hits", value: 2 },
				{ id: "result", value: "Hit" },
			],
		},
		{
			stream: "A B A C A",
			controls: [{ id: "policy", value: "FIFO" }],
			expect: [
				{ id: "cache", value: ["C", "A"] },
				{ id: "hits", value: 1 },
				{ id: "result", value: "Miss" },
			],
		},
		{
			stream: "x,y,x,x",
			controls: [{ id: "capacity", value: 1 }],
			expect: [
				{ id: "cache", value: ["x"] },
				{ id: "hits", value: 1 },
			],
		},
	],
};
