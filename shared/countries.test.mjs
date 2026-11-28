import test from "node:test";
import assert from "node:assert/strict";
import { countryFromPhone } from "./countries.mjs";

test("the dialling code picks the country and its flag", () => {
  assert.equal(countryFromPhone("+27 71 000 0000").name, "South Africa");
  assert.equal(countryFromPhone("+923000000000").code, "PK");
  assert.match(countryFromPhone("0027 71 000 0000").flag, /^data:image\/svg\+xml,/);
  assert.equal(countryFromPhone("+254 700 000000").name, "Kenya");
});

test("nothing is guessed from a local or missing number", () => {
  assert.equal(countryFromPhone("071 000 0000"), null);
  assert.equal(countryFromPhone(""), null);
  assert.equal(countryFromPhone(undefined), null);
});
