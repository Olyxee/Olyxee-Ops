import test from "node:test";
import assert from "node:assert/strict";
import { identitiesByEmail, identityFor, registerIdentity } from "./store.mjs";

// A small stand-in for the database that understands the statements the store uses.
function fakeDb() {
  const rows = [];
  let created = false;
  const sql = [];
  return {
    rows, sql,
    async query(text, params = []) {
      sql.push([text, params]);
      if (text.includes("to_regclass")) return { rows: [{ ok: created }] };
      if (text.includes("CREATE TABLE")) { created = true; return { rows: [] }; }
      if (text.includes("max(serial)")) return { rows: [{ next: rows.length + 1 }] };
      if (text.startsWith("INSERT")) {
        const [email, country_code, id_last4, id_fingerprint, serial, company_number] = params;
        rows.push({ email, country_code, id_last4, id_fingerprint, serial, company_number });
        return { rows: [] };
      }
      if (text.includes("WHERE id_fingerprint")) return { rows: rows.filter((row) => row.id_fingerprint === params[0]) };
      if (text.includes("WHERE email")) return { rows: rows.filter((row) => row.email === params[0]) };
      return { rows };
    },
  };
}
const secret = "test-secret";
const now = new Date("2026-05-01T00:00:00Z");

test("registering issues a company ID and never stores the national number", async () => {
  const db = fakeDb();
  assert.equal(await identityFor(db, "a@x.test"), null);
  const identity = await registerIdentity(db, { email: "A@x.test", countryCode: "za", idNumber: "8001015009087", secret, now });
  assert.deepEqual(identity, { countryCode: "ZA", companyNumber: "OLX-ZA-26-0001", last4: "9087" });
  assert.equal(JSON.stringify(db.sql).includes("8001015009087"), false);
  assert.equal((await identitiesByEmail(db)).get("a@x.test").companyNumber, "OLX-ZA-26-0001");
});

test("one registration per person and one person per number", async () => {
  const db = fakeDb();
  await registerIdentity(db, { email: "a@x.test", countryCode: "ZA", idNumber: "8001015009087", secret, now });
  await assert.rejects(registerIdentity(db, { email: "a@x.test", countryCode: "PK", idNumber: "3520248291753", secret, now }), { status: 409 });
  await assert.rejects(registerIdentity(db, { email: "b@x.test", countryCode: "ZA", idNumber: "800101 5009 087", secret, now }), { status: 409 });
});

test("a wrong number or country saves nothing", async () => {
  const db = fakeDb();
  await assert.rejects(registerIdentity(db, { email: "a@x.test", countryCode: "ZA", idNumber: "123", secret, now }), { status: 400 });
  await assert.rejects(registerIdentity(db, { email: "a@x.test", countryCode: "QQ", idNumber: "AB123456", secret, now }), { status: 400 });
  assert.equal(db.rows.length, 0);
});
