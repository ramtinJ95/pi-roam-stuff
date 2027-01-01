// Build a self-contained, offline editor; isolate its CSS and global keyboard handlers from Roam.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const dist = dirname(fileURLToPath(import.meta.resolve("@excalidraw/excalidraw")));
const { outputFiles } = await build({
	entryPoints: ["editor.jsx"],
	bundle: true,
	minify: true,
	write: false,
	outdir: "generated",
	format: "iife",
	jsx: "automatic",
	conditions: ["production"],
	loader: { ".woff2": "dataurl" },
	define: { "process.env.NODE_ENV": '"production"', "import.meta.env.DEV": "false" },
	plugins: [
		{
			name: "local-fonts",
			setup(b) {
				b.onLoad({ filter: /excalidraw\/dist\/prod\/.*\.js$/ }, async ({ path }) => {
					const src = await readFile(path, "utf8");
					const paths = [...new Set(src.match(/\.\/fonts\/[\w/-]+\.woff2/g) ?? [])];
					let contents = src;
					for (const font of paths) {
						// The 12 MB CJK fallback is replaced by system fallback; no remote requests.
						const uri = font.includes("/Xiaolai/")
							? "data:font/woff2;base64,"
							: `data:font/woff2;base64,${(await readFile(join(dist, font))).toString("base64")}`;
						contents = contents.replaceAll(font, uri);
					}
					return { contents };
				});
			},
		},
	],
});
const asset = (ext) => outputFiles.find((f) => f.path.endsWith(ext)).text;
const html =
	"<!doctype html><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none';style-src 'unsafe-inline';script-src 'unsafe-inline' 'wasm-unsafe-eval';font-src data: blob:;img-src data: blob:;connect-src data: blob:;worker-src blob:\"><style>" +
	asset(".css") +
	'html{background:transparent}html[data-theme=dark]{color-scheme:dark;background:#121212}html[data-theme=dark] #notice{color:#e6e3fa;background:#29283b}html,body,#root{margin:0;height:100%;overflow:hidden}#notice{position:fixed;z-index:1000;bottom:12px;left:50%;transform:translateX(-50%);padding:6px 10px;border-radius:9px;font:12px system-ui;color:#45415c;background:#f1f0ff;max-width:55%;text-align:center}#notice:empty{display:none}#notice button{margin-left:6px;cursor:pointer}</style><div id="root"></div><div id="notice" role="status">Opening drawing…</div><script>' +
	asset(".js").replace(/<\/script/gi, "<\\/script") +
	"</script>";
await mkdir("generated", { recursive: true });
await writeFile("generated/editor.js", `export default ${JSON.stringify(html)};\n`);
await writeFile("generated/editor.d.ts", "declare const html: string;\nexport default html;\n");

// Deploy without development dependencies. This also keeps the SDK outside the
// facet root when the test worker resolves the host's published contracts.
const { copyFile } = await import("node:fs/promises");
const out = process.env.WB_STAGE ? "dist/staging/whiteboard" : "dist/whiteboard";
await mkdir(`${out}/generated`, { recursive: true });
for (const file of [
	"contract.ts",
	"messages.ts",
	"plugin.ts",
	"web.tsx",
	"shortcut.tsx",
	"server.ts",
	"scene.ts",
	"worker.ts",
	"plugin.json",
	"generated/editor.js",
]) {
	await copyFile(file, `${out}/${file}`);
}
for (const file of ["README.md", "CHANGELOG.md", "tsconfig.json", "generated/editor.d.ts"])
	await copyFile(file, `${out}/${file}`);
const { devDependencies, scripts: _scripts, ...manifest } = JSON.parse(await readFile("package.json", "utf8"));
await writeFile(
	`${out}/package.json`,
	JSON.stringify(
		{ ...manifest, devDependencies: { "@earendil-works/pi-roam": devDependencies["@earendil-works/pi-roam"] } },
		null,
		2,
	),
);
