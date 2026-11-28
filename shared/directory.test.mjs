import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cardCircle, closeColleagues, orderByRecentActivity, withDirectory, withoutCardDetails } from "./directory.mjs";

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

test("a sign-in time counts when nothing later was recorded", () => {
  const far = person("far", { lastSeenAt: undefined, lastLoginAt: "2026-01-02T00:00:00Z" });
  assert.equal(withDirectory([far], [], { activity: true })[0].lastSeenAt, "2026-01-02T00:00:00Z");
  assert.equal("lastSeenAt" in withDirectory([far], [])[0], false, "members still get no activity");
});

// This broke once: the server sent the time but the screen blanked it for anyone outside the viewer's own team.
test("the screens never hide last activity just because someone is a directory entry", () => {
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  assert.match(app, /people-presence/);
  assert.doesNotMatch(app, /directoryOnly\s*\?\s*<span className="muted"/);
  const server = readFileSync(new URL("../server.mjs", import.meta.url), "utf8");
  assert.match(server, /withDirectory\(people, visiblePeople, \{ activity: \["Superadmin", "Admin", "Manager"\]/);
});

test("a card opens only for the people someone works with, and others get no card details", () => {
  const people = [person("me"), person("mate"), person("far", { department: "Sales" }), person("led", { department: "Design" })];
  const circle = cardCircle(people[0], people, new Set(["led"]));
  assert.deepEqual([...circle].sort(), ["led", "mate", "me"]);
  const trimmed = withoutCardDetails(people.map((item) => ({ ...item, employeeNumber: "OLX-ZA-26-0001", countryCode: "ZA" })), circle);
  assert.equal("employeeNumber" in trimmed[2], false);
  assert.equal("countryCode" in trimmed[2], false);
  assert.equal(trimmed[1].employeeNumber, "OLX-ZA-26-0001");
  assert.equal(cardCircle(undefined, people).size, 0);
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
