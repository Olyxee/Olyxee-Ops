// The standing managers' meeting: every Friday at 20:30 South Africa time, shown on each manager's calendar in
// their own local time (from the country code of their contact number). It is calculated, not stored, so it is on
// every month without end and cannot be edited or deleted by accident.

export const MANAGERS_MEETING = Object.freeze({
  title: "Weekly Managers Meeting",
  weekday: 5,                          // Friday (0 = Sunday)
  hour: 20,
  minute: 30,
  utcOffsetHours: 2,                   // South Africa Standard Time has no daylight saving
  timeZone: "Africa/Johannesburg",
});

// Country calling codes with a single time zone (or an unambiguous main one).
const ZONES = [
  ["27", "Africa/Johannesburg"], ["92", "Asia/Karachi"], ["91", "Asia/Kolkata"], ["880", "Asia/Dhaka"],
  ["971", "Asia/Dubai"], ["966", "Asia/Riyadh"], ["974", "Asia/Qatar"], ["20", "Africa/Cairo"],
  ["234", "Africa/Lagos"], ["254", "Africa/Nairobi"], ["233", "Africa/Accra"], ["263", "Africa/Harare"],
  ["267", "Africa/Gaborone"], ["264", "Africa/Windhoek"], ["44", "Europe/London"], ["49", "Europe/Berlin"],
  ["33", "Europe/Paris"], ["31", "Europe/Amsterdam"], ["65", "Asia/Singapore"], ["86", "Asia/Shanghai"], ["81", "Asia/Tokyo"],
];

/** The time zone for an international contact number such as "+92 334 000 0000", or null when it cannot be told. */
export function timeZoneFromPhone(phone) {
  const text = String(phone || "").replace(/[\s().-]/g, "");
  const digits = text.startsWith("+") ? text.slice(1) : text.startsWith("00") ? text.slice(2) : null;
  if (!digits) return null;
  return ZONES.find(([code]) => digits.startsWith(code))?.[1] || null;
}

export function validTimeZone(zone) {
  if (!zone) return false;
  try { new Intl.DateTimeFormat("en-GB", { timeZone: zone }); return true; } catch { return false; }
}

function localParts(instant, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(instant).map((part) => [part.type, part.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

/** The meetings whose local date falls in [from, to] (YYYY-MM-DD). Past ones are marked done, never "overdue". */
export function managersMeetings({ from, to, timeZone = MANAGERS_MEETING.timeZone, now = new Date() }) {
  const zone = validTimeZone(timeZone) ? timeZone : MANAGERS_MEETING.timeZone;
  const day = 86_400_000;
  const start = Date.parse(`${from}T00:00:00Z`) - day;
  const end = Date.parse(`${to}T00:00:00Z`) + day;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end - start > 800 * day) return [];
  const today = localParts(now, zone).date;
  const events = [];
  for (let at = start; at <= end; at += day) {
    if (new Date(at).getUTCDay() !== MANAGERS_MEETING.weekday) continue;
    const instant = new Date(at + (MANAGERS_MEETING.hour - MANAGERS_MEETING.utcOffsetHours) * 3_600_000 + MANAGERS_MEETING.minute * 60_000);
    const local = localParts(instant, zone);
    if (local.date < from || local.date > to) continue;
    events.push({
      id: `managers-meeting-${new Date(at).toISOString().slice(0, 10)}`, kind: "meeting", title: MANAGERS_MEETING.title,
      date: local.date, startTime: local.time, endTime: null, location: "",
      detail: "Every Friday at 20:30 South Africa time", reminderMinutes: null,
      completed: local.date < today, completedAt: null, recurring: true,
    });
  }
  return events;
}

/** The weekly stand-up a manager with a team starts with. It is theirs to move or switch off. */
export const DEFAULT_STANDUP = Object.freeze({ weekday: 3, time: "10:30", enabled: true }); // Wednesday
export const STANDUP_TITLE = "Weekly stand-up";

/** Stand-ups with a date in [from, to], at the manager's own local time. Past ones are marked done. */
export function standupMeetings({ from, to, setting = DEFAULT_STANDUP, timeZone = MANAGERS_MEETING.timeZone, now = new Date() }) {
  if (!setting?.enabled) return [];
  const day = 86_400_000;
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end - start > 800 * day) return [];
  const today = localParts(now, validTimeZone(timeZone) ? timeZone : MANAGERS_MEETING.timeZone).date;
  const events = [];
  for (let at = start; at <= end; at += day) {
    if (new Date(at).getUTCDay() !== setting.weekday) continue;
    const date = new Date(at).toISOString().slice(0, 10);
    events.push({
      id: `standup-${date}`, kind: "meeting", title: STANDUP_TITLE, date, startTime: setting.time, endTime: null, location: "",
      detail: "Your weekly stand-up with your team", reminderMinutes: null, completed: date < today, completedAt: null, recurring: true, series: "standup",
    });
  }
  return events;
}
