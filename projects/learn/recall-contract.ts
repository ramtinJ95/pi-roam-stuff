import { int, method, obj, PersonId, str } from "@earendil-works/pi-roam/v1";

export const recallLimit = 524288;
const revision = int({ min: 0 });
const copy = obj({ revision, json: str({ max: recallLimit }) });

export const recallState = { references: copy };
export const recallMethods = {
	shareHistory: method(copy, revision),
	historyFor: method(obj({ person: PersonId }), copy),
};
