// Private build adapter: only the reviewed text and standalone declarations
// below are used. No upstream scripts, dependency installation or runtime fetches.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const commit = "6a3584ff2e2823c4b038c9816a986102f42eacba";
const blobs = {
	LICENSE: "be3f7b28e564e7dd05eaf59d64adba1a4065ac0e",
	"src/agent/prompts/practice/10-doctrine.md": "18ca22c525a9ba90c539af8569cde3c3428aa0ae",
	"src/agent/prompts/prober/10-probe-doctrine.md": "46c4c6f699f5396fe11fc4ddea60cac9ac38ff0f",
	"src/agent/prompts/shared/10-voice.md": "e42359765d42b220e903dd2fe15a20ad401e4282",
	"src/agent/prompts/shared/15-accuracy.md": "e474ee6a763fa7331b8027d09b4eb5be981f34ef",
	"src/agent/prompts/shared/16-mental-model.md": "916fa30fad99143abea7de88f0822c96ffaf7ac5",
	"src/agent/prompts/shared/17-learning-evidence.md": "51e0af75b629054255b5c64792f342533e46f057",
	"src/agent/prompts/shared/20-question-tools.md": "3aec6b7db8e6c16c279132a92e7d685fcb06a94c",
	"src/agent/prompts/shared/25-confidence.md": "fc6d88389cdd891491b58a7a4a26d26442fab625",
	"src/agent/prompts/side-chat/90-style.md": "b31e939a614f0414b349b9b25f6f3600f2b820f1",
	"src/agent/prompts/teacher/05-method.md": "4c5ae02e14920203933bf058d85dc49de79a8665",
	"src/agent/prompts/teacher/10-planning.md": "79f92808e80be75977edfa2b352223fe2dd3ac41",
	"src/agent/prompts/teacher/20-teaching.md": "ed423b5b5e730c365e7da41559dee09c2a453dd8",
	"src/agent/prompts/teacher/28-predictions.md": "ee7f38f54e440d1def22660250f6eb450e4662dc",
	"src/agent/prompts/teacher/30-question-principles.md": "54d9441f3bd7e33cb825b1cc4550c9f5c0f84ece",
	"src/core/question-core.ts": "6634c5e5bf5cf7ec57bf316527d2ee0ec1d4b145",
	"src/core/value-debris.ts": "0a7888cdd8d05967d953cc8f14ed22f1a1040210",
};
const root = `generated/learnharness-${commit}`;
async function load(path) {
	const local = join(root, path);
	let file;
	try {
		file = await readFile(process.env.LEARNHARNESS_DIR ? join(process.env.LEARNHARNESS_DIR, path) : local);
	} catch (e) {
		if (e.code !== "ENOENT" || process.env.LEARNHARNESS_DIR) throw e;
		if (!process.argv.includes("--fetch"))
			throw new Error(
				"Missing " +
					path +
					". Run npm run upstream once, or set LEARNHARNESS_DIR to a pinned LearnHarness checkout. See README.",
			);
		const res = await fetch(`https://raw.githubusercontent.com/amosblomqvist/learnharness/${commit}/${path}`, {
			signal: AbortSignal.timeout(30000),
			redirect: "error",
		});
		if (!res.ok) throw new Error(`${path}: ${res.status}`);
		file = Buffer.from(await res.arrayBuffer());
	}
	const hash = createHash("sha1").update(`blob ${file.length}\0`).update(file).digest("hex");
	if (hash !== blobs[path]) throw new Error(`Wrong LearnHarness revision or file contents: ${path}`);
	await mkdir(dirname(local), { recursive: true });
	await writeFile(local, file);
	return [path, file.toString("utf8")];
}
const files = Object.fromEntries(await Promise.all(Object.keys(blobs).map(load)));
const banner =
	"// LearnHarness 0.9.3, Amos Blomqvist and contributors. AGPL-3.0-only; see LEARNHARNESS-LICENSE.\n// https://github.com/amosblomqvist/learnharness/tree/" +
	commit +
	"\n// Modified for private Roam use: selected declarations and method sections only; see upstream-build.mjs.\n";
const core = files["src/core/question-core.ts"];
// Extract complete, hash-pinned pure declarations by their top-level names.
// Exclude TypeBox, plugin and Electron transport code. Never evaluate source here.
function declaration(name) {
	const re = new RegExp(`^(?:export )?(?:interface|type|const|function) ${name}\\b`, "m");
	const start = core.search(re);
	if (start < 0) throw new Error(`Missing declaration: ${name}`);
	const source = core.slice(start);
	const end = source.search(/^(?:export )?(?:type|const) /) === 0 ? source.indexOf("\n") : source.search(/\n}$/m) + 2;
	if (end <= 1) throw new Error(`Incomplete declaration: ${name}`);
	return source.slice(0, end);
}
const names = [
	"QuizOption",
	"QuestionKind",
	"OptionOrder",
	"RawOptions",
	"parseOptionsIfString",
	"QUIZ_QUESTION_TYPES",
	"QuizQuestionType",
	"normalizeQuizType",
	"questionNeedsReveal",
	"CONFIDENCE_STOPS",
	"DEFAULT_CONFIDENCE_INDEX",
	"normalizeWithPositions",
	"seededRandom",
	"shuffleOptions",
	"OPTION_LETTERS",
	"questionDisplayOptions",
	"optionLetterAt",
	"isCorrect",
];
const question = [banner, files["src/core/value-debris.ts"], ...names.map(declaration)].join("\n\n");
const prompts = {};
for (const [path, body] of Object.entries(files)) {
	if (!path.startsWith("src/agent/prompts/")) continue;
	const key = path.split("prompts/")[1].slice(0, -3);
	// Keep the teaching decisions. Omit unsupported tool names and the Mermaid wire format.
	const selected = {
		"prober/10-probe-doctrine": [[1, 32]],
		"teacher/10-planning": [
			[1, 13],
			[27, 31],
			[35, 39],
			[42, 42],
		],
		"shared/20-question-tools": [
			[5, 20],
			[26, 28],
		],
	}[key];
	prompts[key] = selected
		? selected
				.map(([a, b]) =>
					body
						.split("\n")
						.slice(a - 1, b)
						.join("\n"),
				)
				.join("\n\n")
		: body;
}
await writeFile("generated/learnharness-questions.ts", `${question}\n`);
await writeFile(
	"generated/learnharness-prompts.ts",
	`${banner}export const fragments = ${JSON.stringify(prompts, null, 2)};\n`,
);
await writeFile("generated/LEARNHARNESS-LICENSE", files.LICENSE);
console.log("Verified LearnHarness", commit, Object.keys(prompts).length, "prompt sources and question core.");
