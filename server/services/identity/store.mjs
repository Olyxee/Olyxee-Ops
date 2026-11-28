import crypto from "node:crypto";
import { OrgError } from "../org/plan.mjs";
import { checkNationalId, companyNumber } from "../../../shared/national-id.mjs";
import { COUNTRY_CHOICES } from "../../../shared/countries.mjs";

// Each person registers their national ID once and is issued a company ID. The national number itself is NOT stored:
// only its last four characters (to recognise it) and a keyed fingerprint (so one number cannot be used twice).
// Records are keyed by e-mail, which stays the same when an intern becomes an employee.

export const IDENTITY_SCHEMA = `
CREATE TABLE IF NOT EXISTS public.person_identity (
  email text PRIMARY KEY,
  country_code text NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
  id_last4 text NOT NULL,
  id_fingerprint text NOT NULL UNIQUE,
  serial integer NOT NULL UNIQUE,
  company_number text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.person_identity ENABLE ROW LEVEL SECURITY;
`;

const lower = (email) => String(email || "").trim().toLowerCase();
const tableExists = async (db) => Boolean((await db.query("SELECT to_regclass('public.person_identity') IS NOT NULL AS ok")).rows[0].ok);
const shape = (row) => ({ countryCode: row.country_code, companyNumber: row.company_number, last4: row.id_last4 });

/** Everyone's issued company ID by e-mail. Empty until the first person registers. */
export async function identitiesByEmail(db) {
  if (!(await tableExists(db))) return new Map();
  const { rows } = await db.query("SELECT email, country_code, company_number, id_last4 FROM public.person_identity");
  return new Map(rows.map((row) => [row.email, shape(row)]));
}

export async function identityFor(db, email) {
  if (!(await tableExists(db))) return null;
  const { rows } = await db.query("SELECT country_code, company_number, id_last4 FROM public.person_identity WHERE email = $1", [lower(email)]);
  return rows[0] ? shape(rows[0]) : null;
}

export async function registerIdentity(db, { email, countryCode, idNumber, secret, now = new Date() }) {
  const country = String(countryCode || "").toUpperCase();
  if (!COUNTRY_CHOICES.some((choice) => choice.code === country)) throw new OrgError("Choose your country.");
  const checked = checkNationalId(country, idNumber);
  if (!checked.ok) throw new OrgError(checked.error);
  if (!secret) throw new OrgError("ID registration is not set up on this server.", 503, "not_ready");
  const fingerprint = crypto.createHmac("sha256", secret).update(`national-id:${country}:${checked.value}`).digest("hex");
  if (!(await tableExists(db))) await db.query(IDENTITY_SCHEMA);
  if (await identityFor(db, email)) throw new OrgError("Your ID is already registered. Ask an administrator if it needs correcting.", 409, "already_registered");
  if ((await db.query("SELECT 1 FROM public.person_identity WHERE id_fingerprint = $1", [fingerprint])).rows.length) {
    throw new OrgError("That ID number is already registered to another account. Contact an administrator.", 409, "duplicate");
  }
  // two people registering at the same moment can pick the same running number; the unique rule rejects one, which retries
  for (let attempt = 0; ; attempt += 1) {
    const serial = Number((await db.query("SELECT coalesce(max(serial), 0) + 1 AS next FROM public.person_identity")).rows[0].next);
    const number = companyNumber(country, now.getUTCFullYear(), serial);
    try {
      await db.query(
        "INSERT INTO public.person_identity (email, country_code, id_last4, id_fingerprint, serial, company_number) VALUES ($1,$2,$3,$4,$5,$6)",
        [lower(email), country, checked.value.slice(-4), fingerprint, serial, number],
      );
      return { countryCode: country, companyNumber: number, last4: checked.value.slice(-4) };
    } catch (error) {
      if (error?.code !== "23505" || attempt >= 3) throw error;
    }
  }
}
