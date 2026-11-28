import test from "node:test";
import assert from "node:assert/strict";
import { renderEmail } from "./email-template.mjs";
import { weeklyReport } from "./schedule-logic.mjs";

const base = { title: "A new task for you", intro: "I have assigned you a task.", ctaLabel: "Open task", ctaUrl: "https://ops.example.test/?task=1", appUrl: "https://ops.example.test" };

test("an email reads like a letter: a plain link, with no tables or buttons", () => {
  const { html, text } = renderEmail({ ...base, details: [{ label: "Project", value: "Audit" }] });
  assert.equal(/<table|<h1|<button|background:#(?!ffffff)/.test(html), false);
  assert.match(html, /<a href="[^"]+" style="color:#1155cc;text-decoration:underline">Open task<\/a>/);
  assert.match(text, /You can open task here: https:/);
});

test("an email carries both logos, greets by first name and is signed", () => {
  const { html, text } = renderEmail({ ...base, recipientName: "Sam Example", signedBy: "Alex Manager", details: [{ label: "Task", value: "Audit" }, { label: "Brief", value: "Check it" }] });
  assert.match(html, /olyxee-mark\.png/);
  assert.match(html, /blackroid-logo-dark\.png/);
  assert.match(html, /Hi Sam,/);
  assert.match(html, /Alex Manager/);
  assert.match(text, /^Hi Sam,/);
  assert.match(text, /Kind regards,\nAlex Manager/);
  assert.match(text, /Brief:\nCheck it/);
});

test("what people typed can never become markup, and a missing name still reads well", () => {
  const { html } = renderEmail({ ...base, recipientName: "someone@x.test", intro: "<script>x</script>", details: [{ label: "Task", value: "<b>hi</b>" }] });
  assert.equal(html.includes("<script>"), false);
  assert.equal(html.includes("<b>hi</b>"), false);
  assert.match(html, /Hello,/);
});

test("the weekly report says the week in words, for the person and for their manager", () => {
  const summary = { assigned: 5, completed: 2, inProgress: 2, awaitingReview: 1, overdue: 1, recentProgress: 3, unresolvedHelp: 0 };
  const own = weeklyReport(summary);
  assert.match(own.intro, /You have 5 tasks on record\. 2 are done/);
  assert.match(own.intro, /1 task is overdue/);
  const manager = weeklyReport(summary, "Sam Example");
  assert.match(manager.intro, /Sam has 5 tasks on record/);
  assert.match(weeklyReport({}).intro, /no tasks on record/);
});
