import test from "node:test";
import assert from "node:assert/strict";
import { closeColleagues, orderByRecentActivity, withDirectory } from "./directory.mjs";

const person = (id, extra = {}) => ({ id, name: id, email: `${id}@example.test`, department: "Engineering", contactDetails: "+27 000", githubUsername: "secret", hasOpsAccess: true, opsActive: true, lastSeenAt: "x", accountStatus: "Active", ...extra });

test("everyone appears, but private details stay with those who could already see them", () => {
  const everyone = [person("me"), person("mate"), person("far", { department: "Sales" }), person("gone", { accountStatus: "Suspended" })];
  const result = withDirectory(everyone, [everyone[0]]);
  assert.deepEqual(result.map((item) => item.id), ["me", "mate", "far"]);
  assert.equal(result[0].contactDetails, "+27 000");
  for (const entry of result.slice(1)) {
    assert.equal(entry.directoryOnly, true);
    assert.equal(entry.email, `${entry.id}@example.test`);
    for (const field of ["contactDetails", "githubUsername", "hasOpsAccess", "opsActive", "lastSeenAt"]) assert.equal(field in entry, false, field);
  }
});

test("managers also get the last-active time, still without private details", () => {
  const [, entry] = withDirectory([person("me"), person("far")], [person("me")], { activity: true });
  assert.equal(entry.lastSeenAt, "x");
  assert.equal("contactDetails" in entry, false);
});

test("someone already fully visible is not duplicated, even when inactive", () => {
  const gone = person("gone", { accountStatus: "Suspended" });
  assert.deepEqual(withDirectory([gone], [gone]), [gone]);
});

test("close colleagues are the manager, then direct reports, then the same function", () => {
  const me = person("me", { reportsTo: "boss" });
  const people = [me, person("zed"), person("report", { reportsTo: "me", department: "Sales" }), person("boss", { department: "Leadership" }), person("other", { department: "Sales" }), person("left", { accountStatus: "Suspended" })];
  assert.deepEqual(closeColleagues(me, people).map((item) => item.id), ["boss", "report", "zed"]);
});

test("without a function, only the manager and direct reports count", () => {
  const me = person("me", { department: "Unassigned", reportsTo: "boss" });
  const people = [me, person("boss"), person("stray", { department: "Unassigned" })];
  assert.deepEqual(closeColleagues(me, people).map((item) => item.id), ["boss"]);
});

test("recently active people come first and those never seen come last, by name", () => {
  const people = [person("zed"), person("old"), person("amy"), person("now")];
  const order = orderByRecentActivity(people, new Map([["old", 1000], ["now", 9000]]));
  assert.deepEqual(order.map((item) => item.id), ["now", "old", "amy", "zed"]);
  assert.deepEqual(people.map((item) => item.id), ["zed", "old", "amy", "now"], "the original list is not reordered");
});
