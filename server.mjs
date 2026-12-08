import express from "express";
import crypto from "node:crypto";
import pg from "pg";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import bcrypt from "bcryptjs";
import { Client as ObjectStorageClient } from "@replit/object-storage";
import {
  deliverEmailNotification,
  processPendingEmails,
  queueTransactionalEmail,
  taskUrl,
  validateEmailConfiguration,
} from "./server/services/notifications/email-service.mjs";
import { handleResendWebhook } from "./server/services/notifications/resend-webhook.mjs";
import { reminderDays, taskReminderKey, utcDate, weeklyReport, weeklySummary } from "./server/services/notifications/schedule-logic.mjs";
import {
  buildObjectiveBlockerNotices,
  canonicalNoticeUserId,
} from "./server/services/notifications/objective-notifications.mjs";
import {
  OFFICIAL_DEPARTMENTS,
  UNASSIGNED_DEPARTMENT,
  isOfficialDepartment,
  resolveDepartment,
} from "./shared/departments.mjs";
import {
  redeemAccountSetupToken,
  upsertAccountForSetup,
} from "./server/services/accounts/account-setup.mjs";
import { registerOrgRoutes } from "./server/services/org/routes.mjs";
import { createDirectorySync } from "./server/services/org/sync.mjs";
import { fromPgPool, getChart } from "./server/services/org/store.mjs";
import { buildFunctionsView } from "./server/services/org/functions-view.mjs";
import { orderByRecentActivity, withDirectory, cardCircle, withoutCardDetails } from "./shared/directory.mjs";
import { applyProgress, canOpenObjectiveAsset, canTrackObjective, keepOthersObjectives, mergeObjectiveProgress, ProgressError, uniqueObjectiveIds } from "./shared/objective-progress.mjs";
import { checkUpload, createReceiveUpload, readStoredAsset, storeAsset } from "./server/services/assets/assets.mjs";
import { assignableByLeader, leadsTeamOnProject, objectiveOwnersFor, peopleLedBy, validTeamIds } from "./shared/project-teams.mjs";
import { registerPersonalCalendarRoutes } from "./server/services/personal-calendar/routes.mjs";
import { registerIdentityRoutes } from "./server/services/identity/routes.mjs";
import { createIdentityRequirement } from "./server/services/identity/require.mjs";
import { objectiveProjectIds } from "./shared/member-projects.mjs";
import { identitiesByEmail, identityFor, reissueNumbers } from "./server/services/identity/store.mjs";
import { createPeopleLoader } from "./server/services/org/people-source.mjs";
import { recordNewPerson, endPersonOrg, currentResponsibilities } from "./server/services/org/lifecycle.mjs";
import { createOrgNotifier } from "./server/services/org/notify.mjs";
import { LEGACY_HIDDEN_INTERN_NAMES } from "./shared/legacy-hidden.mjs";
import { applyOrgOverlay, leadsAnyFunctionOrTeam, loadOrgOverlayData, visiblePeopleForManager } from "./server/services/org/overlay.mjs";
import { departmentInList as departmentInGroupList, loadFunctionKeys } from "./server/services/org/function-keys.mjs";
import {
  FeedbackResponseError,
  persistFeedbackResponse,
} from "./server/services/tasks/feedback-responses.mjs";

const app = express();
const onlinePresence = new Map();
const persistedPresence = new Map();
const port = Number(process.env.PORT || 5000);
const isProduction = process.env.NODE_ENV === "production";
const orgEnabled = () => process.env.ORG_MODEL_ENABLED !== "false";

const peoplePool = process.env.EXTERNAL_DATABASE_URL
  ? new pg.Pool({
      connectionString: process.env.EXTERNAL_DATABASE_URL,
      ssl: { rejectUnauthorized: false },
      max: 5,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    })
  : null;
const opsConnectionString = process.env.OPS_DATABASE_URL
  ? (() => {
      const value = new URL(process.env.OPS_DATABASE_URL);
      if (value.hostname.includes("pooler.supabase.com") && value.port === "5432") value.port = "6543";
      return value.toString();
    })()
  : null;
const appPool = opsConnectionString
  ? new pg.Pool({
      connectionString: opsConnectionString,
      ssl: { rejectUnauthorized: false },
      max: 2,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    })
  : null;
const receiveUpload = createReceiveUpload();
const stateKeys = new Set(["tasks", "projects", "audit", "notices", "objectives", "staff-statuses", "departments"]);
const loginAttempts = new Map();
const dummyPasswordHash = await bcrypt.hash(crypto.randomUUID(), 12);
validateEmailConfiguration({ production: isProduction });

// Function names (and specialisations) map to the key existing records already use; see function-keys.mjs.
let functionKeys = new Map();
let functionGroups = new Map();
let functionNameGroups = new Map();
let functionKeysAt = 0;
const departmentInList = (list, department) => departmentInGroupList(functionGroups, list, department, functionNameGroups);
const refreshFunctionKeys = async () => {
  if (!orgEnabled() || !orgDb || Date.now() - functionKeysAt < 20_000) return;
  functionKeysAt = Date.now();
  try { ({ keys: functionKeys, groups: functionGroups, nameGroups: functionNameGroups } = await loadFunctionKeys(orgDb)); } catch (error) { console.error("Could not load function names:", error instanceof Error ? error.message : "Unknown error"); }
};
const validateDepartment = (value, { allowUnassigned = true } = {}) => {
  const department = String(value || "").trim();
  // A live function or team name is stored under the key its records already use, even when that name matches an old department.
  const mapped = functionKeys.get(department.toLowerCase());
  if (mapped) return mapped;
  if (isOfficialDepartment(department)) return department;
  if (allowUnassigned && (!department || department === UNASSIGNED_DEPARTMENT)) return UNASSIGNED_DEPARTMENT;
  return null;
};

app.disable("x-powered-by");
app.post("/api/webhooks/resend", express.raw({ type: "application/json", limit: "256kb" }), async (request, response) => {
  const result = await handleResendWebhook({
    rawBody: request.body.toString("utf8"),
    headers: request.headers,
    secret: process.env.RESEND_WEBHOOK_SECRET,
    database: appPool,
  });
  return response.status(result.statusCode).json(result.body);
});
app.use(express.json({ limit: "2mb" }));
app.use("/api", async (_request, _response, next) => { await refreshFunctionKeys(); next(); });
if (appPool) {
  if (!process.env.SESSION_SECRET) throw new Error("SESSION_SECRET is required when Ops authentication is enabled.");
  const PgSession = connectPgSimple(session);
  app.set("trust proxy", 1);
  app.use(session({
    store: new PgSession({ pool: appPool, tableName: "ops_sessions", createTableIfMissing: false }),
    name: "olyxee.sid",
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: isProduction,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    },
  }));
}

// DEVELOPMENT ONLY: DEV_SIGN_IN_AS_EMAIL opens the app as that person without a login, for checking what they will see.
// It is ignored in production and on Vercel, answers only requests from this same computer, nothing is stored in a session,
// and every change is refused (read-only).
const devSignInEmail = !isProduction && !process.env.VERCEL ? String(process.env.DEV_SIGN_IN_AS_EMAIL || "").trim().toLowerCase() : "";
let devSignInUserId = null;
const fromThisComputer = (request) => ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(request.socket?.remoteAddress || "");
const devSignedInUserId = async (request) => {
  if (!devSignInEmail || request.session?.userId || !fromThisComputer(request)) return null;
  if (!devSignInUserId) {
    devSignInUserId = (await appPool.query("SELECT id FROM public.ops_users WHERE lower(email) = $1 AND active", [devSignInEmail])).rows[0]?.id || null;
  }
  return devSignInUserId;
};
const requireAuth = async (request, response, next) => {
  const userId = request.session?.userId || await devSignedInUserId(request).catch(() => null);
  if (!userId) return response.status(401).json({ error: "Unauthorized" });
  return next();
};


async function resolveExternalPerson(email) {
  if (!peoplePool) return null;
  const result = await peoplePool.query(`
    SELECT * FROM (
      SELECT
        'account-' || id::text AS external_id,
        coalesce(display_name, email) AS name,
        email,
        'Employee' AS employment_type,
        CASE WHEN manage_interns OR manage_projects THEN 'Manager' ELSE 'Member' END AS access_role,
        coalesce(nullif(trim(department), ''), 'Unassigned') AS department,
        active
      FROM public.workspace_accounts
      WHERE lower(email) = lower($1)
      UNION ALL
      SELECT
        'intern-' || id::text,
        full_name,
        email,
        'Intern',
        'Member',
        coalesce(nullif(trim(department), ''), 'Unassigned'),
        lower(coalesce(employment_status, '')) = 'active'
      FROM public.interns
      WHERE lower(email) = lower($1) AND archived_at IS NULL
    ) person
    LIMIT 1
  `, [email]);
  return result.rows[0] || null;
}

async function getAppAccount(userId) {
  if (!appPool) throw new Error("Application database is not configured.");
  const result = await appPool.query(`
    SELECT id, email, display_name, role AS app_role, active, profile_data
    FROM public.ops_users
    WHERE id = $1
  `, [userId]);
  if (!result.rows[0]?.active) {
    const error = new Error("Account is unavailable.");
    error.statusCode = 403;
    throw error;
  }
  return result.rows[0];
}

// DEVELOPMENT ONLY: see the app as another person, to check what they will see. Off unless DEV_VIEW_AS_EMAIL is set, never active
// in production or on Vercel, only for a signed-in Superadmin, and strictly read-only (every change is refused).
const devViewAsEmail = !isProduction && !process.env.VERCEL ? String(process.env.DEV_VIEW_AS_EMAIL || "").trim().toLowerCase() : "";
const PICTURE_EXEMPT_PATHS = new Set(["/api/me/profile", "/api/presence/heartbeat", "/api/me/identity"]);
const loadAccount = async (request, response, next) => {
  try {
    const devUserId = request.session?.userId ? null : await devSignedInUserId(request);
    if (devUserId) {
      if (!["GET", "HEAD", "OPTIONS"].includes(request.method)) return response.status(403).json({ error: `You are viewing the app as ${devSignInEmail}. This view is read-only.` });
      request.appAccount = await getAppAccount(devUserId);
      return next();
    }
    const own = await getAppAccount(request.session.userId);
    if (devViewAsEmail && own.app_role === "Superadmin" && String(own.email).toLowerCase() !== devViewAsEmail) {
      if (!["GET", "HEAD", "OPTIONS"].includes(request.method)) return response.status(403).json({ error: `You are viewing the app as ${devViewAsEmail}. This view is read-only.` });
      const other = (await appPool.query("SELECT id FROM public.ops_users WHERE lower(email) = $1 AND active", [devViewAsEmail])).rows[0];
      if (other) { request.appAccount = await getAppAccount(other.id); return next(); }
    }
    request.appAccount = own;
    // A profile picture is required before anyone (other than the Superadmin) can make changes. The prompt in the app is
    // only the friendly side of this; the server enforces it so it cannot be skipped by removing the prompt.
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method) && own.app_role !== "Superadmin"
      && !own.profile_data?.avatarUrl && !PICTURE_EXEMPT_PATHS.has(request.path)) {
      return response.status(403).json({ error: "Add your profile picture to continue.", code: "profile_picture_required" });
    }
    return next();
  } catch (error) {
    return response.status(error.statusCode || 503).json({ error: error.message || "Account unavailable." });
  }
};
// Everyone must register their national ID before the app does anything else for them (see services/identity/require).
const requireIdentity = createIdentityRequirement({ lookup: (email) => (orgDb ? identityFor(orgDb, email) : Promise.resolve({})) });
const requireAccount = (request, response, next) => loadAccount(request, response, () => requireIdentity(request, response, next));

const requireAdmin = (request, response, next) => {
  if (!["Superadmin", "Admin"].includes(request.appAccount?.app_role)) {
    return response.status(403).json({ error: "Forbidden" });
  }
  return next();
};

app.get("/api/health", (_request, response) => {
  response.json({ ok: true, appDatabaseConfigured: Boolean(appPool), peopleDatabaseConfigured: Boolean(peoplePool), authConfigured: Boolean(appPool && process.env.SESSION_SECRET) });
});

app.get("/api/auth/session", async (request, response) => {
  return response.json({ authenticated: Boolean(request.session?.userId || await devSignedInUserId(request).catch(() => null)) });
});

app.post("/api/auth/login", async (request, response) => {
  try {
    if (!appPool) return response.status(503).json({ error: "Ops database is not configured." });
    const email = String(request.body.email || "").trim().toLowerCase();
    const password = String(request.body.password || "");
    if (!email || !password) return response.status(400).json({ error: "Email and password are required." });
    const attemptKey = `${request.ip || "unknown"}:${email}`;
    const now = Date.now();
    const attempts = loginAttempts.get(attemptKey);
    if (attempts?.blockedUntil > now) {
      return response.status(429).json({ error: "Too many sign-in attempts. Try again later." });
    }
    const result = await appPool.query(`
      SELECT id, password_hash, active
      FROM public.ops_users
      WHERE email = $1
    `, [email]);
    const account = result.rows[0];
    const valid = await bcrypt.compare(password, account?.password_hash || dummyPasswordHash);
    if (!account?.active || !valid) {
      const count = (attempts?.count || 0) + 1;
      loginAttempts.set(attemptKey, {
        count,
        blockedUntil: count >= 5 ? now + 15 * 60 * 1000 : 0,
      });
      return response.status(401).json({ error: "Invalid email or password." });
    }
    loginAttempts.delete(attemptKey);
    const loginTime = new Date().toISOString();
    await appPool.query(`
      UPDATE public.ops_users
      SET profile_data = jsonb_set(
        jsonb_set(coalesce(profile_data, '{}'::jsonb), '{lastLoginAt}', to_jsonb($2::text), true),
        '{lastSeenAt}', to_jsonb($2::text), true
      )
      WHERE id = $1
    `, [account.id, loginTime]);
    await new Promise((resolve, reject) => request.session.regenerate((error) => error ? reject(error) : resolve()));
    request.session.userId = account.id;
    await new Promise((resolve, reject) => request.session.save((error) => error ? reject(error) : resolve()));
    return response.json({ ok: true });
  } catch (error) {
    console.error("Sign-in service error:", error instanceof Error ? error.message : "Unknown error");
    return response.status(503).json({ error: "Sign-in is temporarily unavailable. Please try again." });
  }
});

app.post("/api/auth/logout", (request, response) => {
  if (!request.session) return response.json({ ok: true });
  request.session.destroy((error) => {
    if (error) return response.status(503).json({ error: "Could not end the session." });
    response.clearCookie("olyxee.sid");
    return response.json({ ok: true });
  });
});

app.get("/api/me", requireAuth, requireAccount, async (request, response) => {
  const account = request.appAccount;
  const person = await resolveExternalPerson(account.email);
  const profile = account.profile_data || {};
  const identity = orgDb ? await identityFor(orgDb, account.email).catch(() => null) : null;
  // Under the organisation model the function and job title come from the organisational record, not the older People text.
  const orgRecord = orgEnabled() && orgDb && person?.external_id
    ? (await orgDb.query(
      "SELECT a.title, d.name AS department FROM public.org_assignments a LEFT JOIN public.org_departments d ON d.id = a.department_id WHERE a.person_ref = $1 AND a.effective_to IS NULL",
      [person.external_id],
    ).catch(() => ({ rows: [] }))).rows[0]
    : undefined;
  return response.json({
    id: person?.external_id || `account-${account.id}`,
    position: orgRecord?.title && orgRecord.title !== "Title not set" ? orgRecord.title : undefined,
    // empty until this person has registered their national ID
    employeeNumber: identity?.companyNumber,
    countryCode: identity?.countryCode,
    identityDocumentType: identity?.documentType,
    identityIssuingCountry: identity?.issuingCountry,
    name: profile.displayName || person?.name || account.display_name || account.email,
    email: account.email,
    employmentType: (orgEnabled() && orgDb && person?.external_id
      ? (await orgDb.query("SELECT employment_type FROM public.org_person_classification WHERE person_ref = $1", [person.external_id]).catch(() => ({ rows: [] }))).rows[0]?.employment_type
      : undefined) || person?.employment_type || "Employee",
    accessRole: account.app_role,
    accountStatus: account.active ? "Active" : "Suspended",
    department: orgRecord?.department || person?.department || "Operations",
    role: account.app_role === "Superadmin" ? "Super Admin" : account.app_role,
    active: account.active,
    avatarUrl: profile.avatarUrl,
    contactDetails: profile.contactDetails,
    githubUsername: profile.githubUsername,
  });
});

app.post("/api/presence/heartbeat", requireAuth, requireAccount, async (request, response) => {
  const person = await resolveExternalPerson(request.appAccount.email);
  if (!person?.external_id) return response.status(403).json({ error: "Your staff profile could not be resolved." });
  const now = Date.now();
  if (now - (persistedPresence.get(person.external_id) || 0) >= 60_000) {
    try {
      await appPool.query(
        `UPDATE public.ops_users SET profile_data = jsonb_set(coalesce(profile_data, '{}'::jsonb), '{lastSeenAt}', to_jsonb($2::text), true) WHERE id = $1`,
        [request.appAccount.id, new Date(now).toISOString()],
      );
      persistedPresence.set(person.external_id, now);
    } catch (error) {
      console.error("Could not save last active time:", error);
      return response.status(503).json({ error: "Presence is temporarily unavailable." });
    }
  }
  onlinePresence.set(person.external_id, now);
  return response.json({ online: true });
});

app.get("/api/presence", requireAuth, requireAccount, async (request, response) => {
  if (!["Superadmin", "Admin", "Manager"].includes(request.appAccount.app_role)) {
    return response.status(403).json({ error: "Only managers and administrators can view team presence." });
  }
  const cutoff = Date.now() - 90_000;
  return response.json({
    onlineUserIds: [...onlinePresence.entries()]
      .filter(([, lastSeen]) => lastSeen >= cutoff)
      .map(([userId]) => userId),
    lastSeenByUser: Object.fromEntries(onlinePresence),
  });
});

app.patch("/api/me/profile", requireAuth, requireAccount, async (request, response) => {
  const allowed = {
    displayName: typeof request.body.displayName === "string" ? request.body.displayName.trim().slice(0, 160) : undefined,
    avatarUrl: typeof request.body.avatarUrl === "string" ? request.body.avatarUrl.slice(0, 500000) : undefined,
    contactDetails: typeof request.body.contactDetails === "string" ? request.body.contactDetails.slice(0, 100) : undefined,
    githubUsername: typeof request.body.githubUsername === "string" ? request.body.githubUsername.slice(0, 40) : undefined,
  };
  const result = await appPool.query(`
    UPDATE public.ops_users
    SET profile_data = coalesce(profile_data, '{}'::jsonb) || $1::jsonb, updated_at = now()
    WHERE id = $2
    RETURNING profile_data
  `, [JSON.stringify(allowed), request.appAccount.id]);
  return response.json(result.rows[0].profile_data);
});

app.get("/api/staff-summary", requireAuth, requireAccount, async (_request, response) => {
  if (!peoplePool) {
    return response.status(503).json({ error: "Database connection is not configured." });
  }

  try {
    const result = await peoplePool.query(`
      SELECT
        (
          SELECT count(*)::int
          FROM public.interns
          WHERE lower(coalesce(employment_status, '')) = 'active'
        ) AS active_interns,
        (
          SELECT count(*)::int
          FROM public.interns
          WHERE lower(coalesce(employment_status, '')) = 'completed'
        ) AS completed_interns,
        (
          SELECT count(*)::int
          FROM public.workspace_accounts
          WHERE active = true
            AND (manage_interns = true OR manage_projects = true)
        ) AS managers,
        (
          SELECT count(*)::int
          FROM public.workspace_accounts
          WHERE active = true
        ) AS active_accounts,
        (
          SELECT count(DISTINCT department)::int
          FROM public.interns
          WHERE lower(coalesce(employment_status, '')) = 'active'
            AND nullif(trim(department), '') IS NOT NULL
        ) AS departments
    `);

    const summary = result.rows[0];
    response.set("Cache-Control", "private, max-age=30");
    return response.json({
      connected: true,
      source: "Supabase",
      activePeople: summary.active_interns + summary.active_accounts,
      activeInterns: summary.active_interns,
      completedInterns: summary.completed_interns,
      managers: summary.managers,
      departments: summary.departments,
    });
  } catch (error) {
    console.error("Staff summary query failed:", error instanceof Error ? error.message : "Unknown error");
    return response.status(503).json({ error: "Live staff summary is temporarily unavailable." });
  }
});

const orgDb = appPool ? fromPgPool(appPool) : null;
const loadOrgPeople = peoplePool ? createPeopleLoader(peoplePool) : null;
// The live functions (teams) with their leaders and members, for project assignment and visibility.
const liveFunctionsView = () => (orgDb && loadOrgPeople ? getChart(orgDb, loadOrgPeople).then(buildFunctionsView) : Promise.resolve({ functions: [] }));
// Everyone registers their national ID once and is issued a company ID (see server/services/identity).
// Out-of-date numbers are re-issued on the live server only (it holds the key), once per server start.
let legacyNumbers;
const replaceLegacyNumbers = () => {
  if (!isProduction || !orgDb) return Promise.resolve();
  legacyNumbers ||= reissueNumbers(orgDb, { secret: process.env.SESSION_SECRET }).catch((error) => {
    legacyNumbers = undefined;
    console.error("Company ID re-issue failed:", error instanceof Error ? error.message : "Unknown error");
  });
  return legacyNumbers;
};
app.use("/api/me", async (_request, _response, next) => { await replaceLegacyNumbers(); next(); });
if (orgDb) registerIdentityRoutes(app, {
  db: orgDb,
  requireAuth,
  requireAccount,
  secret: process.env.SESSION_SECRET,
  isReadOnly: (request) => Boolean(devSignInEmail && !request.session?.userId && fromThisComputer(request)),
});
// The CEO's private calendar and agenda (own table, own account only; see server/services/personal-calendar).
if (orgDb) registerPersonalCalendarRoutes(app, {
  db: orgDb,
  peoplePool,
  requireAuth,
  requireAccount,
  // Someone has a team when people report to them or they supervise interns.
  hasTeam: async (account) => {
    const person = await resolveExternalPerson(account.email);
    if (!person?.external_id) return false;
    const found = await orgDb.query("SELECT 1 FROM public.org_relationships WHERE manager_ref = $1 AND effective_to IS NULL AND type IN ('reports_to','intern_supervisor') LIMIT 1", [person.external_id]);
    return found.rows.length > 0;
  },
});
if (orgDb && loadOrgPeople) {
  registerOrgRoutes(app, {
    db: orgDb,
    loadPeople: loadOrgPeople,
    requireAuth,
    requireAccount,
    isEnabled: orgEnabled,
    syncDirectory: createDirectorySync(orgDb, peoplePool),
    notify: createOrgNotifier({ appPool, loadPeople: loadOrgPeople, appUrl: `${String(process.env.OPS_APP_URL || "").replace(/\/+$/, "")}/` }),
  });
}

async function recordOrgForNewPerson(request, ref, details) {
  if (!orgEnabled() || !orgDb) return;
  try {
    await recordNewPerson(orgDb, {
      actor: { userId: request.appAccount.id, name: request.appAccount.display_name || request.appAccount.email },
      ref,
      ...details,
    });
  } catch (error) {
    console.error("Organisation record for new person failed:", error instanceof Error ? error.message : "Unknown error");
  }
}

app.get("/api/people", requireAuth, requireAccount, async (request, response) => {
  if (!peoplePool) {
    return response.status(503).json({ error: "Database connection is not configured." });
  }

  try {
    const [internResult, accountResult, opsAccountResult] = await Promise.all([
      peoplePool.query(`
        SELECT
          id,
          full_name,
          email,
          position,
          department,
          employment_status,
          intern_number,
          supervisor_name,
          supervisor_email,
          supervisor_account_id
        FROM public.interns
        WHERE archived_at IS NULL
        ORDER BY
          CASE WHEN lower(coalesce(employment_status, '')) = 'active' THEN 0 ELSE 1 END,
          full_name
      `),
      peoplePool.query(`
        SELECT
          id,
          email,
          display_name,
          manage_interns,
          manage_projects,
          active,
          department,
          reports_to_account_id
        FROM public.workspace_accounts
        ORDER BY active DESC, display_name
      `),
      appPool.query(`
        SELECT email, role, active, profile_data
        FROM public.ops_users
      `),
    ]);
    const opsAccounts = new Map(opsAccountResult.rows.map((account) => [String(account.email).toLowerCase(), account]));

    const assignableManagers = accountResult.rows.filter((account) => (
      account.active && (account.manage_interns || account.manage_projects)
    ));
    const managerIds = new Map();
    const managersByAccountId = new Map();
    const managersByDepartment = new Map();
    for (const account of assignableManagers) {
      const personId = `account-${account.id}`;
      managerIds.set(String(account.email || "").trim().toLowerCase(), personId);
      managerIds.set(String(account.display_name || "").trim().toLowerCase(), personId);
      managersByAccountId.set(String(account.id), personId);
      if (account.department && !managersByDepartment.has(account.department)) {
        managersByDepartment.set(account.department, personId);
      }
    }

    const managers = accountResult.rows.map((account) => {
      const isManager = account.manage_interns || account.manage_projects;
      const opsAccount = opsAccounts.get(String(account.email || "").toLowerCase());
      const opsProfile = opsAccount?.profile_data || {};
      return {
        id: `account-${account.id}`,
        name: opsProfile.displayName || account.display_name || account.email,
        email: account.email,
        employmentType: "Employee",
        accessRole: isManager ? "Manager" : "Member",
        accountStatus: account.active ? "Active" : "Suspended",
        department: validateDepartment(account.department) || UNASSIGNED_DEPARTMENT,
        reportsTo: account.reports_to_account_id ? `account-${account.reports_to_account_id}` : undefined,
        position: isManager ? "Department Manager" : "Team Member",
        role: isManager ? "Manager" : "Member",
        avatarUrl: opsProfile.avatarUrl,
        contactDetails: opsProfile.contactDetails,
        githubUsername: opsProfile.githubUsername,
        active: Boolean(account.active),
        hasOpsAccess: Boolean(opsAccount),
        opsRole: opsAccount?.role,
        opsActive: opsAccount?.active,
        lastLoginAt: opsProfile.lastLoginAt,
        lastSeenAt: opsProfile.lastSeenAt,
        source: "Supabase",
      };
    });

    const interns = internResult.rows.map((intern) => {
      const active = String(intern.employment_status || "").toLowerCase() === "active";
      const supervisorKey = String(intern.supervisor_email || "").toLowerCase();
      const supervisorNameKey = String(intern.supervisor_name || "").trim().toLowerCase();
      const opsAccount = opsAccounts.get(String(intern.email || "").toLowerCase());
      const opsProfile = opsAccount?.profile_data || {};
      const resolvedDepartment = resolveDepartment(intern);
      const reportsTo = managersByAccountId.get(String(intern.supervisor_account_id || ""))
        || managerIds.get(supervisorKey)
        || managerIds.get(supervisorNameKey)
        || managersByDepartment.get(resolvedDepartment.department);
      const resolvedSupervisor = accountResult.rows.find((account) => `account-${account.id}` === reportsTo);
      return {
        id: `intern-${intern.id}`,
        name: opsProfile.displayName || intern.full_name,
        email: intern.email || "",
        employmentType: "Intern",
        accessRole: opsAccount?.role || "Member",
        accountStatus: active ? "Active" : "Suspended",
        department: resolvedDepartment.department,
        position: intern.position || "Intern",
        reportsTo,
        role: "Intern",
        avatarUrl: opsProfile.avatarUrl,
        contactDetails: opsProfile.contactDetails,
        githubUsername: opsProfile.githubUsername,
        active,
        hasOpsAccess: Boolean(opsAccount),
        opsRole: opsAccount?.role,
        opsActive: opsAccount?.active,
        lastLoginAt: opsProfile.lastLoginAt,
        lastSeenAt: opsProfile.lastSeenAt,
        source: "Supabase",
        employmentStatus: intern.employment_status || "Unknown",
        supervisorName: resolvedSupervisor?.display_name || intern.supervisor_name || "",
        departmentReviewRequired: resolvedDepartment.reviewRequired,
      };
    });

    response.set("Cache-Control", "private, max-age=30");
    const hiddenLegacyInternNames = new Set(LEGACY_HIDDEN_INTERN_NAMES);
    const combined = [...managers, ...interns];
    // With the org model on, visibility and reporting come from data (identity links, exclusions, org tables), not names.
    const people = orgEnabled() && orgDb
      ? applyOrgOverlay(combined, await loadOrgOverlayData(orgDb))
      : combined.filter((person) => (
        person.employmentType !== "Intern"
        || !hiddenLegacyInternNames.has(String(person.name || "").trim().toLowerCase())
      ));
    const role = request.appAccount.app_role;
    const ownEmail = String(request.appAccount.email).toLowerCase();
    const current = people.find((person) => String(person.email).toLowerCase() === ownEmail);
    // The CEO and administrators see everyone; so does any manager who leads a function or a team inside one.
    const seesEveryone = ["Superadmin", "Admin"].includes(role)
      || (role === "Manager" && orgEnabled() && orgDb && current ? await leadsAnyFunctionOrTeam(orgDb, current.id) : false);
    const visiblePeople = seesEveryone
      ? people
      : role === "Manager"
        ? (orgEnabled() ? visiblePeopleForManager(people, current, functionNameGroups) : people.filter((person) => person.department === current?.department))
        : await (async () => {
          // A team lead without a Manager login still needs to see the people of the team they lead (to choose them for projects).
          const led = orgEnabled() && orgDb && current ? peopleLedBy(await liveFunctionsView().catch(() => ({ functions: [] })), current.id) : new Set();
          return people.filter((person) => person.id === current?.id || led.has(person.id));
        })();
    // Everyone can find everyone (name, email, title, function); full records stay limited as above.
    // Recently signed-in people come first.
    const activity = new Map(people.map((person) => [person.id, Math.max(onlinePresence.get(person.id) || 0, Date.parse(person.lastSeenAt) || 0, Date.parse(person.lastLoginAt) || 0)]));
    // company IDs and document metadata come only from ID registration
    await replaceLegacyNumbers();
    const identities = orgDb ? await identitiesByEmail(orgDb).catch(() => new Map()) : new Map();
    for (const person of [...people, ...visiblePeople]) {
      const identity = identities.get(String(person.email || "").trim().toLowerCase());
      person.employeeNumber = identity?.companyNumber;
      person.countryCode = identity?.countryCode;
      person.identityDocumentType = identity?.documentType;
      person.identityIssuingCountry = identity?.issuingCountry;
    }
    const listed = orderByRecentActivity(withDirectory(people, visiblePeople, { activity: ["Superadmin", "Admin", "Manager"].includes(role) }), activity);
    // company IDs and countries go only to administrators and to the people someone works with
    if (["Superadmin", "Admin"].includes(role)) return response.json({ connected: true, source: "Supabase", people: listed });
    const ledByMe = orgEnabled() && orgDb && current ? peopleLedBy(await liveFunctionsView().catch(() => ({ functions: [] })), current.id) : new Set();
    return response.json({ connected: true, source: "Supabase", people: withoutCardDetails(listed, cardCircle(current, people, ledByMe)) });
  } catch (error) {
    console.error("People query failed:", error instanceof Error ? error.message : "Unknown error");
    return response.status(503).json({ error: "Live people records are temporarily unavailable." });
  }
});

app.post("/api/people", requireAuth, requireAccount, async (request, response) => {
  if (!peoplePool) return response.status(503).json({ error: "People database is not configured." });
  const appRole = request.appAccount.app_role;
  // only administrators add people; managers work with the people they are given
  if (!["Superadmin", "Admin"].includes(appRole)) {
    return response.status(403).json({ error: "Only an administrator can add people." });
  }

  const name = String(request.body.name || "").trim().slice(0, 160);
  const email = String(request.body.email || "").trim().toLowerCase().slice(0, 254);
  const position = String(request.body.position || "").trim().slice(0, 120);
  const department = validateDepartment(request.body.department);
  const employmentType = String(request.body.employmentType || "");
  const accessRole = String(request.body.accessRole || "");
  const accountStatus = String(request.body.accountStatus || "");
  let reportsTo = String(request.body.reportsTo || "");
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return response.status(400).json({ error: "A valid name and email are required." });
  }
  if (!["Employee", "Intern"].includes(employmentType)) {
    return response.status(400).json({ error: "Choose Employee or Intern." });
  }
  if (employmentType === "Intern" && !department) {
    return response.status(400).json({ error: "Choose an official department or Unassigned." });
  }
  if (employmentType === "Intern" && !position) {
    return response.status(400).json({ error: "Add the Intern's role or job title." });
  }
  try {
    const duplicate = await peoplePool.query(`
      SELECT 1 FROM public.workspace_accounts WHERE lower(email) = lower($1)
      UNION ALL
      SELECT 1 FROM public.interns WHERE archived_at IS NULL AND lower(email) = lower($1)
      LIMIT 1
    `, [email]);
    if (duplicate.rowCount) return response.status(409).json({ error: "A person with this email already exists." });

    if (employmentType === "Employee") {
      if (!["Superadmin", "Admin"].includes(appRole)) {
        return response.status(403).json({ error: "Only administrators can add employees." });
      }
      let reportsToAccountId = null;
      if (accessRole === "Manager") {
        const superadmin = await appPool.query(`
          SELECT email
          FROM public.ops_users
          WHERE role = 'Superadmin' AND active = true
          ORDER BY created_at
          LIMIT 1
        `);
        if (!superadmin.rowCount) {
          return response.status(400).json({ error: "An active Superadmin account is required before adding a Manager." });
        }
        const supervisor = await peoplePool.query(`
          SELECT id
          FROM public.workspace_accounts
          WHERE lower(email) = lower($1) AND active = true
          LIMIT 1
        `, [superadmin.rows[0].email]);
        if (!supervisor.rowCount) {
          return response.status(400).json({ error: "The active Superadmin does not have a matching People account." });
        }
        reportsToAccountId = supervisor.rows[0].id;
      } else if (reportsTo) {
        const managerMatch = /^account-(\d+)$/.exec(reportsTo);
        if (!managerMatch) return response.status(400).json({ error: "Invalid manager selection." });
        const supervisor = await peoplePool.query(`
          SELECT id
          FROM public.workspace_accounts
          WHERE id = $1 AND active = true AND (manage_interns = true OR manage_projects = true)
        `, [Number(managerMatch[1])]);
        if (!supervisor.rowCount) return response.status(400).json({ error: "Selected manager is unavailable." });
        reportsToAccountId = supervisor.rows[0].id;
      }
      const result = await peoplePool.query(`
        INSERT INTO public.workspace_accounts
          (email, display_name, manage_interns, manage_projects, active, created_by, reports_to_account_id, department)
        VALUES ($1, $2, $3, $3, $4, $5, $6, $7)
        RETURNING id
      `, [email, name, accessRole === "Manager", accountStatus === "Active", request.appAccount.email, reportsToAccountId, department]);
      await recordOrgForNewPerson(request, `account-${result.rows[0].id}`, {
        title: position || undefined,
        departmentName: department && department !== UNASSIGNED_DEPARTMENT ? department : null,
        reportsTo: /^account-\d+$/.test(reportsTo) ? reportsTo : null,
      });
      return response.status(201).json({ ok: true, id: `account-${result.rows[0].id}` });
    }

    const internDepartment = department;
    let departmentManager;

    if (!departmentManager) {
      const managerResult = await peoplePool.query(`
        SELECT id, display_name, email
        FROM public.workspace_accounts
        WHERE active = true
          AND department = $1
          AND (manage_interns = true OR manage_projects = true)
        ORDER BY manage_interns DESC, id
        LIMIT 1
      `, [internDepartment]);
      if (!managerResult.rowCount) {
        return response.status(400).json({ error: `Assign an active Manager to ${internDepartment} before adding an Intern.` });
      }
      departmentManager = managerResult.rows[0];
    }
    const supervisorAccountId = departmentManager.id;
    const supervisorName = departmentManager.display_name || departmentManager.email;
    const supervisorEmail = departmentManager.email;

    const result = await peoplePool.query(`
      INSERT INTO public.interns
        (intern_number, full_name, email, position, department, employment_status, supervisor_name, supervisor_email, supervisor_account_id)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING id
    `, [
      `OPS-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      name,
      email,
      position,
      internDepartment,
      accountStatus === "Active" ? "Active" : "Inactive",
      supervisorName,
      supervisorEmail,
      supervisorAccountId,
    ]);
    await recordOrgForNewPerson(request, `intern-${result.rows[0].id}`, {
      title: position,
      departmentName: internDepartment && internDepartment !== UNASSIGNED_DEPARTMENT ? internDepartment : null,
      internSupervisor: `account-${supervisorAccountId}`,
    });
    return response.status(201).json({ ok: true, id: `intern-${result.rows[0].id}` });
  } catch (error) {
    console.error("Person creation failed:", error instanceof Error ? error.message : "Unknown error");
    return response.status(500).json({ error: "Could not add this person." });
  }
});

app.patch("/api/people/:id/department", requireAuth, requireAccount, async (request, response) => {
  if (request.appAccount.app_role !== "Superadmin") return response.status(403).json({ error: "Only Superadmins can assign people to departments." });
  if (orgEnabled()) return response.status(409).json({ error: "Departments are managed through Change Role in the organisation module.", code: "use_org" });
  if (!peoplePool) return response.status(503).json({ error: "People database is not configured." });
  const match = /^(intern|account)-(\d+)$/.exec(request.params.id);
  const department = validateDepartment(request.body.department, { allowUnassigned: false });
  if (!match || !department) return response.status(400).json({ error: "Choose a person and one of the four official departments." });
  const [, kind, rawId] = match;
  try {
    if (kind === "account") {
      const result = await peoplePool.query(`
        UPDATE public.workspace_accounts SET department = $1, updated_at = now()
        WHERE id = $2 RETURNING id
      `, [department, Number(rawId)]);
      if (!result.rowCount) return response.status(404).json({ error: "Person not found." });
    } else {
      const manager = await peoplePool.query(`
        SELECT id, display_name, email FROM public.workspace_accounts
        WHERE active = true AND department = $1 AND (manage_interns = true OR manage_projects = true)
        ORDER BY manage_interns DESC, id LIMIT 1
      `, [department]);
      if (!manager.rowCount) return response.status(400).json({ error: `Assign an active Manager to ${department} in People before adding an Intern.` });
      const lead = manager.rows[0];
      const result = await peoplePool.query(`
        UPDATE public.interns SET department = $1, supervisor_name = $2,
          supervisor_email = $3, supervisor_account_id = $4, updated_at = now()
        WHERE id = $5 AND archived_at IS NULL RETURNING id
      `, [department, lead.display_name || lead.email, lead.email, lead.id, Number(rawId)]);
      if (!result.rowCount) return response.status(404).json({ error: "Intern not found." });
    }
    return response.json({ ok: true });
  } catch (error) {
    console.error("Department assignment failed:", error instanceof Error ? error.message : "Unknown error");
    return response.status(503).json({ error: "Could not add this person to the department." });
  }
});

app.patch("/api/people/:id", requireAuth, requireAccount, async (request, response) => {
  if (!peoplePool) return response.status(503).json({ error: "People database is not configured." });
  const appRole = request.appAccount.app_role;
  if (!["Superadmin", "Admin", "Manager"].includes(appRole)) {
    return response.status(403).json({ error: "Forbidden" });
  }

  const match = /^(intern|account)-(\d+)$/.exec(request.params.id);
  if (!match) return response.status(400).json({ error: "Invalid person identifier." });
  const [, kind, rawId] = match;
  const id = Number(rawId);
  const name = String(request.body.name || "").trim().slice(0, 160);
  const email = String(request.body.email || "").trim().toLowerCase().slice(0, 254);
  const position = String(request.body.position || "").trim().slice(0, 120);
  const department = validateDepartment(request.body.department);
  const accessRole = String(request.body.accessRole || "");
  const accountStatus = String(request.body.accountStatus || "");
  const reportsTo = String(request.body.reportsTo || "");
  if (!name || !email) return response.status(400).json({ error: "Name and email are required." });
  // With the org model on, title, department and reporting change only through /api/org (Change Role).
  const orgManaged = orgEnabled();
  if (kind === "intern" && !department && !orgManaged) {
    return response.status(400).json({ error: "Choose an official department or Unassigned." });
  }
  if (kind === "intern" && !position && !orgManaged) {
    return response.status(400).json({ error: "Add the Intern's role or job title." });
  }

  try {
    if (kind === "account") {
      if (!["Superadmin", "Admin"].includes(appRole)) {
        return response.status(403).json({ error: "Only administrators can manage employee accounts." });
      }
      if (!["Manager", "Member"].includes(accessRole)) {
        return response.status(400).json({ error: "Employee access role must be Manager or Member." });
      }
      if (orgManaged) {
        const identityOnly = await peoplePool.query(`
          UPDATE public.workspace_accounts
          SET display_name = $1, email = $2, manage_interns = $3, manage_projects = $3, active = $4, updated_at = now()
          WHERE id = $5
          RETURNING id
        `, [name, email, accessRole === "Manager", accountStatus === "Active", id]);
        if (!identityOnly.rowCount) return response.status(404).json({ error: "Employee account not found." });
        return response.json({ ok: true });
      }
      if (!department) {
        return response.status(400).json({ error: "Choose an official department or Unassigned." });
      }
      let reportsToAccountId = null;
      if (accessRole === "Manager") {
        const superadmin = await appPool.query(`
          SELECT email
          FROM public.ops_users
          WHERE role = 'Superadmin' AND active = true
          ORDER BY created_at
          LIMIT 1
        `);
        if (!superadmin.rowCount) {
          return response.status(400).json({ error: "An active Superadmin account is required before assigning the Manager role." });
        }
        const supervisor = await peoplePool.query(`
          SELECT id
          FROM public.workspace_accounts
          WHERE lower(email) = lower($1) AND active = true AND id <> $2
          LIMIT 1
        `, [superadmin.rows[0].email, id]);
        if (!supervisor.rowCount) {
          return response.status(400).json({ error: "The active Superadmin does not have a matching People account." });
        }
        reportsToAccountId = supervisor.rows[0].id;
      } else if (reportsTo) {
        const managerMatch = /^account-(\d+)$/.exec(reportsTo);
        if (!managerMatch || Number(managerMatch[1]) === id) {
          return response.status(400).json({ error: "Invalid manager selection." });
        }
        const supervisor = await peoplePool.query(`
          SELECT id
          FROM public.workspace_accounts
          WHERE id = $1 AND active = true AND (manage_interns = true OR manage_projects = true)
        `, [Number(managerMatch[1])]);
        if (!supervisor.rowCount) return response.status(400).json({ error: "Selected manager is unavailable." });
        reportsToAccountId = supervisor.rows[0].id;
      }
      const result = await peoplePool.query(`
        UPDATE public.workspace_accounts
        SET display_name = $1,
            email = $2,
            manage_interns = $3,
            manage_projects = $3,
            active = $4,
            department = $5,
            reports_to_account_id = $6,
            updated_at = now()
        WHERE id = $7
        RETURNING id
      `, [name, email, accessRole === "Manager", accountStatus === "Active", department, reportsToAccountId, id]);
      if (!result.rowCount) return response.status(404).json({ error: "Employee account not found." });
      return response.json({ ok: true });
    }

    if (orgManaged && appRole === "Manager") {
      const manager = await peoplePool.query("SELECT id FROM public.workspace_accounts WHERE lower(email) = lower($1) LIMIT 1", [request.appAccount.email]);
      const supervises = manager.rows[0] && await appPool.query(
        `SELECT 1 FROM public.org_relationships WHERE type = 'intern_supervisor' AND subject_ref = $1 AND manager_ref = $2 AND effective_to IS NULL`,
        [`intern-${id}`, `account-${manager.rows[0].id}`],
      );
      if (!supervises?.rowCount) return response.status(403).json({ error: "You can only manage your direct reports." });
    }
    if (orgManaged) {
      const identityOnly = await peoplePool.query(`
        UPDATE public.interns SET full_name = $1, email = $2, employment_status = $3, updated_at = now()
        WHERE id = $4 AND archived_at IS NULL
        RETURNING id
      `, [name, email, accountStatus === "Active" ? "Active" : "Inactive", id]);
      if (!identityOnly.rowCount) return response.status(404).json({ error: "Intern record not found." });
      return response.json({ ok: true });
    }

    if (appRole === "Manager") {
      const manager = await peoplePool.query(`
        SELECT email, display_name
        FROM public.workspace_accounts
        WHERE lower(email) = lower($1)
        LIMIT 1
      `, [request.appAccount.email]);
      const managerRecord = manager.rows[0];
      if (!managerRecord) return response.status(403).json({ error: "Manager record was not found." });
      const ownership = await peoplePool.query(`
        SELECT 1
        FROM public.interns
        WHERE id = $1
          AND archived_at IS NULL
          AND (
            lower(supervisor_email) = lower($2)
            OR lower(supervisor_name) = lower($3)
          )
      `, [id, managerRecord.email, managerRecord.display_name]);
      if (!ownership.rowCount) return response.status(403).json({ error: "You can only manage your direct reports." });
    }

    const departmentManager = await peoplePool.query(`
      SELECT id, display_name, email
      FROM public.workspace_accounts
      WHERE active = true
        AND department = $1
        AND (manage_interns = true OR manage_projects = true)
      ORDER BY manage_interns DESC, id
      LIMIT 1
    `, [department]);
    if (!departmentManager.rowCount) {
      return response.status(400).json({ error: `Assign an active Manager to ${department} before saving this Intern.` });
    }
    const supervisorAccountId = departmentManager.rows[0].id;
    const supervisorName = departmentManager.rows[0].display_name || departmentManager.rows[0].email;
    const supervisorEmail = departmentManager.rows[0].email;

    const result = await peoplePool.query(`
      UPDATE public.interns
      SET full_name = $1,
          email = $2,
          position = $3,
          department = $4,
          employment_status = $5,
          supervisor_name = $6,
          supervisor_email = $7,
          supervisor_account_id = $8,
          updated_at = now()
      WHERE id = $9 AND archived_at IS NULL
      RETURNING id
    `, [name, email, position, department, accountStatus === "Active" ? "Active" : "Inactive", supervisorName, supervisorEmail, supervisorAccountId, id]);
    if (!result.rowCount) return response.status(404).json({ error: "Intern record not found." });
    return response.json({ ok: true });
  } catch (error) {
    console.error("People update failed:", error instanceof Error ? error.message : "Unknown error");
    if (error?.code === "23505") return response.status(409).json({ error: "That email address is already in use." });
    return response.status(503).json({ error: "Could not update this person." });
  }
});

// Removes an Ops login. Their own grants and personal calendar go with them. If the login is referenced by history
// (tasks they created, audit entries) it cannot be erased without breaking that history, so it is switched off instead.
async function removeOpsLogin(email) {
  const client = await appPool.connect();
  try {
    await client.query("BEGIN");
    const found = await client.query("SELECT id FROM public.ops_users WHERE lower(email) = lower($1) AND role <> 'Superadmin'", [email]);
    const userId = found.rows[0]?.id;
    if (!userId) { await client.query("ROLLBACK"); return "none"; }
    for (const [table, column] of [["org_capabilities", "user_id"], ["personal_calendar_events", "owner_user_id"], ["personal_calendar_access", "user_id"]]) {
      await client.query("SAVEPOINT own_data");
      try { await client.query(`DELETE FROM public.${table} WHERE ${column} = $1`, [userId]); await client.query("RELEASE SAVEPOINT own_data"); }
      catch (error) { await client.query("ROLLBACK TO SAVEPOINT own_data"); if (error?.code !== "42P01") throw error; }
    }
    await client.query("SAVEPOINT remove_login");
    let outcome = "deleted";
    try { await client.query("DELETE FROM public.ops_users WHERE id = $1", [userId]); }
    catch (error) {
      if (error?.code !== "23503") throw error;
      await client.query("ROLLBACK TO SAVEPOINT remove_login");
      await client.query("UPDATE public.ops_users SET active = false, updated_at = now() WHERE id = $1", [userId]);
      outcome = "deactivated";
    }
    await client.query("COMMIT");
    return outcome;
  } catch (error) { await client.query("ROLLBACK").catch(() => {}); throw error; }
  finally { client.release(); }
}

app.delete("/api/people/:id", requireAuth, requireAccount, async (request, response) => {
  if (request.appAccount.app_role !== "Superadmin") {
    return response.status(403).json({ error: "Only the Superadmin can delete people." });
  }
  if (!peoplePool || !appPool) return response.status(503).json({ error: "Required databases are not configured." });
  const match = /^(intern|account)-(\d+)$/.exec(request.params.id);
  if (!match) return response.status(400).json({ error: "Invalid person identifier." });
  const [, kind, rawId] = match;
  const id = Number(rawId);

  try {
    const personResult = kind === "intern"
      ? await peoplePool.query(`
          SELECT email, full_name AS name
          FROM public.interns
          WHERE id = $1 AND archived_at IS NULL
        `, [id])
      : await peoplePool.query(`
          SELECT email, display_name AS name
          FROM public.workspace_accounts
          WHERE id = $1
        `, [id]);
    const person = personResult.rows[0];
    if (!person) return response.status(404).json({ error: "Person not found." });
    const email = String(person.email || "").trim().toLowerCase();
    if (email === String(request.appAccount.email).toLowerCase()) {
      return response.status(409).json({ error: "You cannot delete your own Superadmin account." });
    }

    const protectedAccount = email
      ? await appPool.query("SELECT role FROM public.ops_users WHERE lower(email) = lower($1) LIMIT 1", [email])
      : { rows: [] };
    if (protectedAccount.rows[0]?.role === "Superadmin") {
      return response.status(409).json({ error: "The Superadmin account cannot be deleted." });
    }

    if (kind === "account") {
      const directReports = await peoplePool.query(`
        SELECT
          (SELECT count(*)::int FROM public.workspace_accounts WHERE reports_to_account_id = $1) +
          (SELECT count(*)::int FROM public.interns WHERE supervisor_account_id = $1 AND archived_at IS NULL)
          AS count
      `, [id]);
      if (Number(directReports.rows[0]?.count || 0) > 0) {
        return response.status(409).json({ error: "Reassign this person’s direct reports before deleting their account." });
      }
    }

    if (orgEnabled() && orgDb) {
      const duties = await currentResponsibilities(orgDb, `${kind}-${id}`);
      if (duties.directReports.length || duties.supervisedInterns.length || duties.functionalReports.length || duties.departmentsLed.length) {
        return response.status(409).json({ error: "Reassign this person\u2019s reports, interns and leadership before deleting them.", code: "has_responsibilities" });
      }
    }

    if (email) await removeOpsLogin(email);

    const deleted = kind === "intern"
      ? await peoplePool.query(`
          DELETE FROM public.interns
          WHERE id = $1 AND archived_at IS NULL
          RETURNING id
        `, [id])
      : await peoplePool.query(`
          DELETE FROM public.workspace_accounts
          WHERE id = $1
          RETURNING id
        `, [id]);
    if (!deleted.rowCount) return response.status(404).json({ error: "Person not found." });
    if (orgEnabled() && orgDb) {
      await endPersonOrg(orgDb, { actor: { userId: request.appAccount.id, name: request.appAccount.display_name || request.appAccount.email }, ref: `${kind}-${id}` })
        .catch((error) => console.error("Organisation record close failed:", error instanceof Error ? error.message : "Unknown error"));
    }
    return response.json({ ok: true });
  } catch (error) {
    console.error("Person deletion failed:", error instanceof Error ? `${error.code || ""} ${error.message}` : "Unknown error");
    return response.status(503).json({ error: "Could not delete this person." });
  }
});

app.post("/api/people/:id/ops-access", requireAuth, requireAccount, async (request, response) => {
  if (!["Superadmin", "Manager"].includes(request.appAccount.app_role)) {
    return response.status(403).json({ error: "You do not have permission to create Ops login credentials." });
  }
  if (!peoplePool || !appPool) return response.status(503).json({ error: "Required databases are not configured." });
  const emailConfig = validateEmailConfiguration();
  if (!emailConfig.enabled || emailConfig.missing.length) {
    return response.status(503).json({ error: "Account invitation email delivery is not configured." });
  }

  const match = /^(intern|account)-(\d+)$/.exec(request.params.id);
  if (!match) return response.status(400).json({ error: "Invalid person identifier." });
  const [, kind, rawId] = match;
  const id = Number(rawId);

  try {
    const personResult = kind === "intern"
      ? await peoplePool.query(`
          SELECT full_name AS name, email, 'Member' AS role, department, supervisor_account_id
          FROM public.interns
          WHERE id = $1 AND archived_at IS NULL
        `, [id])
      : await peoplePool.query(`
          SELECT display_name AS name, email,
                 CASE WHEN manage_interns OR manage_projects THEN 'Manager' ELSE 'Member' END AS role,
                 department, reports_to_account_id AS supervisor_account_id
          FROM public.workspace_accounts
          WHERE id = $1
        `, [id]);
    const person = personResult.rows[0];
    if (!person) return response.status(404).json({ error: "Person not found." });
    if (!person.email) return response.status(400).json({ error: "Add an email address before creating Ops access." });
    if (request.appAccount.app_role === "Manager") {
      const managerResult = await peoplePool.query(`
        SELECT id, department
        FROM public.workspace_accounts
        WHERE lower(email) = lower($1)
          AND (manage_interns = true OR manage_projects = true)
        LIMIT 1
      `, [request.appAccount.email]);
      const manager = managerResult.rows[0];
      const sameDepartment = manager && String(manager.department || "").trim().toLowerCase() === String(person.department || "").trim().toLowerCase();
      const directReport = manager && Number(person.supervisor_account_id) === Number(manager.id);
      if (!manager || person.role === "Manager" || (!sameDepartment && !directReport)) {
        return response.status(403).json({ error: "Managers can create login details only for interns and staff in their own department." });
      }
    }

    const temporaryPasswordHash = await bcrypt.hash(crypto.randomUUID(), 12);
    // The Superadmin can choose the login's role for anyone (interns included); a Manager's grant follows the directory.
    const requestedRole = String(request.body?.role || "");
    const role = request.appAccount.app_role === "Superadmin" && ["Admin", "Manager", "Member"].includes(requestedRole)
      ? requestedRole
      : person.role === "Manager" ? "Manager" : "Member";
    const rawToken = crypto.randomBytes(32).toString("base64url");
    const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
    const setupUrl = `${String(process.env.OPS_APP_URL || "").replace(/\/+$/, "")}/setup-account?token=${encodeURIComponent(rawToken)}`;
    const client = await appPool.connect();
    let emailId = null;
    try {
      await client.query("BEGIN");
      const accountResult = await upsertAccountForSetup(client, {
        email: String(person.email).trim().toLowerCase(),
        passwordHash: temporaryPasswordHash,
        displayName: person.name || person.email,
        role,
      });
      await client.query("UPDATE public.account_setup_tokens SET used_at=now() WHERE user_id=$1 AND used_at IS NULL", [accountResult.rows[0].id]);
      const tokenResult = await client.query(`
        INSERT INTO public.account_setup_tokens (user_id, token_hash, expires_at)
        VALUES ($1,$2,now() + interval '24 hours')
        RETURNING id
      `, [accountResult.rows[0].id, tokenHash]);
      const firstName = String(person.name || person.email).trim().split(/\s+/)[0];
      const queued = await isolateEmailQueue(client, () => queueTransactionalEmail(client, {
        type: "user.created",
        recipient: String(person.email).trim().toLowerCase(),
        recipientUserId: accountResult.rows[0].id,
        relatedInternshipId: kind === "intern" ? request.params.id : null,
        subject: "Create your Olyxee Ops password",
        recipientName: firstName,
        intro: `Welcome aboard. Your Olyxee Ops account is ready, and all that's left is to choose your password.\n\nUse the link below to set it. We never send passwords by email, and the link works once, for the next 24 hours.`,
        closing: "If the link has expired by the time you get to it, ask your manager to send a new one.",
        details: [
          { label: "Role", value: accountResult.rows[0].role },
          { label: "Department", value: person.department },
          { label: "Login email", value: person.email },
                  ],
        ctaLabel: "Create your password",
        ctaUrl: setupUrl,
        deduplicationKey: `account-invite:${accountResult.rows[0].id}:${tokenResult.rows[0].id}`,
      }));
      emailId = queued?.id || null;
      if (!emailId) throw new Error("Account invitation could not be queued.");
      await client.query("COMMIT");
      const delivery = await deliverQueuedEmail(emailId);
      const delivered = Boolean(delivery?.delivered);
      return response.status(delivered ? 200 : 502).json({
        name: person.name || person.email,
        email: String(person.email).trim().toLowerCase(),
        role: accountResult.rows[0].role,
        invitationStatus: delivered ? "sent" : "failed",
        message: delivered
          ? "The secure password creation email was sent."
          : "The setup link was created, but the invitation email could not be delivered. Retry it from the email notification log.",
        ...(delivered ? {} : { error: "The account invitation email could not be delivered." }),
      });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    console.error("Ops access provisioning failed:", error instanceof Error ? error.message : "Unknown error");
    return response.status(503).json({ error: "Could not create Ops access." });
  }
});

app.post("/api/auth/setup-account", async (request, response) => {
  if (!appPool) return response.status(503).json({ error: "Application database is not configured." });
  const token = String(request.body.token || "");
  const password = String(request.body.password || "");
  if (token.length < 32 || password.length < 12) {
    return response.status(400).json({ error: "Use the invitation link and choose a password with at least 12 characters." });
  }
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const client = await appPool.connect();
  try {
    await client.query("BEGIN");
    const passwordHash = await bcrypt.hash(password, 12);
    const setup = await redeemAccountSetupToken(client, { tokenHash, passwordHash });
    if (!setup) {
      await client.query("ROLLBACK");
      return response.status(410).json({ error: "This setup link has expired or has already been used." });
    }
    await client.query("COMMIT");
    return response.json({ ok: true });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Account setup failed:", error instanceof Error ? error.message : "Unknown error");
    return response.status(503).json({ error: "Could not finish account setup." });
  } finally {
    client.release();
  }
});

app.patch("/api/people/:id/ops-account", requireAuth, requireAccount, async (request, response) => {
  if (request.appAccount.app_role !== "Superadmin") {
    return response.status(403).json({ error: "Only the Superadmin can manage Ops accounts." });
  }
  if (!peoplePool || !appPool) return response.status(503).json({ error: "Required databases are not configured." });
  const match = /^(intern|account)-(\d+)$/.exec(request.params.id);
  if (!match) return response.status(400).json({ error: "Invalid person identifier." });
  const [, kind, rawId] = match;
  const id = Number(rawId);
  const role = String(request.body.role || "");
  const active = request.body.active;
  if (!["Admin", "Manager", "Member"].includes(role) || typeof active !== "boolean") {
    return response.status(400).json({ error: "Choose a valid role and account status." });
  }
  try {
    const personResult = kind === "intern"
      ? await peoplePool.query("SELECT email FROM public.interns WHERE id = $1 AND archived_at IS NULL", [id])
      : await peoplePool.query("SELECT email FROM public.workspace_accounts WHERE id = $1", [id]);
    const email = String(personResult.rows[0]?.email || "").trim().toLowerCase();
    if (!email) return response.status(404).json({ error: "Person or email address not found." });
    if (email === String(request.appAccount.email).toLowerCase()) {
      return response.status(409).json({ error: "You cannot change your own Superadmin access here." });
    }
    const result = await appPool.query(`
      UPDATE public.ops_users
      SET role = $1, active = $2, updated_at = now()
      WHERE lower(email) = lower($3) AND role <> 'Superadmin'
      RETURNING id
    `, [role, active, email]);
    if (!result.rowCount) return response.status(404).json({ error: "This person does not have a manageable Ops account." });
    return response.json({ ok: true });
  } catch (error) {
    console.error("Ops account update failed:", error instanceof Error ? error.message : "Unknown error");
    return response.status(503).json({ error: "Could not update the Ops account." });
  }
});

app.delete("/api/people/:id/ops-account", requireAuth, requireAccount, async (request, response) => {
  if (request.appAccount.app_role !== "Superadmin") {
    return response.status(403).json({ error: "Only the Superadmin can delete Ops accounts." });
  }
  if (!peoplePool || !appPool) return response.status(503).json({ error: "Required databases are not configured." });
  const match = /^(intern|account)-(\d+)$/.exec(request.params.id);
  if (!match) return response.status(400).json({ error: "Invalid person identifier." });
  const [, kind, rawId] = match;
  const id = Number(rawId);
  try {
    const personResult = kind === "intern"
      ? await peoplePool.query("SELECT email FROM public.interns WHERE id = $1 AND archived_at IS NULL", [id])
      : await peoplePool.query("SELECT email FROM public.workspace_accounts WHERE id = $1", [id]);
    const email = String(personResult.rows[0]?.email || "").trim().toLowerCase();
    if (!email) return response.status(404).json({ error: "Person or email address not found." });
    if (email === String(request.appAccount.email).toLowerCase()) {
      return response.status(409).json({ error: "You cannot delete your own Superadmin account." });
    }
    const outcome = await removeOpsLogin(email);
    if (outcome === "none") return response.status(404).json({ error: "This person does not have a deletable Ops account." });
    return response.json({ ok: true });
  } catch (error) {
    console.error("Ops account deletion failed:", error instanceof Error ? error.message : "Unknown error");
    return response.status(503).json({ error: "Could not delete the Ops account." });
  }
});

const taskStatuses = ["Not Started", "In Progress", "Blocked", "Submitted for Review", "Changes Requested", "Completed", "Cancelled"];
const taskPriorities = ["Critical", "Urgent", "High", "Normal", "Medium", "Low"];
const taskTransitions = {
  "Not Started": ["In Progress", "Blocked", "Cancelled"],
  "In Progress": ["Blocked", "Submitted for Review", "Cancelled"],
  "Blocked": ["In Progress", "Cancelled"],
  "Submitted for Review": ["Changes Requested", "Completed"],
  "Changes Requested": ["In Progress", "Blocked"],
  "Completed": [],
  "Cancelled": [],
};

async function getTaskIdentity(request) {
  const person = await resolveExternalPerson(request.appAccount.email);
  const externalId = person?.external_id || `account-${request.appAccount.id}`;
  let department = person?.department || UNASSIGNED_DEPARTMENT;
  // Under the organisation model a person's function comes from their organisational assignment, not the old text column.
  if (orgEnabled() && orgDb) {
    const assigned = await orgDb.query(
      "SELECT d.name FROM public.org_assignments a JOIN public.org_departments d ON d.id = a.department_id WHERE a.person_ref = $1 AND a.effective_to IS NULL",
      [externalId],
    ).catch(() => ({ rows: [] }));
    if (assigned.rows[0]) department = assigned.rows[0].name;
  }
  return {
    userId: request.appAccount.id,
    externalId,
    name: person?.name || request.appAccount.display_name || request.appAccount.email,
    role: request.appAccount.app_role,
    department,
  };
}

async function getManagerReportIds(identity) {
  if (identity.role !== "Manager") return [];
  // Under the organisation model, who a manager answers for comes from reporting lines and internship supervision,
  // not from the old supervisor columns (which matched by name and kept former supervisors attached).
  if (orgEnabled() && orgDb && identity.externalId) {
    const result = await orgDb.query(
      "SELECT subject_ref FROM public.org_relationships WHERE manager_ref = $1 AND effective_to IS NULL AND type IN ('reports_to','intern_supervisor')",
      [identity.externalId],
    );
    return result.rows.map((row) => row.subject_ref);
  }
  if (!peoplePool) return [];
  const managerIdMatch = /^account-(\d+)$/.exec(identity.externalId || "");
  const managerAccountId = managerIdMatch ? Number(managerIdMatch[1]) : null;
  const result = await peoplePool.query(`
    SELECT DISTINCT report.id FROM (
      SELECT 'intern-' || i.id::text AS id
      FROM public.interns i
      JOIN public.workspace_accounts manager
        ON i.supervisor_account_id = manager.id
         OR lower(trim(coalesce(i.supervisor_email, ''))) = lower(trim(coalesce(manager.email, '')))
         OR (
           lower(trim(coalesce(i.supervisor_name, ''))) = lower(trim(coalesce(manager.display_name, '')))
         )
      WHERE i.archived_at IS NULL
        AND manager.active = true
        AND (manager.id = $1 OR lower(trim(manager.email)) = lower(trim($2)))
      UNION ALL
      SELECT 'account-' || staff.id::text AS id
      FROM public.workspace_accounts staff
      JOIN public.workspace_accounts manager ON staff.reports_to_account_id = manager.id
      WHERE staff.active = true
        AND manager.active = true
        AND (manager.id = $1 OR lower(trim(manager.email)) = lower(trim($2)))
    ) report
  `, [managerAccountId, requestEmail(identity)]);
  return result.rows.map((row) => row.id);
}

function requestEmail(identity) {
  return identity.email || "";
}

function taskAssigneesFromRow(task) {
  return Array.isArray(task.assignee_external_ids) && task.assignee_external_ids.length
    ? task.assignee_external_ids
    : task.assignee_external_id ? [task.assignee_external_id] : [];
}

function taskDepartmentsFromRow(task) {
  return Array.isArray(task.department_ids) && task.department_ids.length
    ? task.department_ids
    : task.department ? [task.department] : [];
}

async function getTaskContext(request) {
  const identity = await getTaskIdentity(request);
  identity.email = request.appAccount.email;
  identity.reportIds = await getManagerReportIds(identity);
  if (identity.role === "Superadmin" && peoplePool) {
    const managers = await peoplePool.query(`
      SELECT 'account-' || id::text AS id
      FROM public.workspace_accounts
      WHERE active = true
        AND (manage_interns = true OR manage_projects = true)
    `);
    identity.managerIds = managers.rows.map((row) => row.id);
  }
  return identity;
}

function canViewTask(task, identity) {
  const assignees = taskAssigneesFromRow(task);
  if (identity.role === "Superadmin") return true;
  if (identity.role === "Admin") return true;
  if (identity.role === "Manager") {
    return task.creator_user_id === identity.userId
      || assignees.includes(identity.externalId)
      || assignees.some((id) => identity.reportIds.includes(id))
      || departmentInList(taskDepartmentsFromRow(task), identity.department);
  }
  return assignees.includes(identity.externalId);
}

function canWorkTask(task, identity) {
  const assignees = taskAssigneesFromRow(task);
  return assignees.includes(identity.externalId);
}

function canReviewTask(task, identity) {
  const assignees = taskAssigneesFromRow(task);
  return ["Superadmin", "Admin"].includes(identity.role)
    || task.creator_user_id === identity.userId
    || (identity.role === "Manager" && assignees.some((id) => identity.reportIds.includes(id)));
}

async function isAssignablePerson(externalId) {
  if (!externalId || !peoplePool || !appPool) return false;
  const result = await peoplePool.query(`
    SELECT id, email, externally_active FROM (
      SELECT 'account-' || id::text AS id, email, active AS externally_active
      FROM public.workspace_accounts
      UNION ALL
      SELECT 'intern-' || id::text, email, lower(coalesce(employment_status, '')) = 'active'
      FROM public.interns
      WHERE archived_at IS NULL
    ) people
    WHERE id = $1
  `, [externalId]);
  const person = result.rows[0];
  if (!person) return false;
  if (person.externally_active) return true;
  if (!person.email) return false;
  const opsAccount = await appPool.query(`
    SELECT 1
    FROM public.ops_users
    WHERE lower(trim(email)) = lower(trim($1))
      AND active = true
  `, [person.email]);
  return Boolean(opsAccount.rowCount);
}

async function assigneeBelongsToDepartments(externalId, departmentIds, identity = null) {
  if (!externalId || !peoplePool) return false;
  // Managers may assign directly to anyone who reports to them (including
  // interns). Their organisational assignment can legitimately use a
  // different function name than the manager's task function.
  if (identity?.role === "Manager" && identity.reportIds?.includes(externalId)) return true;
  const match = /^(intern|account)-(\d+)$/.exec(externalId);
  if (!match) return false;
  const [, kind, rawId] = match;
  const result = kind === "intern"
    ? await peoplePool.query("SELECT department FROM public.interns WHERE id=$1 AND archived_at IS NULL", [Number(rawId)])
    : await peoplePool.query("SELECT department FROM public.workspace_accounts WHERE id=$1", [Number(rawId)]);
  if (!result.rowCount) return false;
  // The task's departments are stored keys; compare by function so a team or an old name of the same function counts.
  const functionOfKey = (key) => functionGroups.get(String(key).toLowerCase()) || String(key).toLowerCase();
  const taskFunctions = new Set(departmentIds.map(functionOfKey));
  // Under the organisation model a person's function is their organisational assignment, not the older People text.
  if (orgEnabled() && orgDb) {
    const assigned = await orgDb.query(
      "SELECT d.name FROM public.org_assignments a JOIN public.org_departments d ON d.id = a.department_id WHERE a.person_ref = $1 AND a.effective_to IS NULL",
      [externalId],
    ).catch(() => ({ rows: [] }));
    const name = assigned.rows[0]?.name;
    if (name) return taskFunctions.has(functionNameGroups.get(name.toLowerCase()) || name.toLowerCase());
  }
  const department = validateDepartment(result.rows[0]?.department, { allowUnassigned: false });
  return Boolean(department && departmentIds.includes(department));
}

async function loadTask(taskId, identity) {
  const result = await appPool.query(`${taskSelect} WHERE t.id = $1`, [taskId]);
  const task = result.rows[0];
  if (!task || !canViewTask(task, identity)) return null;
  return task;
}

async function recordTaskActivity(client, taskId, identity, action, metadata = {}) {
  const result = await client.query(`
    INSERT INTO public.task_activity (task_id, actor_user_id, actor_name, action, metadata)
    VALUES ($1, $2, $3, $4, $5::jsonb)
    RETURNING id
  `, [taskId, identity.userId, identity.name, action, JSON.stringify(metadata)]);
  return result.rows[0]?.id;
}

async function getTaskManagerIds(client, task) {
  const managerIds = new Set();
  const assignees = taskAssigneesFromRow(task);
  if (!peoplePool || !assignees.length) return [];
  for (const assignee of assignees) {
  const result = await peoplePool.query(`
    SELECT DISTINCT manager_id FROM (
      SELECT 'account-' || manager.id::text AS manager_id
      FROM public.interns intern
      JOIN public.workspace_accounts manager
        ON intern.supervisor_account_id = manager.id
         OR lower(trim(coalesce(intern.supervisor_email, ''))) = lower(trim(coalesce(manager.email, '')))
         OR lower(trim(coalesce(intern.supervisor_name, ''))) = lower(trim(coalesce(manager.display_name, '')))
      WHERE 'intern-' || intern.id::text = $1
        AND intern.archived_at IS NULL
        AND manager.active = true
      UNION
      SELECT 'account-' || manager.id::text
      FROM public.workspace_accounts staff
      JOIN public.workspace_accounts manager ON staff.reports_to_account_id = manager.id
      WHERE 'account-' || staff.id::text = $1
        AND manager.active = true
    ) managers
  `, [assignee]);
  result.rows.forEach((row) => managerIds.add(row.manager_id));
  }
  const creator = await client.query(`
    SELECT email, role
    FROM public.ops_users
    WHERE id = $1 AND active = true
  `, [task.creator_user_id]);
  if (["Superadmin", "Admin", "Manager"].includes(creator.rows[0]?.role)) {
    const creatorPerson = await resolveExternalPerson(creator.rows[0].email);
    if (creatorPerson?.external_id) managerIds.add(creatorPerson.external_id);
  }
  return [...managerIds];
}

async function resolveEmailRecipient(externalId) {
  if (!externalId || !peoplePool) return null;
  const match = /^(intern|account)-(\d+)$/.exec(externalId);
  if (!match) return null;
  const [, kind, rawId] = match;
  const result = kind === "intern"
    ? await peoplePool.query(`
        SELECT full_name AS name, email, department
        FROM public.interns
        WHERE id=$1 AND archived_at IS NULL
      `, [Number(rawId)])
    : await peoplePool.query(`
        SELECT coalesce(display_name,email) AS name, email, department
        FROM public.workspace_accounts
        WHERE id=$1 AND active=true
      `, [Number(rawId)]);
  const person = result.rows[0];
  if (!person?.email) return null;
  const account = await appPool.query(`
    SELECT id FROM public.ops_users WHERE lower(email)=lower($1) AND active=true LIMIT 1
  `, [person.email]);
  return { ...person, userId: account.rows[0]?.id || null };
}

async function deliverQueuedEmail(id) {
  if (!id) return { delivered: false, reason: "missing_id" };
  return deliverEmailNotification(appPool, id).catch((error) => {
    console.error("Queued email processing failed:", error instanceof Error ? error.message : "Unknown error");
    return { delivered: false, reason: "processing_failure" };
  });
}

async function isolateEmailQueue(client, operation) {
  const transactional = client !== appPool;
  const savepoint = `email_${crypto.randomUUID().replaceAll("-", "")}`;
  try {
    if (transactional) await client.query(`SAVEPOINT ${savepoint}`);
    const result = await operation();
    if (transactional) await client.query(`RELEASE SAVEPOINT ${savepoint}`);
    return result;
  } catch (error) {
    if (transactional) {
      try {
        await client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
        await client.query(`RELEASE SAVEPOINT ${savepoint}`);
      } catch {}
    }
    console.error("Email event could not be queued:", error instanceof Error ? error.message : "Unknown error");
    return null;
  }
}

async function queueTaskAssigneeEmail(client, task, {
  type,
  subject,
  intro,
  details = [],
  ctaLabel,
  deduplicationKey,
}) {
  return isolateEmailQueue(client, async () => {
    const recipient = await resolveEmailRecipient(task.assignee_external_id);
    if (!recipient) return null;
    const queued = await queueTransactionalEmail(client, {
      type,
      recipient: recipient.email,
      recipientUserId: recipient.userId,
      relatedTaskId: task.id,
      subject,
      intro,
      details,
      ctaLabel,
      ctaUrl: taskUrl(task.id),
      deduplicationKey,
    });
    return queued.id || null;
  });
}

async function queueTaskAssigneeEmails(client, task, buildEmail) {
  const ids = [];
  for (const assigneeId of taskAssigneesFromRow(task)) {
    const input = buildEmail(assigneeId);
    const id = await queueTaskAssigneeEmail(client, {
      ...task,
      assignee_external_id: assigneeId,
    }, input);
    if (id) ids.push(id);
  }
  return ids;
}

async function queueTaskManagerEmails(client, task, buildEmail) {
  return await isolateEmailQueue(client, async () => {
    const ids = [];
    const managerIds = await getTaskManagerIds(client, task);
    for (const managerId of managerIds) {
      const queuedId = await isolateEmailQueue(client, async () => {
        const recipient = await resolveEmailRecipient(managerId);
        if (!recipient) return null;
        const input = buildEmail(recipient, managerId);
        const queued = await queueTransactionalEmail(client, {
          ...input,
          recipient: recipient.email,
          recipientUserId: recipient.userId,
          relatedTaskId: task.id,
          ctaUrl: taskUrl(task.id),
        });
        return queued.id || null;
      });
      if (queuedId) ids.push(queuedId);
    }
    return ids;
  }) || [];
}

async function notifyTaskManagers(client, task, title, body) {
  const managerIds = await getTaskManagerIds(client, task);
  if (!managerIds.length) return;
  await client.query("SELECT pg_advisory_xact_lock(hashtext('workspace_state:notices'))");
  const current = await client.query("SELECT state_value FROM workspace_state WHERE state_key = 'notices' FOR UPDATE");
  const notices = Array.isArray(current.rows[0]?.state_value) ? current.rows[0].state_value : [];
  const time = new Date().toISOString();
  for (const managerId of managerIds) {
    notices.unshift({
      id: crypto.randomUUID(),
      userId: managerId,
      title,
      body,
      read: false,
      time,
    });
  }
  await client.query(`
    INSERT INTO workspace_state (state_key, state_value, updated_by)
    VALUES ('notices', $1::jsonb, $2)
    ON CONFLICT (state_key) DO UPDATE
    SET state_value = EXCLUDED.state_value, updated_by = EXCLUDED.updated_by, updated_at = now()
  `, [JSON.stringify(notices), task.creator_user_id]);
}

async function notifyTaskAssignee(client, task, identity, title, body) {
  const assignees = taskAssigneesFromRow(task).filter((id) => id !== identity.externalId);
  if (!assignees.length) return;
  await client.query("SELECT pg_advisory_xact_lock(hashtext('workspace_state:notices'))");
  const current = await client.query("SELECT state_value FROM workspace_state WHERE state_key = 'notices' FOR UPDATE");
  const notices = Array.isArray(current.rows[0]?.state_value) ? current.rows[0].state_value : [];
  const time = new Date().toISOString();
  for (const assigneeId of assignees) {
    notices.unshift({
      id: crypto.randomUUID(),
      userId: assigneeId,
      title,
      body,
      read: false,
      time,
    });
  }
  await client.query(`
    INSERT INTO workspace_state (state_key, state_value, updated_by)
    VALUES ('notices', $1::jsonb, $2)
    ON CONFLICT (state_key) DO UPDATE
    SET state_value = EXCLUDED.state_value, updated_by = EXCLUDED.updated_by, updated_at = now()
  `, [JSON.stringify(notices), identity.userId]);
}

const dateOnly = (value) => value instanceof Date ? value.toISOString().slice(0, 10) : String(value || "").slice(0, 10);
const johannesburgDate = (value = new Date()) => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Africa/Johannesburg",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(value);
const currentWeekBounds = () => {
  const today = johannesburgDate();
  const current = new Date(`${today}T12:00:00Z`);
  const daysSinceMonday = (current.getUTCDay() + 6) % 7;
  const monday = new Date(current);
  monday.setUTCDate(current.getUTCDate() - daysSinceMonday);
  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + 6);
  return {
    start: monday.toISOString().slice(0, 10),
    end: sunday.toISOString().slice(0, 10),
  };
};
const isCurrentWeekTask = (row) => {
  const taskDate = dateOnly(row.start_date || row.created_at);
  const { start, end } = currentWeekBounds();
  return Boolean(taskDate && taskDate >= start && taskDate <= end);
};
const mapTask = (row) => ({
  id: row.id,
  code: `OLX-${String(row.task_number).padStart(4, "0")}`,
  title: row.title,
  description: row.description,
  project: row.project,
  githubUrl: row.github_url || undefined,
  department: row.department,
  departmentIds: taskDepartmentsFromRow(row),
  createdBy: row.creator_external_id,
  creatorName: row.creator_name,
  assignee: row.assignee_external_id || undefined,
  assigneeIds: taskAssigneesFromRow(row),
  taskLeadId: row.task_lead_id || undefined,
  startDate: dateOnly(row.start_date) || undefined,
  deliverables: row.deliverables || undefined,
  priority: row.priority,
  status: row.status,
  due: dateOnly(row.due_date),
  createdDate: row.created_at,
  submittedAt: row.submitted_at,
  completedAt: row.completed_at,
  weeklyCommitment: isCurrentWeekTask(row),
  blockerReason: row.blocker_reason,
  checklist: row.checklist || [],
  updates: row.updates || [],
  evidence: row.evidence || [],
  activityLog: row.activity_log || [],
  criteria: [],
});

const taskSelect = `
  SELECT t.*, creator.display_name AS creator_name,
    coalesce((SELECT jsonb_agg(td.department_id ORDER BY td.department_id) FROM public.task_departments td WHERE td.task_id=t.id), '[]'::jsonb) AS department_ids,
    coalesce((SELECT jsonb_agg(ta.assignee_external_id ORDER BY ta.created_at) FROM public.task_assignees ta WHERE ta.task_id=t.id), '[]'::jsonb) AS assignee_external_ids,
    (SELECT ta.assignee_external_id FROM public.task_assignees ta WHERE ta.task_id=t.id AND ta.assignment_role='lead' LIMIT 1) AS task_lead_id,
    coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', c.id, 'text', c.text, 'completed', c.completed, 'completedAt', c.completed_at, 'createdAt', c.created_at
    ) ORDER BY c.created_at) FROM public.task_checklist_items c WHERE c.task_id = t.id), '[]'::jsonb) AS checklist,
    coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', u.id, 'authorId', u.author_user_id, 'authorName', u.author_name, 'authorRole', u.author_role,
      'type', u.update_type, 'message', u.message, 'linkUrl', u.link_url, 'createdAt', u.created_at
    ) ORDER BY u.created_at) FROM public.task_updates u WHERE u.task_id = t.id), '[]'::jsonb) AS updates,
    coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', e.id, 'label', e.label, 'url', e.url, 'createdAt', e.created_at
    ) ORDER BY e.created_at) FROM public.task_evidence e WHERE e.task_id = t.id), '[]'::jsonb) AS evidence,
    coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', a.id, 'actorName', a.actor_name, 'action', a.action, 'metadata', a.metadata, 'createdAt', a.created_at
    ) ORDER BY a.created_at DESC) FROM public.task_activity a WHERE a.task_id = t.id), '[]'::jsonb) AS activity_log
  FROM public.tasks t
  JOIN public.ops_users creator ON creator.id = t.creator_user_id
`;

app.get("/api/tasks", requireAuth, requireAccount, async (request, response) => {
  try {
    const identity = await getTaskContext(request);
    const result = await appPool.query(`${taskSelect} ORDER BY t.created_at DESC`);
    return response.json({ tasks: result.rows.filter((task) => canViewTask(task, identity)).map(mapTask) });
  } catch (error) {
    console.error("Task query failed:", error instanceof Error ? error.message : "Unknown error");
    return response.status(503).json({ error: "Unable to load tasks." });
  }
});

app.delete("/api/tasks/:id", requireAuth, requireAccount, async (request, response) => {
  const identity = await getTaskContext(request);
  const task = await loadTask(request.params.id, identity);
  if (!task) return response.status(404).json({ error: "Task not found." });
  const administrator = ["Superadmin", "Admin"].includes(identity.role);
  const managerOwner = identity.role === "Manager" && task.creator_user_id === identity.userId;
  if (!administrator && !managerOwner) {
    return response.status(403).json({ error: "Managers can only delete tasks they created." });
  }
  try {
    const deleted = await appPool.query("DELETE FROM public.tasks WHERE id=$1 RETURNING id", [task.id]);
    if (!deleted.rowCount) return response.status(404).json({ error: "Task not found." });
    return response.status(204).end();
  } catch (error) {
    console.error("Task deletion failed:", error instanceof Error ? error.message : "Unknown error");
    return response.status(503).json({ error: "Could not delete this task." });
  }
});

app.post("/api/tasks", requireAuth, requireAccount, async (request, response) => {
  const identity = await getTaskContext(request);
  if (!["Superadmin", "Admin", "Manager"].includes(identity.role)) return response.status(403).json({ error: "Forbidden" });
  const title = String(request.body.title || "").trim().slice(0, 200);
  const description = String(request.body.description || "").trim().slice(0, 5000);
  const project = String(request.body.project || "").trim().slice(0, 200);
  const githubUrl = String(request.body.githubUrl || "").trim().slice(0, 1000);
  const priority = String(request.body.priority || "");
  const dueDate = String(request.body.due || "");
  const requestedDepartments = Array.isArray(request.body.departmentIds) ? request.body.departmentIds : [request.body.department];
  const departmentIds = [...new Set(requestedDepartments.map((value) => validateDepartment(value, { allowUnassigned: false })).filter(Boolean))];
  const department = departmentIds[0];
  const requestedAssignees = Array.isArray(request.body.assigneeIds) ? request.body.assigneeIds : [request.body.assignee];
  const assigneeIds = [...new Set(requestedAssignees.map((value) => String(value || "").trim()).filter(Boolean))];
  const assignee = assigneeIds[0] || null;
  const taskLeadId = String(request.body.taskLeadId || "").trim() || null;
  const startDate = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Johannesburg" });
  const deliverables = String(request.body.deliverables || "").trim().slice(0, 5000) || null;
  const checklist = Array.isArray(request.body.checklist)
    ? request.body.checklist.map((item) => String(item?.text || item || "").trim().slice(0, 200)).filter(Boolean).slice(0, 50)
    : [];
  if (!title || !project) return response.status(400).json({ error: "Task name and project are required." });
  if (!/^https:\/\/(www\.)?github\.com\/.+/i.test(githubUrl)) return response.status(400).json({ error: "A valid GitHub link is required." });
  if (!dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return response.status(400).json({ error: "Due date is required." });
  if (dueDate < new Date().toISOString().slice(0, 10)) return response.status(400).json({ error: "Due date cannot be in the past." });
  if (!taskPriorities.includes(priority) || !departmentIds.length) return response.status(400).json({ error: "Choose a valid priority and department." });
  if (identity.role === "Manager" && !departmentInList(departmentIds, identity.department)) {
    return response.status(403).json({ error: "Managers must include their own department on a task." });
  }
  if ((await Promise.all(assigneeIds.map((id) => isAssignablePerson(id)))).some((valid) => !valid)) return response.status(400).json({ error: "Choose active assignees." });
  if ((await Promise.all(assigneeIds.map((id) => assigneeBelongsToDepartments(id, departmentIds, identity)))).some((valid) => !valid)) {
    return response.status(400).json({ error: "Every assignee must belong to a participating department." });
  }
  if (taskLeadId && !assigneeIds.includes(taskLeadId)) return response.status(400).json({ error: "The Task Lead must be one of the assignees." });
  const client = await appPool.connect();
  const emailIds = [];
  try {
    await client.query("BEGIN");
    const result = await client.query(`
      INSERT INTO public.tasks
        (title, description, project, github_url, department, creator_user_id, creator_external_id, assignee_external_id, priority, due_date, start_date, deliverables)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      RETURNING *
    `, [title, description, project, githubUrl, department, identity.userId, identity.externalId, assignee, priority, dueDate, startDate, deliverables]);
    await client.query("INSERT INTO public.task_departments (task_id, department_id) SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING", [result.rows[0].id, departmentIds]);
    if (assigneeIds.length) await client.query("INSERT INTO public.task_assignees (task_id, assignee_external_id, assignment_role) SELECT $1, unnest($2::text[]), 'assignee' ON CONFLICT DO NOTHING", [result.rows[0].id, assigneeIds]);
    if (taskLeadId) await client.query("INSERT INTO public.task_assignees (task_id, assignee_external_id, assignment_role) VALUES ($1,$2,'lead') ON CONFLICT (task_id, assignee_external_id) DO UPDATE SET assignment_role='lead'", [result.rows[0].id, taskLeadId]);
    for (const text of checklist) await client.query("INSERT INTO public.task_checklist_items (task_id, text) VALUES ($1,$2)", [result.rows[0].id, text]);
    const createdTask = { ...result.rows[0], department_ids: departmentIds, assignee_external_ids: assigneeIds, task_lead_id: taskLeadId };
    await recordTaskActivity(client, result.rows[0].id, identity, "Task created", { assigneeIds, departmentIds, priority, dueDate });
    for (const assignedId of assigneeIds) {
      await notifyTaskAssignee(client, { ...createdTask, assignee_external_ids: [assignedId], assignee_external_id: assignedId }, identity, "New task assigned", `${identity.name} assigned you “${title}” in ${project}.`);
      const queued = await queueTaskAssigneeEmail(client, { ...createdTask, assignee_external_id: assignedId }, {
        type: "task.assigned",
        subject: `New task assigned: ${title}`,
        intro: `I've just given you a new task on ${project}: "${title}".\n\nHave a read through the brief below, and tell me early if anything is unclear or looks like it might slip.`,
        signedBy: identity.name,
        details: [
          { label: "Task", value: title },
          { label: "Project", value: project },
          { label: "Departments", value: departmentIds.join(", ") },
          { label: "Priority", value: priority },
          { label: "Due date", value: dueDate },
          { label: "Brief", value: description },
        ],
        ctaLabel: "Open task",
         deduplicationKey: `task-assigned:${result.rows[0].id}:${assignedId}`,
      });
      if (queued) emailIds.push(queued);
    }
    await client.query("COMMIT");
    await Promise.all(emailIds.map(deliverQueuedEmail));
    return response.status(201).json({ task: mapTask({ ...createdTask, creator_name: identity.name }) });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Task creation failed:", error instanceof Error ? error.message : "Unknown error");
    return response.status(503).json({ error: "Unable to assign task. Please try again." });
  } finally {
    client.release();
  }
});

app.patch("/api/tasks/:id", requireAuth, requireAccount, async (request, response) => {
  const identity = await getTaskContext(request);
  const task = await loadTask(request.params.id, identity);
  if (!task) return response.status(404).json({ error: "Task not found." });
  const nextStatus = request.body.status ? String(request.body.status) : null;
  const feedback = String(request.body.feedback || "").trim().slice(0, 3000);
  if (["Changes Requested", "Completed"].includes(nextStatus) && !feedback) {
    return response.status(400).json({ error: "Written review feedback is required before making this decision." });
  }
  const reviewerAction = nextStatus && ["Changes Requested", "Completed", "Cancelled"].includes(nextStatus);
  if (nextStatus && (!taskStatuses.includes(nextStatus) || !(taskTransitions[task.status] || []).includes(nextStatus))) {
    return response.status(409).json({ error: `This task cannot move from ${task.status} to ${nextStatus}.` });
  }
  if (nextStatus === "Submitted for Review") {
    return response.status(400).json({ error: "Use Submit for review and include a submission summary." });
  }
  if (nextStatus && (reviewerAction ? !canReviewTask(task, identity) : !canWorkTask(task, identity))) {
    return response.status(403).json({ error: "You are not allowed to update this task." });
  }
  const metadataRequested = ["assignee", "assigneeIds", "due", "priority", "project", "department", "departmentIds", "taskLeadId", "startDate", "deliverables"].some((key) => Object.hasOwn(request.body, key));
  if (metadataRequested && !["Superadmin", "Admin", "Manager"].includes(identity.role)) {
    return response.status(403).json({ error: "Only managers and administrators can change task assignment and metadata." });
  }
  if (metadataRequested && identity.role === "Manager" && task.creator_user_id !== identity.userId) {
    return response.status(403).json({ error: "Managers can only change collaboration settings on tasks they created." });
  }
  const priority = metadataRequested && request.body.priority ? String(request.body.priority) : task.priority;
  const dueDate = metadataRequested && request.body.due ? String(request.body.due) : dateOnly(task.due_date);
  const project = metadataRequested && request.body.project ? String(request.body.project).trim().slice(0, 200) : task.project;
  const departmentIds = metadataRequested && Array.isArray(request.body.departmentIds)
    ? [...new Set(request.body.departmentIds.map((value) => validateDepartment(value, { allowUnassigned: false })).filter(Boolean))]
    : metadataRequested && request.body.department ? [validateDepartment(request.body.department, { allowUnassigned: false })].filter(Boolean) : (task.department_ids || [task.department]);
  const department = departmentIds[0];
  const assigneeIds = metadataRequested && Array.isArray(request.body.assigneeIds)
    ? [...new Set(request.body.assigneeIds.map((value) => String(value || "").trim()).filter(Boolean))]
    : metadataRequested && Object.hasOwn(request.body, "assignee") ? [String(request.body.assignee || "")].filter(Boolean) : taskAssigneesFromRow(task);
  const assignee = assigneeIds[0] || null;
  const taskLeadId = metadataRequested && Object.hasOwn(request.body, "taskLeadId") ? String(request.body.taskLeadId || "") || null : task.task_lead_id;
  const startDate = metadataRequested && Object.hasOwn(request.body, "startDate") ? String(request.body.startDate || "") || null : dateOnly(task.start_date);
  const deliverables = metadataRequested && Object.hasOwn(request.body, "deliverables") ? String(request.body.deliverables || "").trim().slice(0, 5000) || null : task.deliverables;
  if (metadataRequested && (!taskPriorities.includes(priority) || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || !project || !departmentIds.length)) {
    return response.status(400).json({ error: "Choose valid task metadata and a due date." });
  }
  if (metadataRequested && (await Promise.all(assigneeIds.map((id) => isAssignablePerson(id)))).some((valid) => !valid)) {
    return response.status(400).json({ error: "Choose active assignees." });
  }
  if (metadataRequested && (await Promise.all(assigneeIds.map((id) => assigneeBelongsToDepartments(id, departmentIds, identity)))).some((valid) => !valid)) {
    return response.status(400).json({ error: "Every assignee must belong to a participating department." });
  }
  if (metadataRequested && identity.role === "Manager" && !departmentInList(departmentIds, identity.department)) {
    return response.status(403).json({ error: "Managers must include their own department on a task." });
  }
  if (taskLeadId && !assigneeIds.includes(taskLeadId)) {
    return response.status(400).json({ error: "The Task Lead must be one of the assignees." });
  }
  const blockerReason = nextStatus === "Blocked" ? String(request.body.blockerReason || "").trim().slice(0, 1000) : task.blocker_reason;
  if (nextStatus === "Blocked" && !blockerReason) return response.status(400).json({ error: "Describe what is blocking the task." });
  const client = await appPool.connect();
  const emailIds = [];
  try {
    await client.query("BEGIN");
    const locked = await client.query(`${taskSelect} WHERE t.id = $1 FOR UPDATE`, [task.id]);
    const lockedTask = locked.rows[0];
    if (!lockedTask) {
      await client.query("ROLLBACK");
      return response.status(404).json({ error: "Task not found." });
    }
    if (nextStatus && (!taskStatuses.includes(nextStatus) || !(taskTransitions[lockedTask.status] || []).includes(nextStatus))) {
      await client.query("ROLLBACK");
      return response.status(409).json({ error: `This task cannot move from ${lockedTask.status} to ${nextStatus}.` });
    }
    if (nextStatus && (reviewerAction ? !canReviewTask(lockedTask, identity) : !canWorkTask(lockedTask, identity))) {
      await client.query("ROLLBACK");
      return response.status(403).json({ error: "You are not allowed to update this task." });
    }
    const result = await client.query(`
      UPDATE public.tasks SET
        status = coalesce($1, status),
        blocker_reason = CASE WHEN $1 = 'Blocked' THEN $2 WHEN $1 = 'In Progress' THEN NULL ELSE blocker_reason END,
        submitted_at = CASE WHEN $1 = 'Submitted for Review' THEN now() ELSE submitted_at END,
        completed_at = CASE WHEN $1 = 'Completed' THEN now() ELSE completed_at END,
        assignee_external_id = $4,
        priority = $5,
        due_date = $6,
        start_date = $9,
        deliverables = $10,
        project = $7,
        department = $8,
        updated_at = now()
      WHERE id = $3 RETURNING *
    `, [nextStatus, blockerReason, task.id, assignee, priority, dueDate, project, department, startDate, deliverables]);
    if (metadataRequested) {
      await client.query("DELETE FROM public.task_departments WHERE task_id=$1", [task.id]);
      await client.query("INSERT INTO public.task_departments (task_id, department_id) SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING", [task.id, departmentIds]);
      await client.query("DELETE FROM public.task_assignees WHERE task_id=$1", [task.id]);
      if (assigneeIds.length) await client.query("INSERT INTO public.task_assignees (task_id, assignee_external_id, assignment_role) SELECT $1, unnest($2::text[]), 'assignee'", [task.id, assigneeIds]);
      if (taskLeadId) await client.query(`
        INSERT INTO public.task_assignees (task_id, assignee_external_id, assignment_role)
        VALUES ($1,$2,'lead')
        ON CONFLICT (task_id, assignee_external_id) DO UPDATE SET assignment_role='lead'
      `, [task.id, taskLeadId]);
    }
    if (nextStatus) {
      await recordTaskActivity(client, task.id, identity, `Status changed to ${nextStatus}`, { from: lockedTask.status, to: nextStatus });
      if (["Changes Requested", "Completed"].includes(nextStatus)) {
        await client.query(`
          INSERT INTO public.task_updates (task_id, author_user_id, author_name, author_role, update_type, message)
          VALUES ($1,$2,$3,$4,'Review feedback',$5)
        `, [task.id, identity.userId, identity.name, identity.role, feedback]);
        await notifyTaskAssignee(
          client,
          lockedTask,
          identity,
          nextStatus === "Completed" ? "Work reviewed and approved" : "Changes requested",
          `${identity.name} reviewed “${lockedTask.title}”: ${feedback}`,
        );
        const reviewEmailIds = await queueTaskAssigneeEmails(client, lockedTask, (assigneeId) => ({
          type: nextStatus === "Completed" ? "task.approved" : "task.changes_requested",
          subject: `${nextStatus === "Completed" ? "Task approved" : "Changes requested"}: ${lockedTask.title}`,
          intro: nextStatus === "Completed"
            ? `I've gone through your work on "${lockedTask.title}" and approved it. Thanks for seeing it through.`
            : `I've gone through your work on "${lockedTask.title}". It's close, but there are a few changes I need before I can approve it. My notes are below.`,
          signedBy: identity.name,
          details: [
            { label: "Task", value: lockedTask.title },
            { label: "Project", value: lockedTask.project },
            { label: "Reviewer", value: identity.name },
            { label: "Feedback", value: feedback },
            { label: "Date", value: new Date().toLocaleDateString("en-ZA") },
          ],
          ctaLabel: nextStatus === "Completed" ? "View task" : "View feedback",
          deduplicationKey: `${nextStatus === "Completed" ? "task-approved" : "task-changes"}:${task.id}:${assigneeId}:${lockedTask.updated_at?.toISOString?.() || Date.now()}`,
        }));
        emailIds.push(...reviewEmailIds);
      }
    }
    if (metadataRequested) {
      const previousAssigneeIds = taskAssigneesFromRow(lockedTask);
      const assignmentEventId = await recordTaskActivity(client, task.id, identity, "Task assignment or metadata changed", { assigneeIds, addedAssigneeIds: assigneeIds.filter(id => !previousAssigneeIds.includes(id)), departmentIds, priority, dueDate, project });
      for (const assignedId of assigneeIds.filter((id) => !previousAssigneeIds.includes(id))) {
        const assignmentEmailId = await queueTaskAssigneeEmail(client, { ...lockedTask, assignee_external_id: assignedId }, {
          type: "task.assigned",
          subject: `New task assigned: ${lockedTask.title}`,
          intro: `I've passed "${lockedTask.title}" to you. Here's what you need to get started.`,
          signedBy: identity.name,
          details: [
            { label: "Task", value: lockedTask.title },
            { label: "Project", value: project },
            { label: "Departments", value: departmentIds.join(", ") },
            { label: "Priority", value: priority },
            { label: "Due date", value: dueDate },
          ],
          ctaLabel: "Open task",
          deduplicationKey: `task-assigned:${task.id}:${assignedId}:${assignmentEventId}`,
        });
        if (assignmentEmailId) emailIds.push(assignmentEmailId);
      }
    }
    const updatedTask = await client.query(`${taskSelect} WHERE t.id = $1`, [task.id]);
    await client.query("COMMIT");
    await Promise.all(emailIds.map(deliverQueuedEmail));
    return response.json({ task: mapTask({ ...updatedTask.rows[0], creator_name: task.creator_name }) });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Task update failed:", error instanceof Error ? error.message : "Unknown error");
    return response.status(503).json({ error: "Could not update this task." });
  } finally {
    client.release();
  }
});

app.post("/api/tasks/:id/checklist", requireAuth, requireAccount, async (request, response) => {
  const identity = await getTaskContext(request);
  const task = await loadTask(request.params.id, identity);
  if (!task || (!canWorkTask(task, identity) && !canReviewTask(task, identity))) return response.status(403).json({ error: "Forbidden" });
  const text = String(request.body.text || "").trim().slice(0, 300);
  if (!text) return response.status(400).json({ error: "Checklist text is required." });
  const client = await appPool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query("INSERT INTO public.task_checklist_items (task_id, text) VALUES ($1,$2) RETURNING *", [task.id, text]);
    await recordTaskActivity(client, task.id, identity, "Checklist item added", { text });
    await notifyTaskAssignee(client, task, identity, "Checklist updated", `${identity.name} added “${text}” to ${task.title}.`);
    await client.query("COMMIT");
    return response.status(201).json({ item: result.rows[0] });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Checklist item creation failed:", error instanceof Error ? error.message : "Unknown error");
    return response.status(503).json({ error: "Could not add the checklist item." });
  } finally {
    client.release();
  }
});

app.patch("/api/tasks/:taskId/checklist/:itemId", requireAuth, requireAccount, async (request, response) => {
  const identity = await getTaskContext(request);
  const task = await loadTask(request.params.taskId, identity);
  if (!task || !canWorkTask(task, identity)) return response.status(403).json({ error: "Only the assignee can update checklist progress." });
  const completed = Boolean(request.body.completed);
  const comment = String(request.body.comment || "").trim().slice(0, 1000);
  if (completed && !comment) return response.status(400).json({ error: "Add a short progress note before completing this item." });
  const client = await appPool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(`
      UPDATE public.task_checklist_items SET completed=$1, completed_at=CASE WHEN $1 THEN now() ELSE NULL END
      WHERE id=$2 AND task_id=$3 RETURNING *
    `, [completed, request.params.itemId, task.id]);
    if (!result.rowCount) {
      await client.query("ROLLBACK");
      return response.status(404).json({ error: "Checklist item not found." });
    }
    if (completed) {
      await client.query(`
        INSERT INTO public.task_updates (task_id, author_user_id, author_name, author_role, update_type, message)
        VALUES ($1,$2,$3,$4,'Progress update',$5)
      `, [task.id, identity.userId, identity.name, identity.role, `Completed “${result.rows[0].text}” — ${comment}`]);
    }
    await recordTaskActivity(client, task.id, identity, completed ? "Checklist item completed" : "Checklist item reopened", completed ? { comment } : {});
    await client.query("COMMIT");
    return response.json({ item: result.rows[0] });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Checklist update failed:", error instanceof Error ? error.message : "Unknown error");
    return response.status(503).json({ error: "Could not update checklist progress." });
  } finally {
    client.release();
  }
});

app.post("/api/tasks/:id/updates", requireAuth, requireAccount, async (request, response) => {
  const identity = await getTaskContext(request);
  const task = await loadTask(request.params.id, identity);
  if (!task || (!canWorkTask(task, identity) && !canReviewTask(task, identity))) return response.status(403).json({ error: "Forbidden" });
  const type = String(request.body.type || "General comment");
  const message = String(request.body.message || "").trim().slice(0, 3000);
  const linkUrl = String(request.body.linkUrl || "").trim().slice(0, 2000) || null;
  if (!message) return response.status(400).json({ error: "Write an update before posting." });
  if (linkUrl && !/^https?:\/\/\S+$/i.test(linkUrl)) return response.status(400).json({ error: "Enter a valid supporting URL." });
  if (type !== "General comment" && !(type === "Progress update" && canWorkTask(task, identity))) {
    return response.status(403).json({ error: "This update type is reserved for the task workflow." });
  }
  if (type === "Progress update" && !["In Progress", "Changes Requested"].includes(task.status)) {
    return response.status(409).json({ error: "Start or continue the task before posting progress." });
  }
  const client = await appPool.connect();
  const emailIds = [];
  try {
    await client.query("BEGIN");
    const result = await client.query(`
      INSERT INTO public.task_updates (task_id, author_user_id, author_name, author_role, update_type, message, link_url)
      VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *
    `, [task.id, identity.userId, identity.name, identity.role, type, message, linkUrl]);
    await recordTaskActivity(client, task.id, identity, `${type} added`);
    await notifyTaskAssignee(client, task, identity, "New task comment", `${identity.name} commented on “${task.title}”: ${message}`);
    if (type === "Progress update") {
      emailIds.push(...await queueTaskManagerEmails(client, task, (_recipient, managerId) => ({
        type: "task.progress_updated",
        subject: `Progress update: ${task.title}`,
        intro: `I've just posted an update on "${task.title}" so you know where things stand.`,
        signedBy: identity.name,
        details: [
          { label: "Intern", value: identity.name },
          { label: "Task", value: task.title },
          { label: "Update", value: message },
          { label: "Posted", value: new Date().toLocaleString("en-ZA") },
        ],
        ctaLabel: "View task",
        deduplicationKey: `task-progress:${task.id}:${result.rows[0].id}:${managerId}`,
      })));
    }
    await client.query("COMMIT");
    await Promise.all(emailIds.map(deliverQueuedEmail));
    return response.status(201).json({ update: result.rows[0] });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Task comment failed:", error instanceof Error ? error.message : "Unknown error");
    return response.status(503).json({ error: "Could not post this task comment." });
  } finally {
    client.release();
  }
});

app.post("/api/tasks/:id/feedback/:feedbackId/responses", requireAuth, requireAccount, async (request, response) => {
  const identity = await getTaskContext(request);
  const task = await loadTask(request.params.id, identity);
  if (!task) return response.status(404).json({ error: "Task not found." });
  if (!canWorkTask(task, identity)) {
    return response.status(403).json({ error: "Only an assigned task member can respond to feedback." });
  }

  const client = await appPool.connect();
  try {
    const result = await persistFeedbackResponse({
      client,
      task,
      feedbackId: request.params.feedbackId,
      status: request.body?.status,
      message: request.body?.message,
      identity,
      assigneeIds: taskAssigneesFromRow(task),
      notifyTaskManagers,
    });
    return response.status(201).json(result);
  } catch (error) {
    if (error instanceof FeedbackResponseError) {
      return response.status(error.statusCode).json({ error: error.message });
    }
    console.error("Feedback response failed:", error instanceof Error ? error.message : "Unknown error");
    return response.status(503).json({ error: "Could not record this feedback response." });
  } finally {
    client.release();
  }
});

app.post("/api/tasks/:id/help", requireAuth, requireAccount, async (request, response) => {
  const identity = await getTaskContext(request);
  const task = await loadTask(request.params.id, identity);
  if (!task || !canWorkTask(task, identity)) return response.status(403).json({ error: "Only the assignee can request help." });
  if (!["Not Started", "In Progress", "Changes Requested"].includes(task.status)) {
    return response.status(409).json({ error: "Help requests are unavailable while this task is under review or closed." });
  }
  const categories = [
    "Requirements unclear",
    "Technical blocker",
    "Missing access or permissions",
    "Waiting on someone",
    "Deadline issue",
    "Other",
  ];
  const category = String(request.body.category || "");
  const explanation = String(request.body.explanation || "").trim().slice(0, 1000);
  if (!categories.includes(category) || !explanation) {
    return response.status(400).json({ error: "Choose what you need help with and add a short explanation." });
  }
  const client = await appPool.connect();
  const emailIds = [];
  try {
    await client.query("BEGIN");
    const helpResult = await client.query(`
      INSERT INTO public.task_updates (task_id, author_user_id, author_name, author_role, update_type, message)
      VALUES ($1,$2,$3,$4,'Help requested',$5)
      RETURNING id
    `, [task.id, identity.userId, identity.name, identity.role, `${category}: ${explanation}`]);
    await recordTaskActivity(client, task.id, identity, "Help requested", { category, explanation });
    await notifyTaskManagers(client, task, "Help requested", `${identity.name} requested help with ${task.title}: ${category}.`);
    emailIds.push(...await queueTaskManagerEmails(client, task, (_recipient, managerId) => ({
      type: "task.help_requested",
      subject: `Help requested: ${identity.name} — ${task.title}`,
      intro: `I'm stuck on "${task.title}" and could use your help. I've explained the problem below.`,
      signedBy: identity.name,
      closing: "A quick reply in Ops would help me keep moving.",
      details: [
        { label: "Intern", value: identity.name },
        { label: "Project", value: task.project },
        { label: "Task", value: task.title },
        { label: "Category", value: category },
        { label: "Explanation", value: explanation },
        { label: "Requested", value: new Date().toLocaleString("en-ZA") },
      ],
      ctaLabel: "Open task",
      deduplicationKey: `task-help:${task.id}:${helpResult.rows[0].id}:${managerId}`,
    })));
    await client.query("COMMIT");
    await Promise.all(emailIds.map(deliverQueuedEmail));
    return response.status(201).json({ ok: true });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Help request failed:", error instanceof Error ? error.message : "Unknown error");
    return response.status(503).json({ error: "Could not send this help request." });
  } finally {
    client.release();
  }
});

app.post("/api/tasks/:id/evidence", requireAuth, requireAccount, async (request, response) => {
  const identity = await getTaskContext(request);
  const task = await loadTask(request.params.id, identity);
  if (!task || !canWorkTask(task, identity)) return response.status(403).json({ error: "Only the assignee can add evidence." });
  if (task.status !== "In Progress") return response.status(409).json({ error: "Continue the task before adding evidence." });
  const label = String(request.body.label || "").trim().slice(0, 120);
  const url = String(request.body.url || "").trim().slice(0, 2000);
  if (!label || (!/^https?:\/\/\S+$/i.test(url) && !/^\/api\/assets\/[0-9a-f-]+$/i.test(url))) {
    return response.status(400).json({ error: "Add a label and valid evidence URL." });
  }
  const result = await appPool.query(`
    INSERT INTO public.task_evidence (task_id, submitted_by, label, url) VALUES ($1,$2,$3,$4) RETURNING *
  `, [task.id, identity.userId, label, url]);
  await recordTaskActivity(appPool, task.id, identity, "Evidence added", { label, url });
  return response.status(201).json({ evidence: result.rows[0] });
});

app.post("/api/tasks/:id/submit", requireAuth, requireAccount, async (request, response) => {
  const identity = await getTaskContext(request);
  const summary = String(request.body.summary || "").trim().slice(0, 3000);
  if (!summary) return response.status(400).json({ error: "Submission summary is required." });
  const client = await appPool.connect();
  const emailIds = [];
  try {
    await client.query("BEGIN");
    const locked = await client.query(`${taskSelect} WHERE t.id = $1 FOR UPDATE`, [request.params.id]);
    const task = locked.rows[0];
    if (!task || !canWorkTask(task, identity)) {
      await client.query("ROLLBACK");
      return response.status(403).json({ error: "Only the assignee can submit this task." });
    }
    if (task.status !== "In Progress") {
      await client.query("ROLLBACK");
      return response.status(409).json({ error: task.status === "Submitted for Review" ? "This task is already awaiting review." : "Start or continue the task before submitting it." });
    }
    const priorSubmissions = await client.query(`
      SELECT count(*)::int AS count
      FROM public.task_updates
      WHERE task_id = $1 AND update_type IN ('Submission', 'Resubmission')
    `, [task.id]);
    const resubmission = priorSubmissions.rows[0].count > 0;
    const submissionResult = await client.query(`
      INSERT INTO public.task_updates (task_id, author_user_id, author_name, author_role, update_type, message)
      VALUES ($1,$2,$3,$4,$5,$6)
      RETURNING id
    `, [task.id, identity.userId, identity.name, identity.role, resubmission ? "Resubmission" : "Submission", summary]);
    await client.query("UPDATE public.tasks SET status='Submitted for Review', submitted_at=now(), updated_at=now() WHERE id=$1", [task.id]);
    await recordTaskActivity(client, task.id, identity, resubmission ? "Task resubmitted for review" : "Task submitted for review");
    await notifyTaskManagers(client, task, resubmission ? "Work resubmitted for review" : "Work submitted for review", `${identity.name} ${resubmission ? "resubmitted" : "submitted"} ${task.title} for review.`);
    const evidence = await client.query("SELECT url FROM public.task_evidence WHERE task_id=$1 ORDER BY created_at DESC LIMIT 1", [task.id]);
    emailIds.push(...await queueTaskManagerEmails(client, task, (_recipient, managerId) => ({
      type: "task.submitted",
      subject: `Work ready for review: ${task.title}`,
      intro: resubmission
        ? `I've made the changes to "${task.title}" and sent it back for another look.`
        : `I've finished "${task.title}" and it's ready for you to review.`,
      signedBy: identity.name,
      closing: "Keen to hear what you think.",
      details: [
        { label: "Intern", value: identity.name },
        { label: "Project", value: task.project },
        { label: "Task", value: task.title },
        { label: "Summary", value: summary },
        { label: "Evidence", value: evidence.rows[0]?.url },
        { label: "Submitted", value: new Date().toLocaleString("en-ZA") },
      ],
      ctaLabel: "Review work",
      deduplicationKey: `task-submitted:${task.id}:${submissionResult.rows[0].id}:${managerId}`,
    })));
    await client.query("COMMIT");
    await Promise.all(emailIds.map(deliverQueuedEmail));
    return response.json({ ok: true });
  } catch (error) {
    await client.query("ROLLBACK");
    return response.status(503).json({ error: "Could not submit this task." });
  } finally {
    client.release();
  }
});

app.get("/api/email-notifications", requireAuth, requireAccount, async (request, response) => {
  if (request.appAccount.app_role !== "Superadmin") return response.status(403).json({ error: "Forbidden" });
  const limit = Math.min(100, Math.max(1, Number(request.query.limit) || 50));
  const result = await appPool.query(`
    SELECT id, type, recipient_email AS "recipientEmail", recipient_user_id AS "recipientUserId",
           related_task_id AS "relatedTaskId", related_internship_id AS "relatedInternshipId",
           subject, provider, provider_message_id AS "providerMessageId", status,
           failure_reason AS "failureReason", retry_count AS "retryCount",
           created_at AS "createdAt", sent_at AS "sentAt", updated_at AS "updatedAt"
    FROM public.email_notifications
    ORDER BY created_at DESC
    LIMIT $1
  `, [limit]);
  return response.json({ notifications: result.rows });
});

app.get("/api/email-notifications/health", requireAuth, requireAccount, async (request, response) => {
  if (request.appAccount.app_role !== "Superadmin") return response.status(403).json({ error: "Forbidden" });
  try {
    const result = await appPool.query(`
      SELECT
        count(*)::int AS total,
        count(*) FILTER (WHERE status IN ('PENDING','PROCESSING'))::int AS pending,
        count(*) FILTER (WHERE status IN ('FAILED','BOUNCED','COMPLAINED'))::int AS failed,
        count(*) FILTER (WHERE status IN ('SENT','DELIVERED'))::int AS successful,
        max(updated_at) AS "lastUpdated"
      FROM public.email_notifications
    `);
    const config = validateEmailConfiguration({ production: isProduction });
    return response.json({ ok: true, enabled: config.enabled, configured: config.missing.length === 0, missing: config.missing, ...result.rows[0] });
  } catch (error) {
    console.error("Email health query failed:", error instanceof Error ? error.message : "Unknown error");
    return response.status(503).json({ ok: false, error: "Email health is temporarily unavailable." });
  }
});

app.post("/api/email-notifications/test", requireAuth, requireAccount, async (request, response) => {
  if (request.appAccount.app_role !== "Superadmin") return response.status(403).json({ error: "Forbidden" });
  const deduplicationKey = `test-email:${request.appAccount.id}:${crypto.randomUUID()}`;
  try {
    const queued = await queueTransactionalEmail(appPool, {
      type: "weekly_review.ready",
      recipient: request.appAccount.email,
      recipientUserId: request.appAccount.id,
      subject: "Olyxee Ops test notification",
      title: "Olyxee Ops test email",
      intro: "This confirms that transactional email delivery is configured for your Ops workspace.",
      details: [{ label: "Recipient", value: request.appAccount.email }, { label: "Sent", value: new Date().toLocaleString("en-ZA") }],
      ctaLabel: "Open Olyxee Ops",
      ctaUrl: `${String(process.env.OPS_APP_URL || "").replace(/\/+$/, "")}/`,
      deduplicationKey,
    });
    if (!queued.id) return response.status(503).json({ error: "The test email could not be queued." });
    const result = await deliverEmailNotification(appPool, queued.id);
    if (!result.delivered) return response.status(502).json({ error: "Test email failed." });
    return response.json({ ok: true, status: "SENT" });
  } catch (error) {
    console.error("Test email failed:", error instanceof Error ? error.message : "Unknown error");
    return response.status(502).json({ error: "Test email failed." });
  }
});

app.post("/api/email-notifications/:id/retry", requireAuth, requireAccount, async (request, response) => {
  if (request.appAccount.app_role !== "Superadmin") return response.status(403).json({ error: "Forbidden" });
  const reset = await appPool.query(`
    UPDATE public.email_notifications
    SET status='PENDING', failure_reason=NULL, updated_at=now()
    WHERE id=$1 AND status IN ('FAILED','DISABLED') AND retry_count < 3
    RETURNING id
  `, [request.params.id]);
  if (!reset.rowCount) return response.status(409).json({ error: "This email cannot be retried." });
  const result = await deliverEmailNotification(appPool, request.params.id);
  return response.json({ ok: result.delivered, status: result.delivered ? "SENT" : "FAILED" });
});

app.all("/api/email/process-scheduled", async (request, response) => {
  const configuredSecret = process.env.CRON_SECRET || "";
  const suppliedSecret = String(request.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!configuredSecret || suppliedSecret.length !== configuredSecret.length
      || !crypto.timingSafeEqual(Buffer.from(suppliedSecret), Buffer.from(configuredSecret))) {
    return response.status(401).json({ error: "Unauthorized" });
  }
  const today = new Date();
  const tomorrow = new Date(today);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const todayDate = today.toISOString().slice(0, 10);
  const tomorrowDate = tomorrow.toISOString().slice(0, 10);
  const tasks = await appPool.query(`
    SELECT t.*,
      coalesce(jsonb_agg(ta.assignee_external_id) FILTER (WHERE ta.assignee_external_id IS NOT NULL), '[]'::jsonb) AS assignee_external_ids
    FROM public.tasks t
    LEFT JOIN public.task_assignees ta ON ta.task_id=t.id
    WHERE t.status NOT IN ('Completed','Cancelled') AND t.due_date <= $1::date
    GROUP BY t.id
  `, [tomorrowDate]);
  const queuedIds = [];
  const categoryCounts = { dueSoon: 0, overdue: 0, weeklyReview: 0, internshipEnding: 0 };
  for (const task of tasks.rows) {
    const dueDate = dateOnly(task.due_date);
    const overdue = dueDate < todayDate;
    const dueTomorrow = dueDate === tomorrowDate;
    if (!overdue && !dueTomorrow) continue;
    const ids = await queueTaskAssigneeEmails(appPool, task, (assigneeId) => ({
      type: overdue ? "task.overdue" : "task.due_soon",
      subject: `Task ${overdue ? "overdue" : "due tomorrow"}: ${task.title}`,
      intro: overdue
        ? `Just a note that "${task.title}" is past its due date and still open.\n\nPlease update it today. If something is holding you up, tell your manager so they can help.`
        : `A quick reminder that "${task.title}" is due tomorrow.\n\nIf you don't think you'll make it, tell your manager today so the plan can change.`,
      details: [
        { label: "Task", value: task.title },
        { label: "Project", value: task.project },
        { label: "Priority", value: task.priority },
        { label: "Due date", value: dueDate },
      ],
      ctaLabel: "Open task",
      deduplicationKey: taskReminderKey(overdue ? "overdue" : "due-soon", task.id, dueDate, assigneeId),
    }));
    queuedIds.push(...ids);
    categoryCounts[overdue ? "overdue" : "dueSoon"] += ids.length;
  }
  const weekStart = new Date(today);
  weekStart.setUTCDate(weekStart.getUTCDate() - ((weekStart.getUTCDay() + 6) % 7));
  const weekKey = weekStart.toISOString().slice(0, 10);
  if (peoplePool) {
    const interns = await peoplePool.query(`
      SELECT id, full_name, email, supervisor_account_id, supervisor_email, supervisor_name, planned_end_date, completion_date
      FROM public.interns
      WHERE archived_at IS NULL AND lower(coalesce(employment_status,'')) = 'active'
    `);
    const appUrl = `${String(process.env.OPS_APP_URL || "").replace(/\/+$/, "")}/`;
    const queueRecipient = async (recipient, input) => {
      if (!recipient?.email) return null;
      const result = await isolateEmailQueue(appPool, () => queueTransactionalEmail(appPool, {
        ...input, recipient: recipient.email, recipientUserId: recipient.userId || null, ctaUrl: appUrl,
      }));
      return result?.id || null;
    };
    for (const intern of interns.rows) {
      const externalId = `intern-${intern.id}`;
      const statsResult = await appPool.query(`
        WITH assigned AS (
          SELECT t.id, t.status, t.due_date
          FROM public.tasks t JOIN public.task_assignees ta ON ta.task_id=t.id
          WHERE ta.assignee_external_id=$1 AND t.status <> 'Cancelled'
        ), latest_help AS (
          SELECT DISTINCT ON (u.task_id) u.task_id, u.update_type
          FROM public.task_updates u JOIN assigned a ON a.id=u.task_id
          ORDER BY u.task_id, u.created_at DESC
        )
        SELECT
          count(*)::int AS assigned,
          count(*) FILTER (WHERE status='Completed')::int AS completed,
          count(*) FILTER (WHERE status='In Progress')::int AS "inProgress",
          count(*) FILTER (WHERE status='Submitted for Review')::int AS "awaitingReview",
          count(*) FILTER (WHERE due_date < $2::date AND status NOT IN ('Completed','Cancelled'))::int AS overdue,
          (SELECT count(*)::int FROM public.task_updates u JOIN assigned a ON a.id=u.task_id WHERE u.created_at >= $3::timestamptz AND u.update_type IN ('Progress update','Submission','Resubmission')) AS "recentProgress",
          (SELECT count(*)::int FROM latest_help WHERE update_type='Help requested') AS "unresolvedHelp"
      FROM assigned
    `, [externalId, todayDate, new Date(today.getTime() - 7 * 86400000).toISOString()]);
      const summary = weeklySummary(statsResult.rows[0]);
      const managerResult = await peoplePool.query(`
        SELECT 'account-' || id::text AS external_id, coalesce(display_name,email) AS name, email
        FROM public.workspace_accounts
        WHERE active=true AND (
          ($1::bigint IS NOT NULL AND id=$1)
          OR lower(email)=lower($2)
          OR lower(display_name)=lower($3)
        ) ORDER BY CASE WHEN id=$1 THEN 0 ELSE 1 END LIMIT 1
      `, [intern.supervisor_account_id, intern.supervisor_email || "", intern.supervisor_name || ""]);
      const internAccount = await appPool.query("SELECT id FROM public.ops_users WHERE lower(email)=lower($1) AND active=true LIMIT 1", [intern.email]);
      const internRecipient = intern.email ? { email: intern.email, userId: internAccount.rows[0]?.id } : null;
      const manager = managerResult.rows[0];
      const managerAccount = manager?.email ? await appPool.query("SELECT id FROM public.ops_users WHERE lower(email)=lower($1) AND active=true LIMIT 1", [manager.email]) : { rows: [] };
      if (manager) manager.userId = managerAccount.rows[0]?.id || null;
      const ownReport = weeklyReport(summary);
      const teamReport = weeklyReport(summary, intern.full_name);
      const details = [{ label: "Week starting", value: weekKey }];
      const subject = `Weekly Ops review: ${intern.full_name}`;
      const internId = await queueRecipient(internRecipient, { type: "weekly_review.ready", subject, title: "Your week in review", recipientName: intern.full_name, ...ownReport, details, closing: "Have a good week. Keep the updates coming, they make this much more useful.", ctaLabel: "Open weekly review", deduplicationKey: `weekly-review:${weekKey}:${externalId}` });
      const managerId = await queueRecipient(manager, { type: "weekly_review.ready", subject, title: `Weekly review: ${intern.full_name}`, recipientName: manager?.name, ...teamReport, details: [{ label: "Intern", value: intern.full_name }, ...details], closing: "A few minutes of feedback from you this week would go a long way.", recipientUserId: managerAccount.rows[0]?.id, ctaLabel: "Open Olyxee Ops", deduplicationKey: `weekly-review:${weekKey}:${externalId}:${manager?.external_id || "manager"}` });
      if (internId) { queuedIds.push(internId); categoryCounts.weeklyReview += 1; }
      if (managerId) { queuedIds.push(managerId); categoryCounts.weeklyReview += 1; }
      const endDate = intern.planned_end_date;
      const offsets = reminderDays(endDate, today);
      for (const offset of offsets) {
        const reminderDetails = [{ label: "Intern", value: intern.full_name }, { label: "Planned end date", value: utcDate(endDate) }, { label: "Days remaining", value: offset }];
        const subjectEnding = `Internship ending in ${offset} days: ${intern.full_name}`;
        const endingInternId = await queueRecipient(internRecipient, { type: "internship.ending_soon", subject: subjectEnding, intro: "Your internship is coming to an end soon, so I wanted to give you good notice.\n\nUse the time to wrap up open work, hand over anything others will need, and chat to your manager about what comes next.", details: reminderDetails, ctaLabel: "Open Olyxee Ops", deduplicationKey: `internship-ending:${externalId}:${utcDate(endDate)}:${offset}:intern` });
        const endingManagerId = await queueRecipient(manager, { type: "internship.ending_soon", subject: subjectEnding, intro: `${intern.full_name}'s internship is coming to an end soon.\n\nPlease plan the handover and set aside some time for a closing chat.`, details: reminderDetails, ctaLabel: "Open Olyxee Ops", deduplicationKey: `internship-ending:${externalId}:${utcDate(endDate)}:${offset}:manager` });
        if (endingInternId) { queuedIds.push(endingInternId); categoryCounts.internshipEnding += 1; }
        if (endingManagerId) { queuedIds.push(endingManagerId); categoryCounts.internshipEnding += 1; }
      }
    }
  }
  const deliveryResults = await processPendingEmails(appPool, { limit: 50 });
  return response.json({
    ok: true,
    remindersQueued: queuedIds.length,
    categoryCounts,
    emailsProcessed: deliveryResults.length,
  });
});

app.get("/api/state/:key", requireAuth, requireAccount, async (request, response) => {
  if (!stateKeys.has(request.params.key)) return response.status(404).json({ error: "Unknown state collection." });
  // never write from the read-only developer preview
  if (request.params.key === "objectives" && isProduction) await repairObjectiveIds();
  const result = await appPool.query("SELECT state_value FROM workspace_state WHERE state_key = $1", [request.params.key]);
  if (!result.rows[0]) return response.status(404).json({ error: "State collection has not been initialized." });
  let value = result.rows[0].state_value;
  if (request.appAccount.app_role === "Member") {
    const identity = await getTaskIdentity(request);
    if (request.params.key === "projects") {
      const assignedTaskProjects = await appPool.query(`
        SELECT DISTINCT project
        FROM public.tasks
        WHERE assignee_external_id = $1 AND status <> 'Cancelled'
      `, [identity.externalId]);
      const taskProjectNames = new Set(assignedTaskProjects.rows.map((row) => row.project));
      const view = await liveFunctionsView().catch(() => ({ functions: [] }));
      const objectiveState = await appPool.query("SELECT state_value FROM workspace_state WHERE state_key = 'objectives'");
      const fromObjectives = objectiveProjectIds(objectiveState.rows[0]?.state_value, identity.externalId);
      value = Array.isArray(value)
        ? value.filter((project) => (project.assigneeIds || []).includes(identity.externalId) || taskProjectNames.has(project.name) || fromObjectives.has(project.id)
          // A team lead (of a whole function or one of its teams) sees the projects the CEO gave to their team.
          || leadsTeamOnProject(view, project, identity.externalId))
        : [];
    } else if (request.params.key === "notices") {
      value = Array.isArray(value) ? value.filter((notice) => notice.userId === identity.externalId) : [];
    } else if (request.params.key === "staff-statuses") {
      value = Array.isArray(value) ? value.filter((status) => status.userId === identity.externalId) : [];
    } else if (request.params.key === "departments") {
      value = Array.isArray(value) ? value.filter((department) => department[0] === identity.department) : [];
    } else if (request.params.key === "objectives") {
      // Read-only: the objectives handed to this person (for example a team lead with a Member login).
      value = Array.isArray(value) ? value.filter((objective) => objective.managerId === identity.externalId || objective.teamLeadId === identity.externalId || (objective.assigneeIds || []).includes(identity.externalId)) : [];
    } else if (request.params.key === "audit") {
      value = [];
    }
  }
  return response.json({ value });
});

app.put("/api/state/:key", requireAuth, requireAccount, async (request, response) => {
  if (!stateKeys.has(request.params.key)) return response.status(404).json({ error: "Unknown state collection." });
  const appRole = request.appAccount.app_role;
  if (!["Superadmin", "Admin", "Manager", "Member"].includes(appRole)) {
    return response.status(403).json({ error: "You do not have permission to update workspace state." });
  }
  if (request.params.key === "departments") {
    if (appRole !== "Superadmin") return response.status(403).json({ error: "Only Superadmins can manage departments." });
    const value = request.body.value;
    if (!Array.isArray(value) || value.length > OFFICIAL_DEPARTMENTS.length || value.some((item) =>
      !Array.isArray(item) || item.length !== 3
      || typeof item[0] !== "string" || !OFFICIAL_DEPARTMENTS.includes(item[0])
      || typeof item[1] !== "string" || !item[1].trim() || item[1].length > 120
      || typeof item[2] !== "string" || item[2].length > 240
    ) || new Set(value.map((item) => item[0].toLowerCase())).size !== value.length) {
      return response.status(400).json({ error: "Only the four official departments can be saved, with unique names and a lead." });
    }
  }
  if (request.params.key === "objectives" && Array.isArray(request.body.value) && appRole !== "Member") {
    await repairObjectiveIds();
    const saved = await appPool.query("SELECT state_value FROM workspace_state WHERE state_key = 'objectives'");
    request.body.value = mergeObjectiveProgress(saved.rows[0]?.state_value, uniqueObjectiveIds(request.body.value));
  }
  if (["Manager", "Member"].includes(appRole) && request.params.key === "staff-statuses") {
    if (!Array.isArray(request.body.value)) {
      return response.status(400).json({ error: "Staff statuses must be provided as a list." });
    }
    const externalPerson = await resolveExternalPerson(request.appAccount.email);
    const userId = externalPerson?.external_id;
    if (!userId) return response.status(403).json({ error: "Your staff profile could not be resolved." });
    const current = await appPool.query("SELECT state_value FROM workspace_state WHERE state_key = 'staff-statuses'");
    const currentStatuses = Array.isArray(current.rows[0]?.state_value) ? current.rows[0].state_value : [];
    const currentByUserId = new Map(currentStatuses.map((status) => [status.userId, status]));
    const incomingByUserId = new Map(request.body.value.map((status) => [status.userId, status]));
    const changedOtherStatus = currentStatuses.some((status) =>
      status.userId !== userId
      && JSON.stringify(incomingByUserId.get(status.userId)) !== JSON.stringify(status)
    );
    const invalidNewStatus = request.body.value.some((status) =>
      !currentByUserId.has(status.userId) && status.userId !== userId
    );
    if (changedOtherStatus || invalidNewStatus) {
      return response.status(403).json({ error: "You can update only your own work status." });
    }
  } else if (appRole === "Manager") {
    if (request.params.key === "projects") {
      if (!Array.isArray(request.body.value)) {
        return response.status(400).json({ error: "Projects must be provided as a list." });
      }
      const current = await appPool.query("SELECT state_value FROM workspace_state WHERE state_key = 'projects'");
      const currentProjects = Array.isArray(current.rows[0]?.state_value) ? current.rows[0].state_value : [];
      const incomingById = new Map(request.body.value.map((project) => [project.id, project]));
      const unchanged = currentProjects.length === request.body.value.length
        && currentProjects.every((project) => JSON.stringify(incomingById.get(project.id)) === JSON.stringify(project));
      if (!unchanged) {
        return response.status(403).json({ error: "Use the project controls to update intern assignments." });
      }
      return response.json({ ok: true });
    }
    if (request.params.key !== "objectives") {
      return response.status(403).json({ error: "Managers can update only their own weekly objectives and work status." });
    }
    if (!Array.isArray(request.body.value)) {
      return response.status(400).json({ error: "Weekly objectives must be provided as a list." });
    }
    const externalPerson = await resolveExternalPerson(request.appAccount.email);
    const managerId = externalPerson?.external_id;
    if (!managerId) return response.status(403).json({ error: "Your Manager profile could not be resolved." });
    // A manager owns their own objectives and may hand them to the leaders of the teams inside a function they lead.
    const owners = objectiveOwnersFor(await liveFunctionsView().catch(() => ({ functions: [] })), managerId);
    const current = await appPool.query("SELECT state_value FROM workspace_state WHERE state_key = 'objectives'");
    const currentObjectives = Array.isArray(current.rows[0]?.state_value) ? current.rows[0].state_value : [];
    const currentById = new Map(currentObjectives.map((objective) => [objective.id, objective]));
    request.body.value = keepOthersObjectives(currentObjectives, request.body.value, owners);
    const invalidNewObjective = request.body.value.some((objective) =>
      !currentById.has(objective.id) && !owners.has(objective.managerId)
    );
    const invalidReassignment = request.body.value.some((objective) =>
      owners.has(currentById.get(objective.id)?.managerId) && !owners.has(objective.managerId)
    );
    if (invalidNewObjective || invalidReassignment) {
      return response.status(403).json({ error: "Managers can create and update only their own weekly objectives." });
    }
    {
      const chart = orgDb && loadOrgPeople ? await getChart(orgDb, loadOrgPeople).catch(() => null) : null;
      const me = chart?.nodes?.[managerId];
      const mine = new Set([...(me?.directReports || []), ...(me?.supervisedInterns || []), ...peopleLedBy(await liveFunctionsView().catch(() => ({ functions: [] })), managerId)]);
      const outsideReach = request.body.value.some((objective) => {
        const before = new Set(currentById.get(objective.id)?.assigneeIds || []);
        return (objective.assigneeIds || []).some((ref) => !before.has(ref) && !mine.has(ref));
      });
      if (outsideReach) return response.status(403).json({ error: "You can hand objectives only to people who report to you or are in a team you lead." });
    }
    const invalidBlockedTransition = request.body.value.some((objective) =>
      owners.has(objective.managerId)
      && objective.status === "Blocked"
      && currentById.get(objective.id)?.status !== "Blocked"
      && !String(objective.blockerMessage || "").trim()
    );
    if (invalidBlockedTransition) {
      return response.status(400).json({ error: "Describe the blocker before marking a weekly objective as blocked." });
    }
  } else if (appRole === "Member") {
    return response.status(403).json({ error: "Members can update only their own work status." });
  }
  let previousObjectives = [];
  if (request.params.key === "objectives") {
    const current = await appPool.query("SELECT state_value FROM workspace_state WHERE state_key = 'objectives'");
    previousObjectives = Array.isArray(current.rows[0]?.state_value) ? current.rows[0].state_value : [];
    if (!Array.isArray(request.body.value)) {
      return response.status(400).json({ error: "Weekly objectives must be provided as a list." });
    }
    const incomingIds = new Set(request.body.value.map((objective) => objective.id));
    if (appRole !== "Superadmin") {
      if (previousObjectives.some((objective) => !incomingIds.has(objective.id))) {
        return response.status(403).json({ error: "Only the Superadmin can remove weekly objectives." });
      }
    }
  }
  let stateValue = request.body.value;
  if (request.params.key === "objectives" && request.appAccount.app_role === "Manager" && Array.isArray(stateValue)) {
    const previousById = new Map(previousObjectives.map((objective) => [objective.id, objective]));
    const now = new Date().toISOString();
    stateValue = stateValue.map((objective) => {
      const previous = previousById.get(objective.id);
      if (objective.status === "Complete" && previous?.status !== "Complete") {
        return { ...objective, blockerMessage: undefined, blockedAt: undefined, completedAt: objective.completedAt || now };
      }
      if (objective.status === "Blocked" && previous?.status !== "Blocked") {
        return { ...objective, blockerMessage: String(objective.blockerMessage).trim().slice(0, 1000), blockedAt: objective.blockedAt || now, completedAt: undefined };
      }
      if (!["Blocked", "Complete"].includes(objective.status)) {
        return { ...objective, blockerMessage: undefined, blockedAt: undefined, completedAt: undefined };
      }
      return objective;
    });
  }
  if (request.params.key === "projects") {
    const current = await appPool.query("SELECT state_value FROM workspace_state WHERE state_key = 'projects'");
    const existingProjects = Array.isArray(current.rows[0]?.state_value) ? current.rows[0].state_value : [];
    const incomingProjects = Array.isArray(request.body.value) ? request.body.value : [];
    const existingAssignments = new Map(existingProjects.map((project) => [project.id, JSON.stringify(project.assigneeIds || [])]));
    const assignmentsChanged = incomingProjects.some((project) =>
      existingAssignments.has(project.id)
        ? existingAssignments.get(project.id) !== JSON.stringify(project.assigneeIds || [])
        : (project.assigneeIds || []).length > 0
    );
    if (request.appAccount.app_role !== "Superadmin" && assignmentsChanged) {
      return response.status(403).json({ error: "Only the Superadmin can assign people to projects." });
    }
    const mergedProjects = new Map(existingProjects.map((project) => [project.id, project]));
    incomingProjects.forEach((project) => mergedProjects.set(project.id, project));
    stateValue = [...mergedProjects.values()];
  }
  await appPool.query(`
    INSERT INTO workspace_state (state_key, state_value, updated_by)
    VALUES ($1, $2::jsonb, $3)
    ON CONFLICT (state_key) DO UPDATE
    SET state_value = EXCLUDED.state_value, updated_by = EXCLUDED.updated_by, updated_at = now()
  `, [request.params.key, JSON.stringify(stateValue), request.appAccount.id]);
  if (request.params.key === "objectives" && Array.isArray(stateValue)) {
    try {
      const previousById = new Map(previousObjectives.map((objective) => [objective.id, objective]));
      const handed = new Map();
      for (const objective of stateValue) {
        const before = new Set(previousById.get(objective.id)?.assigneeIds || []);
        for (const ref of objective.assigneeIds || []) if (!before.has(ref)) handed.set(ref, [...(handed.get(ref) || []), objective.title]);
      }
      if (handed.size) {
        const client = await appPool.connect();
        try {
          await client.query("BEGIN");
          for (const [ref, titles] of handed) {
            await pushNotices(client, [ref], titles.length === 1 ? "New weekly objective for you" : `${titles.length} new weekly objectives for you`, titles.join(", ").slice(0, 240), request.appAccount.id);
          }
          await client.query("COMMIT");
        } catch (error) { await client.query("ROLLBACK").catch(() => {}); throw error; } finally { client.release(); }
      }
    } catch (error) {
      console.error("Objective assignment notice failed:", error instanceof Error ? error.message : "Unknown error");
    }
  }
  if (request.params.key === "objectives" && request.appAccount.app_role === "Manager" && Array.isArray(stateValue)) {
    const previousById = new Map(previousObjectives.map((objective) => [objective.id, objective]));
    const newlyBlocked = stateValue.filter((objective) =>
      objective.managerId
      && objective.status === "Blocked"
      && String(objective.blockerMessage || "").trim()
      && previousById.get(objective.id)?.status !== "Blocked"
    );
    if (newlyBlocked.length) {
      const recipient = await appPool.query(`
        SELECT COALESCE(
          current_account.reports_to_account_id,
          (SELECT id FROM public.workspace_accounts WHERE app_role = 'Superadmin' AND active = true ORDER BY id LIMIT 1)
        ) AS id,
        recipient_account.email
        FROM public.workspace_accounts current_account
        LEFT JOIN public.workspace_accounts recipient_account
          ON recipient_account.id = COALESCE(
            current_account.reports_to_account_id,
            (SELECT id FROM public.workspace_accounts WHERE app_role = 'Superadmin' AND active = true ORDER BY id LIMIT 1)
          )
        WHERE current_account.id = $1
      `, [request.appAccount.id]);
      const recipientAccount = recipient.rows[0];
      const recipientPerson = recipientAccount?.email
        ? await resolveExternalPerson(recipientAccount.email)
        : null;
      const recipientUserId = canonicalNoticeUserId(recipientAccount, recipientPerson);
      if (recipientUserId) {
        const client = await appPool.connect();
        try {
          await client.query("BEGIN");
          await client.query("SELECT pg_advisory_xact_lock(hashtext('workspace_state:notices'))");
          const current = await client.query("SELECT state_value FROM workspace_state WHERE state_key = 'notices' FOR UPDATE");
          const notices = Array.isArray(current.rows[0]?.state_value) ? current.rows[0].state_value : [];
          const time = new Date().toISOString();
          notices.unshift(...buildObjectiveBlockerNotices({
            objectives: newlyBlocked,
            recipientUserId,
            actorName: request.appAccount.display_name || request.appAccount.email,
            time,
            randomId: () => crypto.randomUUID(),
          }));
          await client.query(`
            INSERT INTO workspace_state (state_key, state_value, updated_by)
            VALUES ('notices', $1::jsonb, $2)
            ON CONFLICT (state_key) DO UPDATE
            SET state_value = EXCLUDED.state_value, updated_by = EXCLUDED.updated_by, updated_at = now()
          `, [JSON.stringify(notices), request.appAccount.id]);
          await client.query("COMMIT");
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        } finally {
          client.release();
        }
      }
    }
  }
  return response.json({ ok: true });
});

app.post("/api/projects", requireAuth, requireAccount, requireAdmin, async (request, response) => {
  const name = String(request.body.name || "").trim().slice(0, 160);
  const description = String(request.body.description || "").trim().slice(0, 1000);
  const githubUrl = String(request.body.githubUrl || "").trim();
  const assigneeIds = Array.isArray(request.body.assigneeIds) ? [...new Set(request.body.assigneeIds.map(String))] : [];
  if (!name) return response.status(400).json({ error: "Enter a project name." });
  if (!/^https?:\/\/(www\.)?github\.com\/.+/i.test(githubUrl)) return response.status(400).json({ error: "Enter a valid GitHub repository URL." });
  if (request.appAccount.app_role !== "Superadmin" && assigneeIds.length) {
    return response.status(403).json({ error: "Only the Superadmin can assign people to projects." });
  }
  const project = {
    id: crypto.randomUUID(),
    name,
    description: description || "Project workspace",
    githubUrl,
    assigneeIds,
    resources: [],
    active: true,
    status: "Active",
  };
  const client = await appPool.connect();
  try {
    await client.query("BEGIN");
    const current = await client.query("SELECT state_value FROM workspace_state WHERE state_key = 'projects' FOR UPDATE");
    const projects = Array.isArray(current.rows[0]?.state_value) ? current.rows[0].state_value : [];
    if (projects.some((item) => String(item.name).trim().toLowerCase() === name.toLowerCase())) {
      await client.query("ROLLBACK");
      return response.status(409).json({ error: "A project with this name already exists." });
    }
    projects.push(project);
    await client.query(`
      INSERT INTO workspace_state (state_key, state_value, updated_by)
      VALUES ('projects', $1::jsonb, $2)
      ON CONFLICT (state_key) DO UPDATE
      SET state_value = EXCLUDED.state_value, updated_by = EXCLUDED.updated_by, updated_at = now()
    `, [JSON.stringify(projects), request.appAccount.id]);
    await client.query("COMMIT");
    return response.status(201).json({ project });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Project creation failed:", error instanceof Error ? error.message : "Unknown error");
    return response.status(503).json({ error: "Could not create this project." });
  } finally {
    client.release();
  }
});

app.patch("/api/projects/:id", requireAuth, requireAccount, async (request, response) => {
  const role = request.appAccount.app_role;
  // Members cannot edit projects, except a team lead choosing people for a team the CEO assigned (checked below).
  if (!["Superadmin", "Admin", "Manager", "Member"].includes(role)) {
    return response.status(403).json({ error: "Forbidden" });
  }
  const githubUrl = String(request.body.githubUrl || "").trim();
  const logoUrl = typeof request.body.logoUrl === "string" ? request.body.logoUrl : undefined;
  if (role !== "Manager" && role !== "Member") {
    if (githubUrl && !/^https?:\/\/(www\.)?github\.com\/.+/i.test(githubUrl)) return response.status(400).json({ error: "Enter a valid GitHub repository URL." });
    if (logoUrl !== undefined && logoUrl.length > 500000) return response.status(400).json({ error: "Project logo is too large." });
    if (logoUrl && !logoUrl.startsWith("data:image/") && !logoUrl.startsWith("/api/assets/")) {
      return response.status(400).json({ error: "Project logo must be an uploaded image." });
    }
  }
  const result = await appPool.query("SELECT state_value FROM workspace_state WHERE state_key = 'projects'");
  const projects = result.rows[0]?.state_value || [];
  const project = projects.find((item) => item.id === request.params.id);
  if (!project) return response.status(404).json({ error: "Project not found." });
  if (role !== "Manager" && role !== "Member") {
    if (githubUrl) project.githubUrl = githubUrl;
    if (logoUrl !== undefined) project.logoUrl = logoUrl || undefined;
  }
  const functionsView = liveFunctionsView;
  if (role === "Superadmin") {
    const newName = typeof request.body.name === "string" ? request.body.name.trim().slice(0, 160) : null;
    if (newName !== null && !newName) return response.status(400).json({ error: "Enter a project name." });
    if (typeof request.body.description === "string") project.description = request.body.description.trim().slice(0, 1000) || "Project workspace";
    if (newName && newName !== project.name) {
      if (projects.some((item) => item.id !== project.id && String(item.name).trim().toLowerCase() === newName.toLowerCase())) {
        return response.status(409).json({ error: "A project with this name already exists." });
      }
      // Tasks refer to their project by name, so they follow the rename.
      await appPool.query("UPDATE public.tasks SET project = $1 WHERE project = $2", [newName, project.name]);
      project.name = newName;
    }
  }
  if (role === "Superadmin") {
    // The CEO assigns teams. Individual people stay possible for older projects but are not the normal path.
    if (Array.isArray(request.body.teamIds)) project.teamIds = validTeamIds(await functionsView(), request.body.teamIds);
    project.assigneeIds = Array.isArray(request.body.assigneeIds) ? [...new Set(request.body.assigneeIds.map(String))] : project.assigneeIds;
  } else if (role === "Manager" || role === "Member") {
    const identity = await getTaskContext(request);
    if (role === "Member" && !leadsTeamOnProject(await functionsView(), project, identity.externalId)) {
      return response.status(403).json({ error: "Only the leader of a team on this project can choose its people." });
    }
    const managerInternIds = identity.reportIds.filter((id) => /^intern-\d+$/.test(id));
    // A leader of a team the CEO assigned to this project may add or remove people from that team.
    const teamPeople = assignableByLeader(await functionsView(), project, identity.externalId);
    const managed = new Set([...managerInternIds, ...teamPeople]);
    const currentIds = Array.isArray(project.assigneeIds) ? project.assigneeIds.map(String) : [];
    const requestedIds = Array.isArray(request.body.assigneeIds) ? [...new Set(request.body.assigneeIds.map(String))] : currentIds;
    const invalidIds = requestedIds.filter((id) => !currentIds.includes(id) && !managed.has(id));
    if (invalidIds.length) {
      return response.status(403).json({ error: "You can only add people from your own team or interns who report to you." });
    }
    const requestedManaged = requestedIds.filter((id) => managed.has(id));
    const newlyAssignedIds = requestedManaged.filter((id) => !currentIds.includes(id));
    const activeChecks = await Promise.all(newlyAssignedIds.map((id) => isAssignablePerson(id)));
    if (activeChecks.some((active) => !active)) {
      return response.status(400).json({ error: "Choose an active person." });
    }
    project.assigneeIds = [
      ...currentIds.filter((id) => !managed.has(id)),
      ...requestedManaged,
    ];
  }
  await appPool.query(`
    UPDATE workspace_state
    SET state_value = $1::jsonb, updated_by = $2, updated_at = now()
    WHERE state_key = 'projects'
  `, [JSON.stringify(projects), request.appAccount.id]);
  return response.json({ project });
});

app.delete("/api/projects/:id", requireAuth, requireAccount, async (request, response) => {
  if (request.appAccount.app_role !== "Superadmin") return response.status(403).json({ error: "Only the Superadmin can delete a project." });
  const client = await appPool.connect();
  try {
    await client.query("BEGIN");
    const current = await client.query("SELECT state_value FROM workspace_state WHERE state_key = 'projects' FOR UPDATE");
    const projects = Array.isArray(current.rows[0]?.state_value) ? current.rows[0].state_value : [];
    const project = projects.find((item) => item.id === request.params.id);
    if (!project) { await client.query("ROLLBACK"); return response.status(404).json({ error: "Project not found." }); }
    await client.query(
      "UPDATE workspace_state SET state_value = $1::jsonb, updated_by = $2, updated_at = now() WHERE state_key = 'projects'",
      [JSON.stringify(projects.filter((item) => item.id !== project.id)), request.appAccount.id],
    );
    const tasks = await client.query("SELECT count(*)::int AS count FROM public.tasks WHERE project = $1", [project.name]);
    await client.query("COMMIT");
    return response.json({ ok: true, deleted: project.name, tasksKept: tasks.rows[0].count });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Project deletion failed:", error instanceof Error ? error.message : "Unknown error");
    return response.status(500).json({ error: "Could not delete this project." });
  } finally {
    client.release();
  }
});

app.post("/api/projects/:id/resources", requireAuth, requireAccount, async (request, response) => {
  if (!["Admin", "Superadmin", "Manager"].includes(request.appAccount.app_role)) {
    return response.status(403).json({ error: "Only administrators and managers can upload project resources." });
  }
  const { name, kind, url } = request.body || {};
  if (!name || !["document", "image"].includes(kind) || !url) return response.status(400).json({ error: "A valid uploaded resource is required." });
  const result = await appPool.query("SELECT state_value FROM workspace_state WHERE state_key = 'projects'");
  const projects = result.rows[0]?.state_value || [];
  const project = projects.find((item) => item.id === request.params.id);
  if (!project) return response.status(404).json({ error: "Project not found." });
  const resource = { id: crypto.randomUUID(), name: String(name).slice(0, 255), kind, url };
  project.resources = [...(project.resources || []), resource];
  await appPool.query(`
    UPDATE workspace_state
    SET state_value = $1::jsonb, updated_by = $2, updated_at = now()
    WHERE state_key = 'projects'
  `, [JSON.stringify(projects), request.appAccount.id]);
  return response.status(201).json({ resource });
});

// Objectives saved with a shared id are repaired the first time they are touched (see uniqueObjectiveIds).
async function repairObjectiveIds() {
  const client = await appPool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('workspace_state:objectives'))");
    const row = await client.query("SELECT state_value FROM workspace_state WHERE state_key = 'objectives' FOR UPDATE");
    const list = row.rows[0]?.state_value;
    const fixed = uniqueObjectiveIds(list);
    if (fixed !== list) await client.query("UPDATE workspace_state SET state_value = $1::jsonb, updated_at = now() WHERE state_key = 'objectives'", [JSON.stringify(fixed)]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Objective id repair failed:", error instanceof Error ? error.message : "Unknown error");
  } finally {
    client.release();
  }
}

// In-app notices for people (stored with the other workspace notices).
async function pushNotices(client, userIds, title, body, updatedBy) {
  const targets = [...new Set(userIds.filter(Boolean))];
  if (!targets.length) return;
  await client.query("SELECT pg_advisory_xact_lock(hashtext('workspace_state:notices'))");
  const current = await client.query("SELECT state_value FROM workspace_state WHERE state_key = 'notices' FOR UPDATE");
  const notices = Array.isArray(current.rows[0]?.state_value) ? current.rows[0].state_value : [];
  const time = new Date().toISOString();
  for (const userId of targets) notices.unshift({ id: crypto.randomUUID(), userId, title, body, read: false, time });
  await client.query(`
    INSERT INTO workspace_state (state_key, state_value, updated_by)
    VALUES ('notices', $1::jsonb, $2)
    ON CONFLICT (state_key) DO UPDATE
    SET state_value = EXCLUDED.state_value, updated_by = EXCLUDED.updated_by, updated_at = now()
  `, [JSON.stringify(notices.slice(0, 500)), updatedBy]);
}

// Progress on a weekly objective: the people it was handed to (and its owner and the Superadmin) tick checklist items
// and post updates. Everything else about the objective stays with its owner.
app.post("/api/objectives/:id/progress", requireAuth, requireAccount, async (request, response) => {
  if (!appPool) return response.status(503).json({ error: "The database is not configured." });
  const person = await resolveExternalPerson(request.appAccount.email);
  const ref = person?.external_id || `account-${request.appAccount.id}`;
  await repairObjectiveIds();
  const client = await appPool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('workspace_state:objectives'))");
    const row = await client.query("SELECT state_value FROM workspace_state WHERE state_key = 'objectives' FOR UPDATE");
    const list = Array.isArray(row.rows[0]?.state_value) ? row.rows[0].state_value : [];
    const index = list.findIndex((objective) => objective.id === request.params.id);
    if (index < 0) { await client.query("ROLLBACK"); return response.status(404).json({ error: "Objective not found." }); }
    const objective = list[index];
    const allowed = canTrackObjective(objective, ref) || ["Superadmin", "Admin"].includes(request.appAccount.app_role);
    if (!allowed) { await client.query("ROLLBACK"); return response.status(403).json({ error: "This objective was not handed to you." }); }
    const next = applyProgress(objective, request.body || {}, { ref, name: request.appAccount.display_name || person?.name || request.appAccount.email });
    list[index] = next;
    await client.query(`
      INSERT INTO workspace_state (state_key, state_value, updated_by) VALUES ('objectives', $1::jsonb, $2)
      ON CONFLICT (state_key) DO UPDATE SET state_value = EXCLUDED.state_value, updated_by = EXCLUDED.updated_by, updated_at = now()
    `, [JSON.stringify(list), request.appAccount.id]);
    // tell the owner when someone posts an update, or when the last checklist item is ticked
    const owner = objective.managerId && objective.managerId !== ref ? objective.managerId : null;
    const who = request.appAccount.display_name || person?.name || "Someone";
    if (owner && request.body?.op === "note") {
      await pushNotices(client, [owner], `Update on ${objective.title}`, `${who}: ${String(request.body.text || "").trim().slice(0, 240)}`, request.appAccount.id);
    } else if (owner && request.body?.op === "toggle" && request.body.done && next.checklist?.length && next.checklist.every((item) => item.done)) {
      await pushNotices(client, [owner], `Checklist complete: ${objective.title}`, `${who} ticked off the last item.`, request.appAccount.id);
    }
    await client.query("COMMIT");
    return response.json({ objective: next });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    if (error instanceof ProgressError) return response.status(error.status).json({ error: error.message });
    console.error("Objective progress failed:", error instanceof Error ? error.message : "Unknown error");
    return response.status(503).json({ error: "Could not save your progress." });
  } finally {
    client.release();
  }
});

app.post("/api/assets", requireAuth, requireAccount, receiveUpload, async (request, response) => {
  try {
    const problem = checkUpload(request.file, String(request.body.kind || ""));
    if (problem) return response.status(400).json({ error: problem });
    const externalPerson = await resolveExternalPerson(request.appAccount.email);
    const id = await storeAsset(orgDb, {
      ownerUserId: request.appAccount.id,
      externalPersonId: externalPerson?.external_id || null,
      kind: String(request.body.kind),
      filename: request.file.originalname,
      mimetype: request.file.mimetype,
      buffer: request.file.buffer,
      size: request.file.size,
    });
    return response.status(201).json({ id, url: `/api/assets/${id}` });
  } catch (error) {
    console.error("Asset upload failed:", error instanceof Error ? error.message : "Unknown error");
    return response.status(503).json({ error: "The file could not be saved. Please try again." });
  }
});


app.get("/api/assets/:id", requireAuth, requireAccount, async (request, response) => {
  const result = await appPool.query(`
    SELECT id, owner_user_id, storage_path, mime_type, original_filename
    FROM public.app_assets
    WHERE id = $1
  `, [request.params.id]);
  const asset = result.rows[0];
  if (!asset) return response.status(404).json({ error: "Asset not found." });
  let authorized = asset.owner_user_id === request.appAccount.id
    || ["Admin", "Superadmin"].includes(request.appAccount.app_role);
  if (!authorized) {
    const identity = await getTaskContext(request);
    const evidence = await appPool.query(`
      SELECT t.*
      FROM public.task_evidence e
      JOIN public.tasks t ON t.id = e.task_id
      WHERE e.url = $1
    `, [`/api/assets/${asset.id}`]);
    authorized = evidence.rows.some((task) => canViewTask(task, identity));
    if (!authorized) {
        const objectiveResult = await appPool.query("SELECT state_value FROM workspace_state WHERE state_key = 'objectives'");
        const objectives = Array.isArray(objectiveResult.rows[0]?.state_value) ? objectiveResult.rows[0].state_value : [];
        authorized = canOpenObjectiveAsset(objectives, identity.externalId, `/api/assets/${asset.id}`);
      }
      if (!authorized) {
      const projectResult = await appPool.query("SELECT state_value FROM workspace_state WHERE state_key = 'projects'");
      const projects = Array.isArray(projectResult.rows[0]?.state_value) ? projectResult.rows[0].state_value : [];
      authorized = projects.some((project) => (
        (project.assigneeIds || []).includes(identity.externalId)
        && (project.resources || []).some((resource) => resource.url === `/api/assets/${asset.id}`)
      ));
    }
  }
  if (!authorized) return response.status(404).json({ error: "Asset not found." });
  response.type(asset.mime_type);
  response.set("Cache-Control", "private, max-age=3600");
  response.set("Content-Disposition", `inline; filename="${asset.original_filename.replace(/"/g, "")}"`);
  try {
    const stored = await readStoredAsset(orgDb, asset.id);
    if (stored) return response.send(stored);
    const objectStorage = new ObjectStorageClient();
    return objectStorage.downloadAsStream(asset.storage_path).pipe(response);
  } catch (error) {
    console.error("Asset download failed:", error instanceof Error ? error.message : "Unknown error");
    response.removeHeader("Content-Disposition");
    return response.status(503).type("application/json").json({ error: "This file could not be loaded right now." });
  }
});

if (isProduction) {
  const { default: path } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = path.dirname(fileURLToPath(import.meta.url));
  app.use(express.static(path.join(root, "dist")));
  app.use((_request, response) => response.sendFile(path.join(root, "dist", "index.html")));
} else {
  const { createServer } = await import("vite");
  const vite = await createServer({
    server: { middlewareMode: true, allowedHosts: true },
    appType: "spa",
  });
  app.use(vite.middlewares);
}

if (!process.env.VERCEL) {
  app.listen(port, "0.0.0.0", () => {
    console.log(`Olyxee Ops listening on port ${port}`);
  });
}

export default app;
