// Work handed to people through a weekly objective: who it is for, the checklist they tick off, and the
// progress notes they post. Pure functions, shared by the server (which enforces them) and the client.
//
//  - cleanAssignees / cleanChecklist: normalise what a manager sends when creating or editing an objective.
//  - mergeObjectiveProgress: when a manager saves the whole list of objectives, keep the ticks and notes that
//    assignees recorded in the meantime (a stale copy in the manager's browser must never wipe them out).
//  - applyProgress: one assignee action (tick, untick, post a note) applied to one objective.
//  - progressPercent: share of checklist items ticked.

export const MAX_ASSIGNEES = 25;
export const MAX_CHECKLIST = 30;
export const MAX_UPDATES = 200;
const REF = /^(intern|account)-\d+$/;

const text = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const when = (value, fallback) => (Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : fallback);

export function cleanAssignees(value) {
  const list = Array.isArray(value) ? value : [];
  return [...new Set(list.map((ref) => String(ref)).filter((ref) => REF.test(ref)))].slice(0, MAX_ASSIGNEES);
}

export function cleanChecklist(value, now = new Date().toISOString()) {
  const list = Array.isArray(value) ? value : [];
  const seen = new Set();
  const items = [];
  for (const raw of list) {
    const label = text(raw?.text, 200);
    if (!label) continue;
    let id = text(raw?.id, 64) || `ck-${items.length + 1}-${Math.abs(hash(label)).toString(36)}`;
    while (seen.has(id)) id += "x";
    seen.add(id);
    const done = Boolean(raw?.done);
    items.push({ id, text: label, done, ...(done ? { doneBy: text(raw?.doneBy, 64) || undefined, doneAt: when(raw?.doneAt, now) } : {}) });
    if (items.length >= MAX_CHECKLIST) break;
  }
  return items;
}

function hash(value) {
  let h = 0;
  for (let i = 0; i < value.length; i++) h = (Math.imul(31, h) + value.charCodeAt(i)) | 0;
  return h;
}

export function progressPercent(objective) {
  const items = objective?.checklist || [];
  if (!items.length) return null;
  return Math.round((items.filter((item) => item.done).length / items.length) * 100);
}

/**
 * Applied to every list a manager saves. Ticks and notes are recorded only through applyProgress on the server:
 * existing items keep the server's tick state, existing objectives keep the server's notes, and a brand new objective
 * starts with nothing ticked and no notes, whatever the browser sent.
 */
export function mergeObjectiveProgress(current, incoming) {
  const before = new Map((Array.isArray(current) ? current : []).map((objective) => [objective.id, objective]));
  return (Array.isArray(incoming) ? incoming : []).map((objective) => {
    const old = before.get(objective.id);
    const next = { ...objective };
    // only touch the fields this feature owns, and only when they are present, so untouched objectives compare equal
    if ("assigneeIds" in next) next.assigneeIds = cleanAssignees(next.assigneeIds);
    if ("checklist" in next) {
      const oldItems = new Map((old?.checklist || []).map((item) => [item.id, item]));
      next.checklist = cleanChecklist(next.checklist).map((item) => {
        const known = oldItems.get(item.id);
        const { doneBy, doneAt, ...plain } = item;
        if (!known) return { ...plain, done: false };
        return known.done ? { ...plain, done: true, doneBy: known.doneBy, doneAt: known.doneAt } : { ...plain, done: false };
      });
    }
    if (old?.updates) next.updates = old.updates; else delete next.updates;
    // A tick or note moves an objective on from "Not started"; an older copy must not move it back.
    if (next.status === "Not started" && old?.status && old.status !== "Not started") next.status = old.status;
    return next;
  });
}

/**
 * One progress action by an assignee (or the owner). Returns the updated objective, or throws a ProgressError.
 *   { op: "toggle", itemId, done }  tick or untick a checklist item
 *   { op: "note", text }            post a progress note ("where I am")
 */
export class ProgressError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export function applyProgress(objective, action, actor, now = new Date().toISOString()) {
  const next = { ...objective };
  if (action?.op === "toggle") {
    const checklist = (objective.checklist || []).map((item) => ({ ...item }));
    const item = checklist.find((entry) => entry.id === action.itemId);
    if (!item) throw new ProgressError("That checklist item no longer exists.", 404);
    const done = Boolean(action.done);
    if (item.done !== done) {
      item.done = done;
      if (done) { item.doneBy = actor.ref; item.doneAt = now; } else { delete item.doneBy; delete item.doneAt; }
    }
    next.checklist = checklist;
  } else if (action?.op === "note") {
    const body = text(action.text, 1000);
    if (!body) throw new ProgressError("Write a short update first.");
    const updates = [...(objective.updates || [])];
    updates.push({ id: `up-${Date.parse(now).toString(36)}-${updates.length + 1}`, authorId: actor.ref, authorName: text(actor.name, 120), text: body, at: now, percent: progressPercent(objective) ?? undefined });
    next.updates = updates.slice(-MAX_UPDATES);
  } else {
    throw new ProgressError("Unknown progress action.");
  }
  // First activity moves a not-started objective along; the owner decides when it is complete.
  if (next.status === "Not started") next.status = "In progress";
  return next;
}

/**
 * Browser side: fold the progress other people recorded (ticks, notes, a first status change) into the local list
 * without touching anything the viewer may be editing. Returns the same array when nothing changed.
 */
export function mergeRemoteProgress(local, remote) {
  const remoteById = new Map((Array.isArray(remote) ? remote : []).map((objective) => [objective.id, objective]));
  let changed = false;
  const next = local.map((objective) => {
    const other = remoteById.get(objective.id);
    if (!other) return objective;
    let merged = objective;
    const items = objective.checklist?.map((item) => {
      const seen = other.checklist?.find((entry) => entry.id === item.id);
      if (!seen || (seen.done === item.done && seen.doneBy === item.doneBy && seen.doneAt === item.doneAt)) return item;
      return { ...item, done: seen.done, doneBy: seen.doneBy, doneAt: seen.doneAt };
    });
    if (items && items.some((item, index) => item !== objective.checklist[index])) merged = { ...merged, checklist: items };
    if (JSON.stringify(other.updates || []) !== JSON.stringify(objective.updates || [])) merged = { ...merged, updates: other.updates || [] };
    if (objective.status === "Not started" && other.status !== "Not started") merged = { ...merged, status: other.status };
    if (merged !== objective) changed = true;
    return merged;
  });
  return changed ? next : local;
}

/**
 * Turn pasted or typed text into checklist steps: one step per line, with bullets, numbers and checkbox marks
 * ("- ", "* ", "1. ", "1) ", "[ ] ", "[x] ") removed, blank lines and "Heading:" lines skipped, repeats dropped.
 * `existing` are texts already on the list; they are not added twice.
 */
export function parseChecklistLines(value, existing = []) {
  const seen = new Set(existing.map((item) => String(item).trim().toLowerCase()));
  const marker = /^\s*(?:[-*\u2022\u2013\u2014\u25AA\u25E6\u25CF>]|\d{1,3}[.)]|\[[ xX]?\]|\([a-zA-Z0-9]\))\s+/;
  const steps = [];
  for (const raw of String(value ?? "").split(/\r?\n|\u2028/)) {
    let line = raw;
    for (let i = 0; i < 3 && marker.test(line); i++) line = line.replace(marker, "");
    line = line.replace(/\s+/g, " ").trim();
    if (!line || /:$/.test(line) || /^[-_=*\s]+$/.test(line)) continue;
    line = line.slice(0, 200);
    const key = line.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    steps.push(line);
  }
  return steps;
}

/** A file attached to a weekly objective opens for the objective's owner and for the people it was handed to. */
export function canOpenObjectiveAsset(objectives, personRef, assetUrl) {
  return (Array.isArray(objectives) ? objectives : []).some((objective) => (
    (objective.managerId === personRef || (objective.assigneeIds || []).includes(personRef))
    && (objective.resources || []).some((resource) => resource.url === assetUrl)
  ));
}

/**
 * Objective ids must be unique: everything (ticks, edits, permissions) finds an objective by its id. Earlier versions
 * numbered new objectives from the length of the list, so two could share an id. The first keeps it; later ones get a
 * fresh number. The same list always gives the same result, and an already unique list is returned unchanged.
 */
export function uniqueObjectiveIds(list) {
  if (!Array.isArray(list)) return list;
  let highest = list.reduce((max, objective) => Math.max(max, Number(/^WO-(\d+)$/.exec(objective?.id || "")?.[1] || 0)), 0);
  const seen = new Set();
  let changed = false;
  const next = list.map((objective) => {
    if (objective?.id && !seen.has(objective.id)) { seen.add(objective.id); return objective; }
    changed = true;
    let id;
    do { highest += 1; id = `WO-${String(highest).padStart(2, "0")}`; } while (seen.has(id) || list.some((item) => item?.id === id));
    seen.add(id);
    return { ...objective, id };
  });
  return changed ? next : list;
}

/**
 * What a manager's save may change. Objectives they do not own always stay exactly as stored (their copy may simply be
 * old, for instance after someone ticked a step), and ones created since they loaded the page are kept.
 */
export function keepOthersObjectives(stored, incoming, owners) {
  const storedList = Array.isArray(stored) ? stored : [];
  const byId = new Map(storedList.map((objective) => [objective.id, objective]));
  const sent = new Set(incoming.map((objective) => objective.id));
  const kept = incoming.map((objective) => {
    const before = byId.get(objective.id);
    return before && !owners.has(before.managerId) ? before : objective;
  });
  return [...kept, ...storedList.filter((objective) => !sent.has(objective.id) && !owners.has(objective.managerId))];
}

/** Who may tick steps and post updates. */
export const canTrackObjective = (objective, personRef) =>
  (objective?.assigneeIds || []).includes(personRef) || objective?.managerId === personRef || objective?.teamLeadId === personRef;
