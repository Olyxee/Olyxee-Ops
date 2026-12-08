import crypto from "node:crypto";
import { OrgError } from "../org/plan.mjs";
import { checkNationalId, checkPassport } from "../../../shared/national-id.mjs";
import { companyNumber } from "./number.mjs";
import { COUNTRY_CHOICES } from "../../../shared/countries.mjs";

// Each person registers their national ID once and is issued a company ID. The national number itself is NOT stored:
// only its last four characters (to recognise it) and a keyed fingerprint (so one number cannot be used twice).
// Records are keyed by e-mail, which stays the same when an intern becomes an employee.

export const IDENTITY_SCHEMA = `
CREATE TABLE IF NOT EXISTS public.person_identity (
  email text PRIMARY KEY,
  document_type text NOT NULL DEFAULT 'national_id' CHECK (document_type IN ('national_id', 'passport')),
  country_code text NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
  issuing_country_code text NOT NULL CHECK (issuing_country_code ~ '^[A-Z]{2}$'),
  id_last4 text NOT NULL,
  id_fingerprint text NOT NULL UNIQUE,
  serial integer NOT NULL UNIQUE,
  company_number text NOT NULL UNIQUE,
  join_year integer CHECK (join_year BETWEEN 2000 AND 2100),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.person_identity ENABLE ROW LEVEL SECURITY;
`;

const lower = (email) => String(email || "").trim().toLowerCase();
const tableExists = async (db) => Boolean((await db.query("SELECT to_regclass('public.person_identity') IS NOT NULL AS ok")).rows[0].ok);
const preparedDbs = new WeakSet();
const ensureColumns = async (db) => {
  if (preparedDbs.has(db)) return;
  if (!(await tableExists(db))) return;
  await db.query("ALTER TABLE public.person_identity ADD COLUMN IF NOT EXISTS document_type text NOT NULL DEFAULT 'national_id'");
  await db.query("ALTER TABLE public.person_identity ADD COLUMN IF NOT EXISTS issuing_country_code text");
  await db.query("UPDATE public.person_identity SET issuing_country_code = country_code WHERE issuing_country_code IS NULL");
  preparedDbs.add(db);
};
const shape = (row) => ({
  documentType: row.document_type || "national_id",
  countryCode: row.issuing_country_code || row.country_code,
  issuingCountry: row.issuing_country_code || row.country_code,
  companyNumber: row.company_number,
  last4: row.id_last4,
});

/** Everyone's issued company ID by e-mail. Empty until the first person registers. */
export async function identitiesByEmail(db) {
  if (!(await tableExists(db))) return new Map();
  await ensureColumns(db);
  const { rows } = await db.query("SELECT email, document_type, country_code, issuing_country_code, company_number, id_last4 FROM public.person_identity");
  return new Map(rows.map((row) => [row.email, shape(row)]));
}

export async function identityFor(db, email) {
  if (!(await tableExists(db))) return null;
  await ensureColumns(db);
  const { rows } = await db.query("SELECT document_type, country_code, issuing_country_code, company_number, id_last4 FROM public.person_identity WHERE email = $1", [lower(email)]);
  return rows[0] ? shape(rows[0]) : null;
}

export async function registerIdentity(db, { email, documentType = "national_id", countryCode, issuingCountry, idNumber, documentNumber, secret, now = new Date() }) {
  const type = String(documentType || "national_id").toLowerCase() === "passport" ? "passport" : "national_id";
  const country = String(issuingCountry || countryCode || "").toUpperCase();
  if (!COUNTRY_CHOICES.some((choice) => choice.code === country) && type === "national_id") throw new OrgError("Choose your country.");
  if (!/^[A-Z]{2}$/.test(country)) throw new OrgError("Choose the document issuing country.");
  const checked = type === "passport" ? checkPassport(country, documentNumber ?? idNumber) : checkNationalId(country, documentNumber ?? idNumber);
  if (!checked.ok) throw new OrgError(checked.error);
  if (!secret) throw new OrgError("ID registration is not set up on this server.", 503, "not_ready");
  const fingerprint = crypto.createHmac("sha256", secret).update(`identity:${type}:${country}:${checked.value}`).digest("hex");
  if (!(await tableExists(db))) await db.query(IDENTITY_SCHEMA);
  await ensureColumns(db);
  if (await identityFor(db, email)) throw new OrgError("Your ID is already registered. Ask an administrator if it needs correcting.", 409, "already_registered");
  if ((await db.query("SELECT 1 FROM public.person_identity WHERE id_fingerprint = $1", [fingerprint])).rows.length) {
    throw new OrgError("That ID number is already registered to another account. Contact an administrator.", 409, "duplicate");
  }
  // a taken number (or two people registering at once) is refused by the unique rules, and another is worked out
  for (let attempt = 0; ; attempt += 1) {
    const serial = Number((await db.query("SELECT coalesce(max(serial), 0) + 1 AS next FROM public.person_identity")).rows[0].next);
    const number = companyNumber({ secret, fingerprint, issuedAt: now, attempt });
    try {
      await db.query(
        "INSERT INTO public.person_identity (email, document_type, country_code, issuing_country_code, id_last4, id_fingerprint, serial, company_number) VALUES ($1,$2,$3,$3,$4,$5,$6,$7)",
        [lower(email), type, country, checked.value.slice(-4), fingerprint, serial, number],
      );
      return { documentType: type, countryCode: country, issuingCountry: country, companyNumber: number, last4: checked.value.slice(-4) };
    } catch (error) {
      if (error?.code !== "23505" || attempt >= 5) throw error;
    }
  }
}

// A number begins with the year it was issued, unless the record carries the year the person actually joined (someone
// who was with the company before registration existed).
const outdated = (row) => row.company_number.startsWith("OLX-") || Boolean(row.join_year && !row.company_number.startsWith(String(row.join_year).slice(-2)));

/** Re-issues numbers in the earlier format (OLX-ZA-26-0001) or that do not start with the person's joining year. */
export async function reissueNumbers(db, { secret }) {
  if (!secret || !(await tableExists(db))) return 0;
  // read through to_jsonb so a table created before join_year existed is still understood
  const { rows } = await db.query("SELECT email, id_fingerprint, company_number, created_at, (to_jsonb(p)->>'join_year')::int AS join_year FROM public.person_identity p");
  const stale = rows.filter(outdated);
  for (const row of stale) {
    const issuedAt = row.join_year ? new Date(Date.UTC(row.join_year, 5, 1)) : new Date(row.created_at);
    for (let attempt = 0; ; attempt += 1) {
      try {
        await db.query("UPDATE public.person_identity SET company_number = $2 WHERE email = $1 AND company_number = $3",
          [row.email, companyNumber({ secret, fingerprint: row.id_fingerprint, issuedAt, attempt }), row.company_number]);
        break;
      } catch (error) {
        if (error?.code !== "23505" || attempt >= 5) throw error;
      }
    }
  }
  return stale.length;
}
