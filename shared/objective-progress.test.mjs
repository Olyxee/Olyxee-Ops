import test from "node:test";
import assert from "node:assert/strict";
import { applyProgress, cleanAssignees, cleanChecklist, canTrackObjective, keepOthersObjectives, mergeObjectiveProgress, mergeRemoteProgress, parseChecklistLines, progressPercent, ProgressError, uniqueObjectiveIds } from "./objective-progress.mjs";

const base = () => ({ id: "WO-01", title: "Ship", status: "Not started", checklist: cleanChecklist([{ text: "Draft" }, { text: "Review" }, { text: "Send" }]) });
const actor = { ref: "intern-31", name: "Muhammad" };

test("assignees keep only valid, unique person references", () => {
  assert.deepEqual(cleanAssignees(["intern-1", "intern-1", "account-2", "bogus", "intern-x", 7]), ["intern-1", "account-2"]);
  assert.deepEqual(cleanAssignees("intern-1"), []);
});

test("checklist drops blanks, gives every item a unique id and stays within limits", () => {
  const items = cleanChecklist([{ text: "  A  " }, { text: "" }, { text: "A" }, { id: "same", text: "B" }, { id: "same", text: "C" }]);
  assert.deepEqual(items.map((item) => item.text), ["A", "A", "B", "C"]);
  assert.equal(new Set(items.map((item) => item.id)).size, items.length);
  assert.equal(cleanChecklist(Array.from({ length: 80 }, (_, i) => ({ text: `item ${i}` }))).length, 30);
});

test("ticking an item records who and when, moves the objective along, and drives the percentage", () => {
  const objective = base();
  const first = objective.checklist[0].id;
  const next = applyProgress(objective, { op: "toggle", itemId: first, done: true }, actor, "2026-11-23T08:00:00.000Z");
  assert.equal(next.status, "In progress");
  assert.equal(next.checklist[0].done, true);
  assert.equal(next.checklist[0].doneBy, "intern-31");
  assert.equal(next.checklist[0].doneAt, "2026-11-23T08:00:00.000Z");
  assert.equal(progressPercent(next), 33);
  assert.equal(objective.checklist[0].done, false, "the original is not changed");
  const undone = applyProgress(next, { op: "toggle", itemId: first, done: false }, actor);
  assert.equal(undone.checklist[0].done, false);
  assert.equal(undone.checklist[0].doneBy, undefined);
});

test("a progress note needs text and is stored with its author and the progress at that moment", () => {
  const objective = applyProgress(base(), { op: "toggle", itemId: base().checklist[0].id, done: true }, actor);
  assert.throws(() => applyProgress(objective, { op: "note", text: "   " }, actor), ProgressError);
  const next = applyProgress(objective, { op: "note", text: "Halfway through the draft" }, actor, "2026-11-23T09:00:00.000Z");
  assert.equal(next.updates.length, 1);
  assert.equal(next.updates[0].authorId, "intern-31");
  assert.equal(next.updates[0].text, "Halfway through the draft");
  assert.equal(next.updates[0].percent, progressPercent(objective));
});

test("an unknown item or action is refused", () => {
  assert.throws(() => applyProgress(base(), { op: "toggle", itemId: "nope", done: true }, actor), /no longer exists/);
  assert.throws(() => applyProgress(base(), { op: "explode" }, actor), /Unknown/);
});

test("a manager saving a stale copy does not wipe out what an assignee recorded", () => {
  const server = applyProgress(applyProgress(base(), { op: "toggle", itemId: base().checklist[0].id, done: true }, actor), { op: "note", text: "On it" }, actor);
  const stale = { ...base(), title: "Ship it properly" };          // the manager's copy, from before the assignee worked
  const [merged] = mergeObjectiveProgress([server], [stale]);
  assert.equal(merged.title, "Ship it properly");                  // the manager's edit is kept
  assert.equal(merged.checklist[0].done, true);                    // the assignee's tick is kept
  assert.equal(merged.updates.length, 1);                          // and so is the note
});

test("a manager can add and remove checklist items without disturbing ticks on the rest", () => {
  const server = applyProgress(base(), { op: "toggle", itemId: base().checklist[1].id, done: true }, actor);
  const edited = { ...server, checklist: [...server.checklist.slice(1), { id: "ck-new", text: "Extra", done: false }].map((item) => ({ ...item, done: false })) };
  const [merged] = mergeObjectiveProgress([server], [edited]);
  assert.deepEqual(merged.checklist.map((item) => [item.text, item.done]), [["Review", true], ["Send", false], ["Extra", false]]);
});

test("a brand new objective starts clean even if the browser claims ticks and notes", () => {
  const fresh = { id: "WO-02", title: "New", assigneeIds: ["intern-3", "nope"], checklist: [{ text: "One", done: true, doneBy: "intern-9" }], updates: [{ id: "x", text: "forged" }] };
  const [merged] = mergeObjectiveProgress([], [fresh]);
  assert.deepEqual(merged.assigneeIds, ["intern-3"]);
  assert.equal(merged.checklist[0].done, false);
  assert.equal(merged.checklist[0].doneBy, undefined);
  assert.equal("updates" in merged, false);
});

test("notes sent by a browser are ignored; only the server's notes survive", () => {
  const server = applyProgress(base(), { op: "note", text: "Real note" }, actor);
  const [merged] = mergeObjectiveProgress([server], [{ ...server, updates: [{ id: "forged", authorId: "account-17", text: "I approve" }] }]);
  assert.deepEqual(merged.updates.map((update) => update.text), ["Real note"]);
});

test("ticks sent by a browser are ignored for existing items", () => {
  const server = base();
  const forged = { ...server, checklist: server.checklist.map((item) => ({ ...item, done: true })) };
  const [merged] = mergeObjectiveProgress([server], [forged]);
  assert.equal(merged.checklist.every((item) => item.done === false), true);
});

test("saving an objective nobody touched gives back exactly what is stored", () => {
  const stored = applyProgress(applyProgress(base(), { op: "toggle", itemId: base().checklist[0].id, done: true }, actor, "2026-11-23T08:00:00.000Z"), { op: "note", text: "Going well" }, actor, "2026-11-23T09:00:00.000Z");
  const plain = { id: "WO-09", title: "Plain", status: "Not started", priority: "High" };
  const merged = mergeObjectiveProgress([stored, plain], JSON.parse(JSON.stringify([stored, plain])));
  assert.equal(JSON.stringify(merged), JSON.stringify([stored, plain]));
});

test("the browser picks up other people's ticks and notes, and keeps everything else it has", () => {
  const server = applyProgress(applyProgress(base(), { op: "toggle", itemId: base().checklist[0].id, done: true }, actor), { op: "note", text: "Hello" }, actor);
  const local = [{ ...base(), title: "Edited locally" }];
  const merged = mergeRemoteProgress(local, [server]);
  assert.equal(merged[0].title, "Edited locally");
  assert.equal(merged[0].checklist[0].done, true);
  assert.equal(merged[0].updates.length, 1);
  assert.equal(merged[0].status, "In progress");
  assert.equal(mergeRemoteProgress(merged, [server]), merged, "nothing new returns the same list");
});

test("pasted lines become one step each, with bullets, numbers and checkbox marks removed", () => {
  const pasted = [
    "Steps:",
    "- Draft the outline",
    "* Collect the data",
    "1. Build the first version",
    "2) Review with the team",
    "[ ] Send to the client",
    "- [x] Archive the files",
    "",
    "   ",
    "• Final check   with   spaces",
    "-----",
  ].join("\r\n");
  assert.deepEqual(parseChecklistLines(pasted), [
    "Draft the outline", "Collect the data", "Build the first version", "Review with the team",
    "Send to the client", "Archive the files", "Final check with spaces",
  ]);
});

test("steps already on the list, and repeats in the paste, are not added twice", () => {
  assert.deepEqual(parseChecklistLines("A\na\nB\nb\nC", ["b"]), ["A", "C"]);
});

test("a single line gives one step, nothing gives none, and long lines are shortened", () => {
  assert.deepEqual(parseChecklistLines("Just one thing"), ["Just one thing"]);
  assert.deepEqual(parseChecklistLines("   "), []);
  assert.deepEqual(parseChecklistLines(undefined), []);
  assert.equal(parseChecklistLines("x".repeat(500))[0].length, 200);
});

test("objectives that share an id are given their own, the first keeps it", () => {
  const list = [{ id: "WO-05", title: "Manager's" }, { id: "WO-04", title: "Four" }, { id: "WO-05", title: "CEO's" }, { id: "WO-06", title: "Six" }, { id: "WO-06", title: "Six again" }];
  const fixed = uniqueObjectiveIds(list);
  assert.deepEqual(fixed.map((item) => item.id), ["WO-05", "WO-04", "WO-07", "WO-06", "WO-08"]);
  assert.deepEqual(fixed.map((item) => item.title), list.map((item) => item.title));
  assert.deepEqual(uniqueObjectiveIds(list), fixed, "same input, same result");
  assert.equal(uniqueObjectiveIds(fixed), fixed, "a clean list is left alone");
});

test("after the ids are repaired, ticking reaches the right objective", () => {
  const list = uniqueObjectiveIds([
    { id: "WO-05", managerId: "account-3", status: "Not started" },
    { id: "WO-05", managerId: "account-17", assigneeIds: ["intern-35"], status: "Not started", checklist: cleanChecklist([{ text: "Call" }]) },
  ]);
  const mine = list.find((item) => canTrackObjective(item, "intern-35"));
  assert.equal(mine.id, "WO-06");
  assert.equal(applyProgress(mine, { op: "toggle", itemId: mine.checklist[0].id, done: true }, actor).checklist[0].done, true);
});

test("a manager saving an old copy cannot disturb or drop objectives that are not theirs", () => {
  const stored = [
    { id: "A", managerId: "account-3", title: "Mine", status: "Not started" },
    { id: "B", managerId: "account-17", title: "Theirs", status: "In progress" },
    { id: "C", managerId: "account-17", title: "Added later", status: "Not started" },
  ];
  const incoming = [{ id: "A", managerId: "account-3", title: "Mine, edited", status: "In progress" }, { id: "B", managerId: "account-17", title: "Theirs", status: "Not started" }];
  const result = keepOthersObjectives(stored, incoming, new Set(["account-3"]));
  assert.deepEqual(result.map((item) => [item.id, item.title, item.status]), [["A", "Mine, edited", "In progress"], ["B", "Theirs", "In progress"], ["C", "Added later", "Not started"]]);
});

test("an older copy never moves an objective back to not started", () => {
  const server = applyProgress(base(), { op: "note", text: "Started" }, actor);
  const [merged] = mergeObjectiveProgress([server], [base()]);
  assert.equal(merged.status, "In progress");
});

test("the owner, the team lead and the people it was handed to can track progress", () => {
  const objective = { managerId: "account-1", teamLeadId: "account-3", assigneeIds: ["intern-4"] };
  assert.deepEqual(["account-1", "account-3", "intern-4", "intern-9"].map((ref) => canTrackObjective(objective, ref)), [true, true, true, false]);
});
