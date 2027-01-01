// Pi bundles each facet, permits no dynamic imports and serves no third-party worker script.
// Use PDF.js's own in-process transport and keep both namespaces private to the facet.
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { build } from "esbuild";

await mkdir("generated", { recursive: true });
await build({
	stdin: {
		contents: 'import "pdfjs-dist/build/pdf.worker.mjs"; export {getDocument} from "pdfjs-dist";',
		resolveDir: process.cwd(),
	},
	bundle: true,
	format: "esm",
	platform: "browser",
	target: "es2023",
	minify: true,
	banner: {
		js: "/*! Mozilla PDF.js (Apache-2.0, see PDF-LICENSE). Bundled for Learn: private namespace, external loaders disabled. */\nconst learnPDF = {};",
	},
	define: {
		"import.meta.url": '""',
		"globalThis.pdfjsWorker": "learnPDF.worker",
		"globalThis.pdfjsLib": "learnPDF.library",
	},
	plugins: [
		{
			name: "offline-pdf",
			setup(builder) {
				builder.onLoad({ filter: /pdf(\.worker)?\.mjs$/ }, async ({ path }) => {
					const source = await readFile(path, "utf8");
					// The pinned distribution's optional external codec and fallback worker loaders.
					// No new URL or code supplied by the PDF can be used to load a module.
					const contents = source.replaceAll("await import(\n", "await __unavailable(\n");
					if (contents === source) throw new Error("Recheck PDF.js loaders after upgrade.");
					return {
						contents: `function __unavailable(){throw new Error("External PDF modules unavailable")}\n${contents}`,
					};
				});
			},
		},
	],
	outfile: "generated/pdf.js",
});
await writeFile("generated/pdf.d.ts", 'export {getDocument} from "pdfjs-dist";\n');
await copyFile("node_modules/pdfjs-dist/LICENSE", "generated/PDF-LICENSE");
