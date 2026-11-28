import test from "node:test";
import assert from "node:assert/strict";
import { dueSummary } from "./due-text.mjs";

test("a due date reads as plain words", () => {
  assert.deepEqual(dueSummary("2026-11-27", "2026-11-28"), { text: "Overdue by 1 day", tone: "late" });
  assert.deepEqual(dueSummary("2026-11-28", "2026-11-28"), { text: "Due today", tone: "soon" });
  assert.equal(dueSummary("2026-11-29", "2026-11-28").text, "Due tomorrow");
  assert.deepEqual(dueSummary("2026-12-01", "2026-11-28"), { text: "Due in 3 days", tone: "soon" });
  assert.equal(dueSummary("2026-12-20", "2026-11-28").tone, "later");
  assert.equal(dueSummary("2026-11-01", "2026-11-28", true).tone, "done");
  assert.equal(dueSummary("", "2026-11-28").text, "No due date");
});
