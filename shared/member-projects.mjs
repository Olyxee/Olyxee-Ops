// Which projects someone with a Member login may see because of the weekly objectives handed to them: they need the
// project's name and logo on that work, even when nobody added them to the project itself.

const involves = (objective, ref) => objective.managerId === ref || objective.teamLeadId === ref || (objective.assigneeIds || []).includes(ref);

export function objectiveProjectIds(objectives, ref) {
  if (!ref || !Array.isArray(objectives)) return new Set();
  return new Set(objectives.filter((objective) => involves(objective, ref)).flatMap((objective) => objective.projectIds || []));
}
