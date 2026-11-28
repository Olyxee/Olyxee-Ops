import crypto from "node:crypto";

// The company ID number: nine digits, in the manner of a student number.
//
//   YY       the year it was issued (South African time)
//   NNNNNN   worked out with a secret key from the person's national ID (through its fingerprint), so it is theirs,
//            cannot be guessed or counted, and says nothing about who joined first
//   C        a check digit, also keyed: only the company can tell a real number from an invented one
//
// No digit of the national ID can be read from it, and without the server's secret neither part can be reproduced.

const keyed = (secret, message) => crypto.createHmac("sha256", secret).update(message).digest().readUInt32BE(0);
const issueYear = (when) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Johannesburg", year: "numeric" }).format(when).slice(-2);

/** `attempt` is raised when a number is already taken. */
export function companyNumber({ secret, fingerprint, issuedAt, attempt = 0 }) {
  const year = issueYear(issuedAt);
  const code = String(keyed(secret, `company-id:code:${year}:${fingerprint}:${attempt}`) % 1_000_000).padStart(6, "0");
  const body = `${year}${code}`;
  return `${body}${keyed(secret, `company-id:check:${body}`) % 10}`;
}

/** Was this number made by us? (For an office scanner or an administrator.) */
export function isCompanyNumber(secret, value) {
  const number = String(value || "");
  return /^\d{9}$/.test(number) && Number(number[8]) === keyed(secret, `company-id:check:${number.slice(0, 8)}`) % 10;
}
