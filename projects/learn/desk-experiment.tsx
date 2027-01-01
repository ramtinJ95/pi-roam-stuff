import { createContext, useContext } from "react";
import { exampleTitle, numberOf } from "./desk.ts";
import type { Check } from "./lesson.ts";

export const DeskActions = createContext<{ open: (at: number) => void; discuss: (at: number) => void } | undefined>(
	undefined,
);

export function OpenExperiment({ check }: { check: Check }) {
	const open = useContext(DeskActions)?.open;
	const title = exampleTitle(check);
	return open && title ? (
		<button type="button" onClick={() => open(numberOf(check))}>
			Open demo · {title}
		</button>
	) : null;
}

export function ReopenDiscussion({ at }: { at: number }) {
	const discuss = useContext(DeskActions)?.discuss;
	return discuss ? (
		<button type="button" onClick={() => discuss(at)}>
			Reopen discussion · #{at}
		</button>
	) : null;
}
