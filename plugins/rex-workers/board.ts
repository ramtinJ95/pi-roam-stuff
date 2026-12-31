// Shared by value between the optional Comms staging overlay and this worker.
// No remote can impersonate a person or write arbitrary posts through it.
import { plugin } from "@earendil-works/pi-roam/v1";
import type { ConversationId, Tx } from "@earendil-works/pi-roam/v1/worker";

export type BoardSink = {
	post(tx: Tx, conversation: ConversationId, author: string, text: string, thread?: string): Promise<string | undefined>;
	refresh(): void;
};
export const Board = plugin("rex-workers").registry<BoardSink, BoardSink | undefined>("board", { version: 1 });
