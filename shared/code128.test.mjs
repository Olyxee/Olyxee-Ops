import test from "node:test";
import assert from "node:assert/strict";
import { CODE128_PATTERNS, code128Bars, code128Values } from "./code128.mjs";

test("the symbol table has the shape Code 128 requires", () => {
  assert.equal(CODE128_PATTERNS.length, 107);
  assert.equal(new Set(CODE128_PATTERNS).size, 107, "every symbol is different");
  for (const pattern of CODE128_PATTERNS.slice(0, 106)) {
    const widths = [...pattern].map(Number);
    assert.equal(widths.length, 6, pattern);
    assert.equal(widths.reduce((a, b) => a + b, 0), 11, pattern);
    assert.ok(widths.every((w) => w >= 1 && w <= 4), pattern);
    assert.equal((widths[0] + widths[2] + widths[4]) % 2, 0, `${pattern}: bars always cover an even number of modules`);
  }
  assert.equal(CODE128_PATTERNS[106], "2331112");
});

test("a known text gets the published checksum", () => {
  // "PJJ123C" in set B is the textbook example: check symbol 55 with start B.
  assert.deepEqual(code128Values("PJJ123C"), [104, 48, 42, 42, 17, 18, 19, 35, 55, 106]);
});

test("an employee number round-trips through the bars", () => {
  const text = "OLX-EMP-0017";
  const { bars, width } = code128Bars(text);
  assert.equal(width, 11 * (text.length + 2) + 13);
  // read it back the way a scanner does: widths of alternating bars and spaces, six per symbol
  const runs = [];
  bars.forEach((bar, index) => { if (index) runs.push(bar.x - (bars[index - 1].x + bars[index - 1].width)); runs.push(bar.width); });
  const symbols = [];
  let at = 0;
  while (at + 7 < runs.length) { symbols.push(CODE128_PATTERNS.indexOf(runs.slice(at, at + 6).join(""))); at += 6; }
  assert.equal(runs.slice(at).join(""), "2331112");
  assert.equal(symbols[0], 104);
  assert.equal(symbols.slice(1, -1).map((value) => String.fromCharCode(value + 32)).join(""), text);
});

test("empty or unprintable text gives no barcode", () => {
  assert.equal(code128Bars(""), null);
  assert.equal(code128Bars("né"), null);
});
