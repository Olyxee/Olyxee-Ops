import { OrgError } from "../org/plan.mjs";
import { managersMeetings, standupMeetings, timeZoneFromPhone, validTimeZone } from "../../../shared/managers-meeting.mjs";
import { getUserCapabilities, holds } from "../org/store.mjs";
import { deleteEvent, getStandup, grantPersonalCalendar, hasPersonalCalendarAccess, listEvents, personalCalendarReady, revokePersonalCalendar, saveEvent, saveStandup } from "./store.mjs";

/**
 * /api/me/calendar: a private calendar and agenda. Two checks on every call, both on the server:
 *   1. the caller is the CEO (a Superadmin who also holds the organisational approval authority), has a Manager
 *      login, or has been given a personal calendar by the CEO, and
 *   2. every query is scoped to the caller's own account, so nobody can read or change anyone else's events.
 * Only the CEO can give or take away a personal calendar. Managers also see the weekly managers' meeting.
 */
export function registerPersonalCalendarRoutes(app, { db, peoplePool = null, requireAuth, requireAccount, hasTeam = async () => false }) {
  const base = [requireAuth, requireAccount];
  const isCeo = async (request) => request.appAccount.app_role === "Superadmin" && holds(await getUserCapabilities(db, request.appAccount.id), "org.approve");

  const isManager = (request) => request.appAccount.app_role === "Manager";
  const internProfile = async (request) => {
    if (!peoplePool) return null;
    const result = await peoplePool.query(`SELECT id, supervisor_account_id, supervisor_email FROM public.interns WHERE archived_at IS NULL AND lower(email) = lower($1) AND lower(coalesce(employment_status, '')) = 'active' LIMIT 1`, [request.appAccount.email]);
    return result.rows[0] || null;
  };
  const canUse = async (request) => isManager(request) || (await isCeo(request)) || Boolean(await internProfile(request)) || (await hasPersonalCalendarAccess(db, request.appAccount.id));
  const standupForManager = async (managerAccountId, managerOpsUserId, managerEmail = "") => {
    const setting = await getStandup(db, managerOpsUserId);
    if (!peoplePool || !managerAccountId) return setting;
    const result = await peoplePool.query(`SELECT full_name AS name, email, position FROM public.interns WHERE archived_at IS NULL AND lower(coalesce(employment_status, '')) = 'active' AND (supervisor_account_id = $1 OR lower(trim(coalesce(supervisor_email, ''))) = lower(trim($2))) ORDER BY full_name`, [managerAccountId, managerEmail]);
    return { ...setting, attendees: result.rows.map((row) => ({ name: row.name, email: row.email, position: row.position || "Intern" })) };
  };

  const guard = (handler, { needsReady = true, ceoOnly = false } = {}) => async (request, response) => {
    try {
      if (!(ceoOnly ? await isCeo(request) : await canUse(request))) return response.status(403).json({ error: ceoOnly ? "Only the CEO can manage who has a calendar." : "You do not have a personal calendar.", code: "forbidden" });
      if (needsReady && !(await personalCalendarReady(db))) return response.status(503).json({ error: "The calendar is not set up yet.", code: "not_ready" });
      return await handler(request, response);
    } catch (error) {
      if (error instanceof OrgError) return response.status(error.status).json({ error: error.message, code: error.code });
      console.error("Calendar request failed:", error instanceof Error ? error.message : "Unknown error");
      return response.status(500).json({ error: "The calendar request could not be completed." });
    }
  };
  const fields = (body) => {
    const { kind, title, date, startTime, endTime, location, detail, reminderMinutes, completed } = body || {};
    return { kind, title, date, startTime, endTime, location, detail, reminderMinutes, completed };
  };

  // Whether to show the calendar and agenda at all. Never an error: people without one simply get enabled: false.
  app.get("/api/me/calendar/access", ...base, async (request, response) => {
    try { response.json({ enabled: await canUse(request), canManage: await isCeo(request) }); }
    catch { response.json({ enabled: false, canManage: false }); }
  });
  app.put("/api/me/calendar/access/:userId", ...base, guard(async (request, response) =>
    response.json(await grantPersonalCalendar(db, { userId: request.params.userId, grantedBy: request.appAccount.id })), { ceoOnly: true }));
  app.delete("/api/me/calendar/access/:userId", ...base, guard(async (request, response) =>
    response.json(await revokePersonalCalendar(db, { userId: request.params.userId })), { ceoOnly: true, needsReady: false }));

  app.get("/api/me/calendar", ...base, guard(async (request, response) => {
    if (!(await personalCalendarReady(db))) return response.json({ available: false });
    const from = String(request.query.from || ""), to = String(request.query.to || "");
    const events = await listEvents(db, { ownerUserId: request.appAccount.id, from, to });
    let standup = null;
    // The managers' meeting is on every manager's calendar and on the CEO's.
    if (isManager(request) || (await isCeo(request)) || (await internProfile(request))) {
      // Shown in the person's local time: from their contact number, otherwise the device they are using.
      const device = validTimeZone(String(request.query.tz || "")) ? String(request.query.tz) : undefined;
      const timeZone = timeZoneFromPhone(request.appAccount.profile_data?.contactDetails) || device;
      events.push(...managersMeetings({ from, to, timeZone }));
      if (isManager(request) && (await hasTeam(request.appAccount))) {
        const manager = peoplePool ? (await peoplePool.query("SELECT id FROM public.workspace_accounts WHERE lower(email) = lower($1) LIMIT 1", [request.appAccount.email])).rows[0] : null;
        standup = await standupForManager(manager?.id, request.appAccount.id, request.appAccount.email);
        events.push(...standupMeetings({ from, to, setting: standup, timeZone }));
      } else if (await internProfile(request)) {
        const intern = await internProfile(request);
        const manager = peoplePool ? (await peoplePool.query("SELECT id, email FROM public.workspace_accounts WHERE ($1::bigint IS NOT NULL AND id = $1) OR lower(email) = lower($2) LIMIT 1", [intern.supervisor_account_id, intern.supervisor_email || ""])).rows[0] : null;
        const managerOps = manager ? (await db.query("SELECT id FROM public.ops_users WHERE lower(email) = lower($1) LIMIT 1", [manager.email])).rows[0] : null;
        if (managerOps) {
          standup = await getStandup(db, managerOps.id);
          events.push(...standupMeetings({ from, to, setting: standup, timeZone }));
        }
      }
      events.sort((a, b) => a.date.localeCompare(b.date) || String(a.startTime || "").localeCompare(String(b.startTime || "")));
    }
    response.json({ available: true, events, standup });
  }, { needsReady: false }));

  // A manager with a team moves or switches off their own weekly stand-up.
  app.put("/api/me/calendar/standup", ...base, guard(async (request, response) => {
    if (!isManager(request) || !(await hasTeam(request.appAccount))) return response.status(403).json({ error: "The weekly stand-up is for managers with a team." });
    const { weekday, time, enabled } = request.body || {};
    return response.json(await saveStandup(db, request.appAccount.id, { weekday, time, enabled }));
  }));

  app.post("/api/me/calendar/events", ...base, guard(async (request, response) =>
    response.status(201).json(await saveEvent(db, { ownerUserId: request.appAccount.id, ...fields(request.body) }))));

  app.patch("/api/me/calendar/events/:id", ...base, guard(async (request, response) =>
    response.json(await saveEvent(db, { ownerUserId: request.appAccount.id, id: request.params.id, ...fields(request.body) }))));

  app.delete("/api/me/calendar/events/:id", ...base, guard(async (request, response) =>
    response.json(await deleteEvent(db, { ownerUserId: request.appAccount.id, id: request.params.id }))));
}
