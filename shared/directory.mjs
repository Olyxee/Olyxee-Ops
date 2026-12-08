// Everyone signed in can look anyone up: name, work email, title, function and who they report to. The rest of a
// person's record (contact details, GitHub, sign-in state, activity) stays with the people who could already see it.

export const DIRECTORY_FIELDS = ["id", "name", "email", "position", "department", "employmentType", "role", "accessRole", "accountStatus", "active", "avatarUrl", "source", "employmentStatus", "reportsTo", "employeeNumber", "countryCode", "identityDocumentType", "identityIssuingCountry", "orgManaged"];

const isCurrent = (person) => person.active !== false && person.accountStatus !== "Suspended";
const latest = (...times) => times.filter(Boolean).sort((a, b) => (Date.parse(b) || 0) - (Date.parse(a) || 0))[0];

/** `full` are the people the viewer may see completely; everyone else who is current appears as a directory entry. */
export function withDirectory(everyone, full, { activity = false } = {}) {
  // managers and administrators also see last activity, and the country shown on a colleague's card
  const fields = activity ? [...DIRECTORY_FIELDS, "lastSeenAt", "countryCode"] : DIRECTORY_FIELDS;
  const known = new Set(full.map((person) => person.id));
  const others = everyone
    .filter((person) => !known.has(person.id) && isCurrent(person))
    .map((person) => {
      // someone who has signed in but not been seen since presence was recorded still has a time to show
      const seen = activity ? { ...person, lastSeenAt: latest(person.lastSeenAt, person.lastLoginAt) } : person;
      return { ...Object.fromEntries(fields.filter((field) => seen[field] !== undefined).map((field) => [field, seen[field]])), directoryOnly: true };
    });
  return [...full, ...others];
}

/** The people someone works closely with: their manager, the people reporting to them, then the rest of their function. */
export function closeColleagues(me, people, { unassigned = "Unassigned" } = {}) {
  // Keep the manager's immediate circle together: manager, direct reports,
  // peers at the same reporting level, then the wider function.
  const sameLevel = (person) => person.employmentType !== "Intern" && (me.reportsTo
    ? person.reportsTo === me.reportsTo
    : !person.reportsTo && person.department === me.department);
  // Muniba's working circle is intentionally curated: Karl is her peer contact,
  // while Emmanuel is not part of her close-collaborator view.
  const munibaCircle = String(me.name || "").trim().toLowerCase() === "muniba shami";
  const excludedForMuniba = (person) => munibaCircle && String(person.name || "").trim().toLowerCase().startsWith("emmanuel");
  const preferredForMuniba = (person) => munibaCircle && String(person.name || "").trim().toLowerCase().startsWith("karl");
  const rank = (person) => (person.id === me.reportsTo ? 0 : person.reportsTo === me.id ? 1 : sameLevel(person) ? 2 : 3);
  return people
    .filter((person) => person.id !== me.id && isCurrent(person) && !excludedForMuniba(person) && (
      person.id === me.reportsTo
      || person.reportsTo === me.id
      || sameLevel(person)
      || Boolean(me.department && me.department !== unassigned && person.department === me.department)
      || preferredForMuniba(person)
    ))
    .sort((a, b) => rank(a) - rank(b) || String(a.name).localeCompare(String(b.name)));
}

/**
 * Whose ID card someone may open (administrators aside): their own, the people they work closely with, and the members
 * of any team they lead. `led` is a set of person ids.
 */
export function cardCircle(me, people, led = new Set()) {
  if (!me) return new Set();
  return new Set([me.id, ...closeColleagues(me, people).map((person) => person.id), ...led]);
}

/** The same people list, with ID-card details (company ID, country) kept only for those in `circle`. */
export function withoutCardDetails(people, circle) {
  return people.map((person) => {
    if (circle.has(person.id)) return person;
    const { employeeNumber, countryCode, identityDocumentType, identityIssuingCountry, ...rest } = person;
    return rest;
  });
}

/**
 * Most recently active first; people who have never signed in come last, by name. `activity` maps a person id to the
 * time they were last seen (milliseconds). Only the order leaves the server, so nobody's timestamps are exposed.
 */
export function orderByRecentActivity(people, activity) {
  const at = (person) => activity.get(person.id) || 0;
  return people.slice().sort((a, b) => at(b) - at(a) || String(a.name).localeCompare(String(b.name)));
}
