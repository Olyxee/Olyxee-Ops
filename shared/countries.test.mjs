import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { COUNTRY_CHOICES, countryFromPhone, registrationDefault } from "./countries.mjs";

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

test("registration offers the supported countries, each with a flag, and every emblem named exists", () => {
  assert.deepEqual(COUNTRY_CHOICES.map((choice) => choice.name), ["South Africa", "Zimbabwe", "Pakistan", "Sudan", "United Kingdom", "United States"]);
  for (const choice of COUNTRY_CHOICES) {
    assert.match(choice.flag, /^data:image\/svg\+xml,/, choice.code);
    assert.ok(choice.emblem, choice.code);
    assert.ok(existsSync(new URL(`../public${choice.emblem}`, import.meta.url)), choice.emblem);
  }
});

test("the form opens on the country of the contact number, otherwise South Africa", () => {
  assert.equal(registrationDefault("+92 300 0000000"), "PK");
  assert.equal(registrationDefault("+249 91 000 0000"), "SD");
  assert.equal(registrationDefault("+44 7700 900000"), "GB");
  assert.equal(registrationDefault("+254 700 000000"), "ZA", "a country we do not register from");
  assert.equal(registrationDefault(""), "ZA");
  assert.equal(registrationDefault(undefined), "ZA");
});
