// What a new or edited weekly objective still needs, as one sentence, or "" when it is ready to be sent.
export function missingForObjective({ title, projectIds, dueDate, needsOwner = false, ownerId }) {
  const needs = [
    !String(title || "").trim() && "a title",
    !projectIds?.length && "a project",
    !dueDate && "a due date",
    needsOwner && !ownerId && "an owner",
  ].filter(Boolean);
  if (!needs.length) return "";
  const list = needs.length === 1 ? needs[0] : `${needs.slice(0, -1).join(", ")} and ${needs.at(-1)}`;
  return `Still needed: ${list}.`;
}
