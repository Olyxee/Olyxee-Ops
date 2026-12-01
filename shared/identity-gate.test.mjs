import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const gate = readFileSync(new URL("../src/IdentityGate.tsx", import.meta.url), "utf8");

test("the ID step cannot be closed or got around", () => {
  assert.doesNotMatch(gate, /setState\(null\)\}|Close \(|idg-close|>Skip/);
  assert.match(gate, /if \(state\.status === "registered"\) return <>\{children\}<\/>;/);
  assert.match(gate, /status: "unavailable"/);
});

test("it links to a page that exists and says the full number is not saved", () => {
  assert.match(gate, /why-we-need-your-id\.html/);
  const page = new URL("../public/why-we-need-your-id.html", import.meta.url);
  assert.ok(existsSync(page));
  assert.match(readFileSync(page, "utf8"), /Your full ID number is not saved/);
});
