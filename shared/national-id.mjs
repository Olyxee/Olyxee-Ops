// Checking a national ID number. Each listed country is held to its
// own format (length, birth date, check digit and so on); obviously made-up numbers are refused everywhere. A number
// that passes is well formed: only the issuing government can confirm it belongs to the person.

const MIN_AGE = 15, MAX_AGE = 100;

const luhn = (digits) => [...digits].reverse().reduce((sum, digit, index) => {
  const value = Number(digit) * (index % 2 ? 2 : 1);
  return sum + (value > 9 ? value - 9 : value);
}, 0) % 10 === 0;

// Verhoeff check digit, used by India's Aadhaar numbers
const D = ["0123456789", "1234067895", "2340178956", "3401289567", "4012395678", "5987604321", "6598710432", "7659821043", "8765932104", "9876543210"];
const P = ["0123456789", "1576283094", "5803796142", "8916043527", "9453126870", "4286573901", "2793806415", "7046913258"];
const verhoeff = (digits) => [...digits].reverse().reduce((c, digit, index) => Number(D[c][Number(P[index % 8][Number(digit)])]), 0) === 0;

/** Is YYYY-MM-DD a day that exists, and a believable birthday for someone who works here? */
function birthday(year, month, day, now) {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return false;
  const age = (now.getTime() - date.getTime()) / (365.2425 * 86_400_000);
  return age >= MIN_AGE && age <= MAX_AGE;
}
/** The same for numbers that carry only two digits of the year: either century may be meant. */
const shortBirthday = (text, now) => [1900, 2000].some((century) => birthday(century + Number(text.slice(0, 2)), Number(text.slice(2, 4)), Number(text.slice(4, 6)), now));

/** One repeated character, or a straight run such as 123456789 or 987654321. */
function madeUp(value) {
  const digits = value.replace(/\D/g, "");
  if (new Set(value).size < 3) return true;
  if (/(\d)\1{6,}/.test(digits)) return true;
  return digits.length >= 6 && ("01234567890123456789012345".includes(digits) || "98765432109876543210987654".includes(digits));
}

const digits = (count) => new RegExp(`^\\d{${count}}$`);
export const ID_RULES = {
  ZA: { label: "South African ID number", hint: "13 digits, as on your green ID book or smart card", length: 13, numeric: true,
    // YYMMDD, 4 digits, citizenship 0-2, 8 or 9, check digit
    valid: (v, now) => /^\d{10}[012][89]\d$/.test(v) && shortBirthday(v, now) && luhn(v) },
  PK: { label: "CNIC number", hint: "13 digits, for example 12345-1234567-1", length: 13, numeric: true,
    // the first digit is the province (1 to 8); the middle block is never all zeros
    valid: (v) => digits(13).test(v) && /^[1-8]/.test(v) && !/^\d{5}0{7}/.test(v) },
  NG: { label: "National Identification Number (NIN)", hint: "11 digits", length: 11, numeric: true, valid: (v) => digits(11).test(v) },
  GH: { label: "Ghana Card number", hint: "GHA, then 10 digits", length: 13, valid: (v) => /^GHA\d{10}$/.test(v) },
  BW: { label: "Omang number", hint: "9 digits", length: 9, numeric: true, valid: (v) => /^\d{4}[12]\d{4}$/.test(v) },
  KE: { label: "National ID number", hint: "7 or 8 digits", length: 8, numeric: true, valid: (v) => /^\d{7,8}$/.test(v) },
  NA: { label: "Namibian ID number", hint: "11 digits, starting with your birth date (YYMMDD)", length: 11, numeric: true, valid: (v, now) => digits(11).test(v) && shortBirthday(v, now) },
  EG: { label: "National ID number", hint: "14 digits", length: 14, numeric: true,
    valid: (v, now) => /^[23]\d{13}$/.test(v) && birthday((v[0] === "2" ? 1900 : 2000) + Number(v.slice(1, 3)), Number(v.slice(3, 5)), Number(v.slice(5, 7)), now) },
  TZ: { label: "NIDA number", hint: "20 digits", length: 20, numeric: true, valid: (v) => digits(20).test(v) },
  RW: { label: "National ID number", hint: "16 digits", length: 16, numeric: true, valid: (v) => /^1\d{15}$/.test(v) },
  UG: { label: "National ID number (NIN)", hint: "14 characters, starting CM or CF", length: 14, valid: (v) => /^C[MF][A-Z0-9]{12}$/.test(v) },
  ZM: { label: "NRC number", hint: "9 digits, for example 123456/78/1", length: 9, numeric: true, valid: (v) => digits(9).test(v) },
  ZW: { label: "Zimbabwe national ID number", hint: "2 district digits, 5, 6 or 7 digits, a letter, then 2 digits (for example 01-234567B89)", length: 12, valid: (v) => /^\d{2}\d{5,7}[A-Z]\d{2}$/.test(v) },
  IN: { label: "Aadhaar number", hint: "12 digits", length: 12, numeric: true, valid: (v) => /^[2-9]\d{11}$/.test(v) && verhoeff(v) },
  BD: { label: "National ID number", hint: "10, 13 or 17 digits", length: 17, numeric: true, valid: (v) => /^(\d{10}|\d{13}|\d{17})$/.test(v) },
  AE: { label: "Emirates ID number", hint: "15 digits, starting 784", length: 15, numeric: true, valid: (v) => /^784\d{12}$/.test(v) },
  SA: { label: "National ID or Iqama number", hint: "10 digits, starting 1 or 2", length: 10, numeric: true, valid: (v) => /^[12]\d{9}$/.test(v) && luhn(v) },
  SD: { label: "National number or passport number", hint: "11 digits, or a passport number such as P01234567", length: 11, valid: (v) => /^(\d{11}|[A-Z]\d{8})$/.test(v) },
  // these two have no national ID card number, so the passport is asked for
  GB: { label: "UK passport number", hint: "9 digits", length: 9, numeric: true, valid: (v) => digits(9).test(v) },
  US: { label: "US passport number", hint: "9 characters, as printed on your passport", length: 9, valid: (v) => /^([A-Z]\d{8}|\d{9})$/.test(v) },
};
const OTHER_RULE = { label: "National ID or passport number", hint: "6 to 20 letters and digits, exactly as printed", length: 20,
  valid: (v) => /^[A-Z0-9]{6,20}$/.test(v) && (v.match(/\d/g) || []).length >= 4 };

export const idRule = (countryCode) => ID_RULES[String(countryCode || "").toUpperCase()] || OTHER_RULE;

/** { ok: true, value } with the number in one canonical form, or { ok: false, error } saying what to fix. */
export function checkNationalId(countryCode, input, now = new Date()) {
  const country = String(countryCode || "").toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) return { ok: false, error: "Choose your country." };
  const raw = String(input || "").trim();
  if (!raw) return { ok: false, error: "Enter your ID number." };
  // spaces, dashes and slashes are only grouping; anything else is a mistake
  const value = raw.toUpperCase().replace(/[\s\-/]/g, "");
  const rule = idRule(country);
  if (!/^[A-Z0-9]+$/.test(value)) return { ok: false, error: "Use only letters and digits." };
  if (rule.numeric && /\D/.test(value)) return { ok: false, error: `Your ${rule.label} has digits only.` };
  if (madeUp(value) || !rule.valid(value, now)) return { ok: false, error: `That is not a valid ${rule.label}. Expected ${rule.hint}. Check each character.` };
  return { ok: true, value };
}

/** Passport numbers vary by issuing country; validate only a conservative, international-safe envelope. */
export function checkPassport(issuingCountry, input) {
  const country = String(issuingCountry || "").toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) return { ok: false, error: "Choose the passport issuing country." };
  const raw = String(input || "").trim();
  if (!raw) return { ok: false, error: "Enter your passport number." };
  const value = raw.toUpperCase().replace(/[\s-]/g, "");
  if (!/^[A-Z0-9]{6,20}$/.test(value)) return { ok: false, error: "Passport numbers must be 6 to 20 letters and digits." };
  if (madeUp(value)) return { ok: false, error: "Enter the passport number exactly as printed on the document." };
  return { ok: true, value };
}
