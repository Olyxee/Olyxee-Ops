// How far away a due date is, said the way a person would say it. Dates are YYYY-MM-DD.
const dayNumber = (date) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;
const days = (count) => `${count} ${count === 1 ? "day" : "days"}`;

/** { text, tone } where tone is "done", "late", "soon" or "later". */
export function dueSummary(due, today, done = false) {
  if (done) return { text: "Completed", tone: "done" };
  const left = dayNumber(due) - dayNumber(today);
  if (!Number.isFinite(left)) return { text: "No due date", tone: "later" };
  if (left < 0) return { text: `Overdue by ${days(-left)}`, tone: "late" };
  if (left === 0) return { text: "Due today", tone: "soon" };
  if (left === 1) return { text: "Due tomorrow", tone: "soon" };
  return { text: `Due in ${days(left)}`, tone: left <= 3 ? "soon" : "later" };
}
