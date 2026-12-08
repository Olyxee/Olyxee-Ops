import test from "node:test";
import assert from "node:assert/strict";
import { identitiesByEmail, identityFor, registerIdentity, reissueNumbers } from "./store.mjs";
import { companyNumber, isCompanyNumber } from "./number.mjs";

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
      if (text.includes("to_jsonb(p)")) return { rows: rows.map((row) => ({ ...row })) };
      if (text.startsWith("UPDATE")) { rows.filter((row) => row.email === params[0]).forEach((row) => { row.company_number = params[1]; }); return { rows: [] }; }
      if (text.includes("max(serial)")) return { rows: [{ next: rows.length + 1 }] };
      if (text.startsWith("INSERT")) {
        const [email, document_type, country_code, id_last4, id_fingerprint, serial, company_number] = params;
        rows.push({ email, document_type, country_code, issuing_country_code: country_code, id_last4, id_fingerprint, serial, company_number });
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
  assert.match(identity.companyNumber, /^26\d{7}$/);
  assert.equal(identity.last4, "9087");
  assert.equal(isCompanyNumber(secret, identity.companyNumber), true);
  assert.equal(JSON.stringify(db.sql).includes("8001015009087"), false);
  assert.equal((await identitiesByEmail(db)).get("a@x.test").companyNumber, identity.companyNumber);
});

test("one registration per person and one person per number", async () => {
  const db = fakeDb();
  await registerIdentity(db, { email: "a@x.test", countryCode: "ZA", idNumber: "8001015009087", secret, now });
  await assert.rejects(registerIdentity(db, { email: "a@x.test", countryCode: "PK", idNumber: "3520248291753", secret, now }), { status: 409 });
  await assert.rejects(registerIdentity(db, { email: "b@x.test", countryCode: "ZA", idNumber: "800101 5009 087", secret, now }), { status: 409 });
});

test("a passport can be registered without national-ID validation", async () => {
  const db = fakeDb();
  const identity = await registerIdentity(db, { email: "passport@x.test", documentType: "passport", issuingCountry: "ZW", documentNumber: "AB 48291753", secret, now });
  assert.equal(identity.documentType, "passport");
  assert.equal(identity.issuingCountry, "ZW");
  assert.equal(identity.last4, "1753");
  assert.equal((await identityFor(db, "passport@x.test")).documentType, "passport");
});

test("a wrong number or country saves nothing", async () => {
  const db = fakeDb();
  await assert.rejects(registerIdentity(db, { email: "a@x.test", countryCode: "ZA", idNumber: "123", secret, now }), { status: 400 });
  await assert.rejects(registerIdentity(db, { email: "a@x.test", countryCode: "QQ", idNumber: "AB123456", secret, now }), { status: 400 });
  assert.equal(db.rows.length, 0);
});

test("numbers are digits only, depend on the secret, and do not run in joining order", () => {
  const issuedAt = new Date("2026-05-01T00:00:00Z");
  const numbers = Array.from({ length: 40 }, (_, i) => companyNumber({ secret, fingerprint: `person-${i}`, issuedAt }));
  assert.ok(numbers.every((number) => /^\d{9}$/.test(number)));
  assert.ok(new Set(numbers).size >= 39);
  assert.notDeepEqual(numbers, [...numbers].sort());
  assert.notEqual(companyNumber({ secret: "other", fingerprint: "person-0", issuedAt }), numbers[0]);
  const wrong = `${numbers[0].slice(0, 8)}${(Number(numbers[0][8]) + 1) % 10}`;
  assert.equal(isCompanyNumber(secret, wrong), false);
});

test("numbers in the old format are replaced once", async () => {
  const db = fakeDb();
  await registerIdentity(db, { email: "a@x.test", countryCode: "ZA", idNumber: "8001015009087", secret, now });
  db.rows[0].company_number = "OLX-ZA-26-0001";
  db.rows[0].created_at = now;
  assert.equal(await reissueNumbers(db, { secret }), 1);
  assert.match(db.rows[0].company_number, /^26\d{7}$/);
  assert.equal(await reissueNumbers(db, { secret }), 0);
});

test("someone who joined earlier gets a number starting with that year, and nobody else changes", async () => {
  const db = fakeDb();
  await registerIdentity(db, { email: "a@x.test", countryCode: "ZA", idNumber: "8001015009087", secret, now });
  await registerIdentity(db, { email: "b@x.test", countryCode: "PK", idNumber: "3520248291753", secret, now });
  const other = db.rows[1].company_number;
  Object.assign(db.rows[0], { join_year: 2025, created_at: now });
  db.rows[1].created_at = now;
  assert.equal(await reissueNumbers(db, { secret }), 1);
  assert.match(db.rows[0].company_number, /^25\d{7}$/);
  assert.equal(isCompanyNumber(secret, db.rows[0].company_number), true);
  assert.equal(db.rows[1].company_number, other);
  assert.equal(await reissueNumbers(db, { secret }), 0);
});
