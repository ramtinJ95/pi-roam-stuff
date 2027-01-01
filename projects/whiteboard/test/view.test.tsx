import assert from "node:assert/strict";
import { it } from "node:test";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import { Canvas, CanvasView } from "../contract.ts";

it("mounts the sandbox and removes it when permission is revoked", async () => {
	const page = await componentPage({ as: "participant" });
	page.show(await page.make(Canvas), CanvasView);
	const view = await page.screen.findByTitle("Excalidraw whiteboard");
	assert.equal(view.tagName, "IFRAME");
	await waitFor(() => assert.equal(view.dataset.editor, "ready"), { timeout: 10000 });
	await page.user.click(await page.screen.findByRole("button", { name: "Share" }));
	await waitFor(() => assert.ok(document.querySelector('[data-things-manage="share"]')));
	await page.user.keyboard("{Escape}");
	await page.setRole("viewer");
	await waitFor(() => assert.ok(!view.isConnected));
	await page.screen.findByTitle("Excalidraw whiteboard");
	await page.setRole("none");
	await waitFor(() => assert.ok(!page.screen.queryByTitle("Excalidraw whiteboard")));
});
