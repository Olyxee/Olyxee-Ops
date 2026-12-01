import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createIdentityRequirement } from "./require.mjs";

const call = async (requirement, path, email = "a@x.test") => {
  const seen = { passed: false };
  const response = { status(code) { seen.status = code; return this; }, json(body) { seen.body = body; } };
  await requirement({ path, appAccount: { email } }, response, () => { seen.passed = true; });
  return seen;
};

test("without a registration only 'who am I' and registering are open", async () => {
  const requirement = createIdentityRequirement({ lookup: async () => null });
  for (const path of ["/api/me", "/api/me/identity"]) assert.equal((await call(requirement, path)).passed, true, path);
  for (const path of ["/api/presence/heartbeat", "/api/people", "/api/state/objectives", "/api/tasks", "/api/me/profile", "/api/me/identity/x"]) {
    const result = await call(requirement, path);
    assert.equal(result.passed, false, path);
    assert.equal(result.status, 403, path);
    assert.equal(result.body.code, "identity_required", path);
  }
});

test("a registered person passes, and is not looked up again", async () => {
  let lookups = 0;
  const requirement = createIdentityRequirement({ lookup: async () => { lookups += 1; return { companyNumber: "260000001" }; } });
  assert.equal((await call(requirement, "/api/people", "A@x.test")).passed, true);
  assert.equal((await call(requirement, "/api/tasks", "a@x.test")).passed, true);
  assert.equal(lookups, 1);
});

test("if the check cannot be made nobody is let through, and nothing is remembered", async () => {
  let fail = true;
  const requirement = createIdentityRequirement({ lookup: async () => { if (fail) throw new Error("down"); return {}; } });
  assert.equal((await call(requirement, "/api/people")).status, 503);
  fail = false;
  assert.equal((await call(requirement, "/api/people")).passed, true);
});

// People without a profile picture were once refused when they tried to register.
test("the picture rule never blocks registering, and the app opens only after registration", () => {
  const server = readFileSync(new URL("../../../server.mjs", import.meta.url), "utf8");
  assert.match(server, /PICTURE_EXEMPT_PATHS = new Set\(\[[^\]]*"\/api\/me\/identity"/);
  assert.match(server, /loadAccount\(request, response, \(\) => requireIdentity\(request, response, next\)\)/);
  const main = readFileSync(new URL("../../../src/main.tsx", import.meta.url), "utf8");
  assert.match(main, /<IdentityGate><App\/><\/IdentityGate>/);
});
