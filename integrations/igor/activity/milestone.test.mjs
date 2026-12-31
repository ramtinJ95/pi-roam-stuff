import assert from "node:assert/strict";
import { test } from "node:test";
import { milestone, plain, projectTag, publishable } from "./milestone.ts";

test("routine answers and incomplete or redacted announcements stay off Feed", () => {
  for (const text of [
    "Implemented: Search. Tests passed.", "Review complete: no issues.", "Review findings: stale cache",
    "Blocked: model error", "Plan:\nMilestone: demo. Verified: example", "> Owner needed: hold. Action: approve",
    "Milestone: not checked", "Milestone: done. Verified: ", "Significant finding: no impact given",
    "Owner needed: no action given", "Milestone: release. Verified: " + "x".repeat(350),
  ]) assert.equal(milestone(text), undefined, text);
  assert.equal(publishable("milestone", plain("Live. Verified: https://example.test")), false);
});

test("only the first line with evidence, impact or an owner action is eligible", () => {
  assert.deepEqual(milestone("**Milestone:** Offline mode works. Verified: restart test passed.\nPrivate notes."), {
    kind: "milestone", summary: "Offline mode works. Verified: restart test passed.",
  });
  assert.equal(milestone("Significant finding: sync loses edits. Impact: data loss.").kind, "review");
  assert.equal(milestone("Owner needed: launch paused. Action: approve the budget.").kind, "blocked");
  assert.doesNotMatch(plain("@bots #wrong ![image](data:abc)"), /@|#|\[/);
  assert.equal(plain("see https://example.test"), "Details in the source session.");
});

test("project aliases normalize names, including non-Latin and punctuation-only names", () => {
  assert.equal(projectTag("  Todo & Finance / v2  "), "todo-finance-v2");
  assert.equal(projectTag("Åre 旅行"), "åre-旅行");
  assert.equal(projectTag("…"), "project");
});
