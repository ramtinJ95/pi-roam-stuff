// Check real pointer input, saving, re-opening and permissions in the sandbox.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";
import html from "../generated/editor.js";

const browser = await chromium.launch({
	executablePath: process.env.CHROMIUM_BIN || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
});
try {
	const page = await browser.newPage();
	page.setDefaultTimeout(8000);
	page.on("pageerror", (e) => console.error(e.message.slice(0, 250)));
	page.on("console", (m) => {
		if (m.type() === "error") console.error(m.text().slice(0, 180));
	});
	await page.route("http://localhost/", (route) =>
		route.fulfill({
			contentType: "text/html",
			headers: { "Content-Security-Policy": "default-src 'none'; script-src 'self'; frame-src 'self'" },
			body: '<iframe width="1150" height="660" sandbox="allow-scripts allow-downloads"></iframe>',
		}),
	);
	await page.route("http://localhost/editor", (route) => route.fulfill({ contentType: "text/html", body: html }));
	await page.goto("http://localhost/");
	const blank = { revision: 0, scene: '{"elements":[],"files":{},"appState":{}}', preview: "" };
	async function load(snapshot, editable) {
		await page.evaluate(
			({ snapshot, editable }) => {
				const f = document.querySelector("iframe").cloneNode(false);
				document.querySelector("iframe").replaceWith(f);
				const token = crypto.randomUUID();
				window.onmessage = (e) => {
					if (e.source !== f.contentWindow || e.data?.whiteboard !== token) return;
					const port = e.ports[0];
					window.port = port;
					port.onmessage = ({ data }) => {
						if (data.ready) return;
						if (data.thumbnail) {
							window.thumbnail = data;
							return;
						}
						window.saved = data;
						port.postMessage({ revision: data.revision + 1 });
					};
					port.postMessage({ init: true, snapshot, editable, theme: "dark" });
				};
				f.src = `/editor#dark:${token}`;
			},
			{ snapshot, editable },
		);
	}
	await load(blank, true);
	const frame = page.frameLocator("iframe");
	const errors = [];
	page.on("pageerror", (e) => errors.push(e.message));
	await frame.locator("canvas.interactive").waitFor();
	await frame.locator('[data-testid="toolbar-rectangle"]').locator("..").click();
	await page.mouse.move(400, 240);
	await page.mouse.down();
	await page.mouse.move(650, 410, { steps: 6 });
	await page.mouse.up();
	await page.waitForFunction(() => window.saved);
	const result = await page.evaluate(() => window.saved);
	assert.equal(JSON.parse(result.scene).elements[0].type, "rectangle");
	assert.ok(result.preview.startsWith("/9j/"));
	// Panning/zooming is local. Receiving an agent edit shouldn't reset our view.
	await frame.getByLabel("Zoom in", { exact: true }).first().click();
	const zoom = await frame
		.getByText(/^1[1-9]0%$/)
		.first()
		.innerText();
	// A tool edit has no image until a writable editor renders it.
	await page.evaluate((s) => window.port.postMessage({ snapshot: s }), { ...result, revision: 2, preview: "" });
	await page.waitForFunction(() => window.thumbnail?.revision === 2);
	await frame.getByText(zoom, { exact: true }).first().waitFor();
	// A competing edit must not replace an unsaved drawing.
	await frame.locator('[data-testid="toolbar-ellipse"]').locator("..").click();
	await page.mouse.move(420, 240);
	await page.mouse.down();
	await page.mouse.move(530, 360, { steps: 4 });
	await page.mouse.up();
	await page.evaluate((s) => window.port.postMessage({ snapshot: s }), { ...result, revision: 3 });
	const download = page.waitForEvent("download");
	await frame.getByText("Download local copy").click();
	const rescue = JSON.parse(await readFile(await (await download).path(), "utf8"));
	assert.deepEqual(
		rescue.elements.map((e) => e.type),
		["rectangle", "ellipse"],
	);
	await frame.getByText("Discard local & reload").click();
	await frame.getByText("Yes, load latest").click();
	await load({ ...result, revision: 3 }, false);
	await frame.getByText("View only", { exact: true }).waitFor();
	await frame.locator("canvas.interactive").waitFor();
	assert.equal(await frame.locator('[data-testid="toolbar-rectangle"]').count(), 0);
	assert.deepEqual(errors, []);
	console.log("Editor drew a rectangle, emitted a JPEG and reopened read-only");
} finally {
	await browser.close();
}
