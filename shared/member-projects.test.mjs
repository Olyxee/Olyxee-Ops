import test from "node:test";
import assert from "node:assert/strict";
import { objectiveProjectIds } from "./member-projects.mjs";

const objectives = [
  { id: "a", managerId: "account-1", assigneeIds: ["intern-2"], projectIds: ["p1"] },
  { id: "b", managerId: "account-1", teamLeadId: "intern-2", projectIds: ["p2"] },
  { id: "c", managerId: "account-1", assigneeIds: ["intern-3"], projectIds: ["p3"] },
];

test("a person sees only the projects behind work handed to them", () => {
  assert.deepEqual([...objectiveProjectIds(objectives, "intern-2")].sort(), ["p1", "p2"]);
  assert.deepEqual([...objectiveProjectIds(objectives, "intern-9")], []);
  assert.deepEqual([...objectiveProjectIds(objectives, undefined)], []);
  assert.deepEqual([...objectiveProjectIds(null, "intern-2")], []);
});
