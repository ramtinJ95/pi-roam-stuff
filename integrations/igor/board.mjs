// Extend ONLY the staged copy. Fail on drift instead of silently publishing
// as the owner through Comms' people-only pane API.
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function stageBoard(comms, rex) {
  const file = join(comms, "worker.ts");
  const source = readFileSync(file, "utf8");
  const anchor = "const setSwarmTools = (active: boolean) => {";
  if (source.split(anchor).length !== 2 || source.includes("RexBoard"))
    throw Error("Review Comms Board integration against this Igor revision");
  copyFileSync(join(rex, "board.ts"), join(comms, "rex-board.ts"));
  const imports = [
    'import { Board as RexBoard } from "./rex-board.ts";',
    'import { publishBoardPost, notifySubscribers, ThreadStates } from "./board/board-engine.ts";',
  ];
  const sink = `self.contribute(RexBoard, {
		async post(tx, conversation, author, text, thread) {
			const use = settings();
			if (!use || use.disabled.value.includes("board")) return;
			const boardId = boardIdOf();
			if (thread && ((await tx.doc(ThreadStates, boardId, null)).threads[thread]?.status ?? "open") !== "open")
				thread = undefined; // Never reopen a thread a person closed.
			const post = await publishBoardPost(tx, {
				boardId, rootConversationId: conversation, author, text,
				...(thread ? { threadId: thread } : { channel: "rex" }),
			});
			await notifySubscribers(tx, boardId, post, agents, conversation);
			return post.threadId;
		},
		refresh: bumpRevision,
	});
	`;
  writeFileSync(file, imports.join("\n") + "\n" + source.replace(anchor, sink + anchor));
}
