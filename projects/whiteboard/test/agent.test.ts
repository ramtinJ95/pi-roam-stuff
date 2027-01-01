// A private Pi with a scripted model exercises the actual installed tools.
import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";

const root = fileURLToPath(
	new URL(process.env.WB_STAGE ? "../dist/staging/whiteboard/" : "../dist/whiteboard", import.meta.url),
);
it("agent creates a canvas, draws and reads back text", async () => {
	const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, context);
	try {
		const h = await testHarness(server, { plugins: [root] }, context);
		try {
			h.respond([
				fauxAssistantMessage(
					[
						fauxToolCall("codemode", {
							code: [
								'const {canvas}=await tools.ramtin__whiteboard__canvas__make({name:"Map"});',
								'await tools.ramtin__whiteboard__canvas__draw({canvas,revision:0,add:[{type:"text",x:10,y:30,text:"Entrance"}]});',
								"return await tools.ramtin__whiteboard__canvas__read({canvas});",
							].join("\n"),
						}),
					],
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage([fauxText("Done.")]),
			]);
			assert.equal((await h.ask("Mark the entrance.", context)).status, "done");
			assert.match(h.results()[0].text, /Entrance/);
		} finally {
			await h.close(context);
		}
	} finally {
		await server.close(context);
	}
});
