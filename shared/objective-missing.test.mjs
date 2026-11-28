import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { missingForObjective } from "./objective-missing.mjs";

const ready = { title: "Audit", projectIds: ["p"], dueDate: "2026-12-04" };

test("the form says exactly what is still needed", () => {
  assert.equal(missingForObjective(ready), "");
  assert.equal(missingForObjective({ ...ready, projectIds: [] }), "Still needed: a project.");
  assert.equal(missingForObjective({ title: "  ", projectIds: [], dueDate: "" }), "Still needed: a title, a project and a due date.");
  assert.equal(missingForObjective({ ...ready, needsOwner: true, ownerId: "" }), "Still needed: an owner.");
});

// This failed people once: the button was off but looked on, and nothing said why.
test("a switched-off create button looks off and has its reason beside it", () => {
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  assert.match(app, /disabled=\{Boolean\(missing\)\}/);
  assert.match(app, /className="obj-missing"/);
  const css = readFileSync(new URL("../src/objective-form.css", import.meta.url), "utf8");
  assert.match(css, /\.modal-foot \.btn\.primary:disabled/);
});
