export function utcDate(value) {
  const date = value instanceof Date ? value : new Date(`${String(value).slice(0, 10)}T00:00:00Z`);
  return date.toISOString().slice(0, 10);
}

export function reminderDays(plannedEndDate, today = new Date()) {
  if (!plannedEndDate) return [];
  const end = new Date(`${utcDate(plannedEndDate)}T00:00:00Z`);
  const now = new Date(`${utcDate(today)}T00:00:00Z`);
  const days = Math.round((end - now) / 86400000);
  return [14, 7].filter((offset) => days === offset);
}

export function weeklySummary({ assigned = 0, completed = 0, inProgress = 0, awaitingReview = 0, overdue = 0, recentProgress = 0, unresolvedHelp = 0 } = {}) {
  return { assigned, completed, inProgress, awaitingReview, overdue, recentProgress, unresolvedHelp };
}

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const isAre = (n) => (n === 1 ? "is" : "are");

/** The weekly review written the way a person would write it. Give `internName` for the copy their manager reads. */
export function weeklyReport(values, internName) {
  const s = weeklySummary(values);
  const who = internName ? String(internName).trim().split(/\s+/)[0] : null;
  const opening = who ? `Here's a quick look at how ${who}'s week went.` : "Here's a quick look at your week.";
  const work = s.assigned
    ? `${who ? `${who} has` : "You have"} ${count(s.assigned, "task")} on record. ${s.completed} ${isAre(s.completed)} done, ${s.inProgress} ${isAre(s.inProgress)} in progress and ${s.awaitingReview} ${isAre(s.awaitingReview)} waiting for review.`
    : `${who ? `${who} has` : "You have"} no tasks on record this week.`;
  const updates = s.recentProgress
    ? `${count(s.recentProgress, "progress update")} went up in the last seven days.`
    : "No progress updates went up in the last seven days.";
  const attention = [
    s.overdue ? `${count(s.overdue, "task")} ${isAre(s.overdue)} overdue` : "",
    s.unresolvedHelp ? `${count(s.unresolvedHelp, "request")} for help ${isAre(s.unresolvedHelp)} still open` : "",
  ].filter(Boolean).join(" and ");
  return { intro: [opening, `${work} ${updates}`, attention ? `One thing to look at: ${attention}.` : "Nothing is overdue and nobody is waiting on help."].join("\n\n") };
}

export function taskReminderKey(kind, taskId, dueDate, assigneeId) {
  return `task-${kind}:${taskId}:${dueDate}:${assigneeId}`;
}