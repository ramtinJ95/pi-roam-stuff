import assert from "node:assert/strict";
import { it } from "node:test";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { SessionSideProvider } from "@earendil-works/pi-roam/v1/web/transcript";
import { waitFor } from "@testing-library/dom";
import { Canvas } from "../contract.ts";
import { WhiteboardShortcut } from "../shortcut.tsx";

it("opens existing and newly made whiteboards beside chat, and respects viewer access", async () => {
	const page = await componentPage({ as: "editor" });
	const existing = await page.make(Canvas, { name: "Sketchpad" });
	const opened: string[] = [];
	page.render(
		<SessionSideProvider value={{ area: "test", open: (id: unknown) => opened.push(String(id)) }}>
			<WhiteboardShortcut where={{ workspace: page.team }} focus={() => {}} insert={() => {}} />
		</SessionSideProvider>,
	);
	const menu = async () => page.user.click(await page.screen.findByRole("button", { name: "Choose whiteboard" }));
	const choose = async (name: string) => page.user.click(await page.screen.findByRole("menuitem", { name }));

	const toggle = await page.screen.findByRole("button", { name: "Whiteboard" });
	assert.equal(toggle.textContent?.trim(), "");
	await page.user.click(toggle);
	assert.deepEqual(opened, [existing]);

	await menu();
	await choose("New whiteboard…");
	// AddThing creates the board immediately because this kind has no custom form.
	await waitFor(() => assert.equal(opened.length, 2));
	assert.notEqual(opened[1], existing);

	await page.setRole("viewer");
	await page.loaded();
	await menu();
	await page.screen.findByRole("menuitem", { name: "Sketchpad" });
	assert.equal(page.screen.queryByRole("menuitem", { name: "New whiteboard…" }), null);
});
