import test from "node:test";
import assert from "node:assert/strict";
import { checkNationalId, checkPassport } from "./national-id.mjs";

// All numbers here are invented. 8001015009087 is the widely published South African sample.
const now = new Date("2026-06-01T00:00:00Z");
const ok = (country, value) => checkNationalId(country, value, now).ok;
// adds the check digit that makes a South African style number pass the Luhn test
const withCheck = (twelve) => twelve + [..."0123456789"].find((digit) => {
  const sum = [...(twelve + digit)].reverse().reduce((total, d, i) => { const v = Number(d) * (i % 2 ? 2 : 1); return total + (v > 9 ? v - 9 : v); }, 0);
  return sum % 10 === 0;
});

test("a South African number must have a believable birth date, a citizenship digit and the right check digit", () => {
  assert.deepEqual(checkNationalId("ZA", "800101 5009 087", now), { ok: true, value: "8001015009087" });
  assert.equal(ok("ZA", withCheck("040229500908")), true, "a real leap day");
  assert.equal(ok("ZA", "8001015009088"), false, "wrong check digit");
  assert.equal(ok("ZA", withCheck("801301500908")), false, "no month 13");
  assert.equal(ok("ZA", withCheck("810229500908")), false, "no 29 February 1981");
  assert.equal(ok("ZA", withCheck("200101500908")), false, "a six-year-old, or someone 106");
  assert.equal(ok("ZA", withCheck("800101500958")), false, "citizenship digit");
  assert.equal(ok("ZA", withCheck("800101500902")), false, "second last digit");
  assert.equal(ok("ZA", "800101500908"), false, "too short");
  assert.equal(ok("ZA", "80010150090870"), false, "too long");
  assert.equal(ok("ZA", "800101500908A"), false, "letters");
});

test("each country is held to its own length and shape", () => {
  const good = { PK: "35202-4829175-3", NG: "52837461920", GH: "GHA-728391045-6", BW: "482619375", KE: "28473619", NA: "90051400385", EG: "29005142103857",
    TZ: "19900514123450000127", RW: "1199080012345674", UG: "CM90051102ABCD", ZM: "482913/57/1", ZW: "63-1234567-A78", BD: "5283746192", AE: "784-1990-4829175-3" };
  for (const [country, value] of Object.entries(good)) {
    assert.equal(ok(country, value), true, `${country} ${value}`);
    assert.equal(ok(country, value.slice(0, -2)), false, `${country} too short`);
    assert.equal(ok(country, `${value}99`), false, `${country} too long`);
  }
  assert.equal(ok("PK", "95202-4829175-3"), false, "no province 9");
  assert.equal(ok("PK", "35202-0000000-3"), false);
  assert.equal(ok("AE", "123-1990-4829175-3"), false);
});

test("passports use a country-neutral alphanumeric rule", () => {
  assert.deepEqual(checkPassport("ZW", "AB 48291753"), { ok: true, value: "AB48291753" });
  assert.equal(checkPassport("ZA", "12345").ok, false);
  assert.equal(checkPassport("ZA", "AB#48291753").ok, false);
});

test("check digits catch a single mistyped digit where a country has them", () => {
  assert.equal(ok("IN", "2341 2341 2346"), true);
  assert.equal(ok("IN", "2341 2341 2345"), false);
  assert.equal(ok("SA", "1728394055"), true);
  assert.equal(ok("SA", "1728394056"), false);
});

test("made-up numbers are refused everywhere", () => {
  for (const value of ["1111111111111", "1234567890123", "0000000000000", "9876543210987"]) {
    for (const country of ["ZA", "PK", "XX"]) assert.equal(ok(country, value), false, `${country} ${value}`);
  }
  assert.equal(ok("XX", "123456789"), false);
  assert.equal(ok("XX", "ABABAB"), false);
  assert.equal(ok("XX", "ABCDEF12"), false, "needs at least four digits");
  assert.equal(ok("XX", "AB 482913"), true);
  assert.equal(ok("XX", "AB#482913"), false);
});

test("a country is required", () => {
  assert.equal(ok("", "12345678"), false);
});

test("Sudan, the UK and the United States", () => {
  assert.equal(ok("SD", "11938472615"), true);
  assert.equal(ok("SD", "P08472615"), true);
  assert.equal(ok("SD", "1193847261"), false);
  assert.equal(ok("GB", "528374619"), true);
  assert.equal(ok("GB", "52837461"), false);
  assert.equal(ok("US", "A48291753"), true);
  assert.equal(ok("US", "528374619"), true);
  assert.equal(ok("US", "AB8291753"), false);
});
