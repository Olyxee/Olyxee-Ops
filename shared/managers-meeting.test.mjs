import test from "node:test";
import assert from "node:assert/strict";
import { managersMeetings, standupMeetings, timeZoneFromPhone } from "./managers-meeting.mjs";

const now = new Date("2026-11-28T08:00:00Z");

test("the time zone comes from the contact number's country code", () => {
  assert.equal(timeZoneFromPhone("+92 341 290 2464"), "Asia/Karachi");
  assert.equal(timeZoneFromPhone("+27787970415"), "Africa/Johannesburg");
  assert.equal(timeZoneFromPhone("0027 71 223 3272"), "Africa/Johannesburg");
  assert.equal(timeZoneFromPhone("0712233272"), null, "a local number says nothing about the country");
  assert.equal(timeZoneFromPhone(""), null);
});

test("every Friday of the month at 20:30 in South Africa", () => {
  const events = managersMeetings({ from: "2026-12-01", to: "2026-12-31", timeZone: "Africa/Johannesburg", now });
  assert.deepEqual(events.map((event) => event.date), ["2026-12-04", "2026-12-11", "2026-12-18", "2026-12-25"]);
  assert.ok(events.every((event) => event.startTime === "20:30" && event.recurring && !event.completed));
});

test("the same meeting is 23:30 on Friday in Pakistan", () => {
  const events = managersMeetings({ from: "2026-12-01", to: "2026-12-31", timeZone: "Asia/Karachi", now });
  assert.deepEqual(events.map((event) => `${event.date} ${event.startTime}`), ["2026-12-04 23:30", "2026-12-11 23:30", "2026-12-18 23:30", "2026-12-25 23:30"]);
});

test("a far-ahead zone shows it on the local day it falls on, and it keeps going into any month", () => {
  const [tokyo] = managersMeetings({ from: "2026-12-05", to: "2026-12-05", timeZone: "Asia/Tokyo", now });
  assert.equal(`${tokyo.date} ${tokyo.startTime}`, "2026-12-05 03:30");
  assert.equal(managersMeetings({ from: "2028-06-01", to: "2028-06-30", now }).length, 5);
});

test("past meetings are marked done, an unknown zone falls back to South Africa, and silly ranges give nothing", () => {
  const events = managersMeetings({ from: "2026-11-20", to: "2026-12-04", timeZone: "Nowhere/Land", now });
  assert.deepEqual(events.map((event) => [event.date, event.startTime, event.completed]), [["2026-11-20", "20:30", true], ["2026-11-27", "20:30", true], ["2026-12-04", "20:30", false]]);
  assert.deepEqual(managersMeetings({ from: "2000-01-01", to: "2030-01-01", now }), []);
  assert.deepEqual(managersMeetings({ from: "bad", to: "2026-12-01", now }), []);
});

test("the stand-up is every Wednesday at 10:30 unless the manager moves it or turns it off", () => {
  const range = { from: "2026-12-01", to: "2026-12-31", now };
  assert.deepEqual(standupMeetings(range).map((event) => `${event.date} ${event.startTime}`), ["02", "09", "16", "23", "30"].map((d) => `2026-12-${d} 10:30`));
  assert.deepEqual(standupMeetings({ ...range, setting: { weekday: 1, time: "09:15", enabled: true } }).map((event) => event.date), ["2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28"]);
  assert.deepEqual(standupMeetings({ ...range, setting: { weekday: 3, time: "17:00", enabled: false } }), []);
});
