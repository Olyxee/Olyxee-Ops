import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ShieldCheck } from "lucide-react";
import { COUNTRY_CHOICES } from "../shared/countries.mjs";
import { checkNationalId, idRule } from "../shared/national-id.mjs";
import "./identity.css";

// Nobody can skip this: until a person registers their country and national ID number, no company ID is issued and the
// app stays behind this sheet. (In the read-only preview used for development it can be closed, as nothing can save.)

export function IdentityGate({ name }: { name: string }) {
  const [state, setState] = useState<{ readOnly: boolean } | null>(null);
  const [country, setCountry] = useState("");
  const [number, setNumber] = useState("");
  const [again, setAgain] = useState("");
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState("");

  useEffect(() => {
    let cancelled = false;
    // if the check itself fails, the app stays usable and asks again next time
    fetch("/api/me/identity").then((response) => response.ok ? response.json() : null)
      .then((result) => { if (!cancelled && result && !result.submitted) setState({ readOnly: Boolean(result.readOnly) }); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);
  useEffect(() => {
    if (!state) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; };
  }, [state]);
  if (!state) return null;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const checked = checkNationalId(country, number);
    if (!checked.ok) return setError(checked.error || "Check your ID number.");
    if (checkNationalId(country, again).value !== checked.value) return setError("The two ID numbers do not match.");
    if (!consent) return setError("Confirm that the number is yours and may be used to issue your company ID.");
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/me/identity", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ countryCode: country, idNumber: checked.value }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Your ID could not be saved. Please try again.");
      setNumber(""); setAgain(""); setIssued(result.companyNumber);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Your ID could not be saved. Please try again.");
    } finally { setBusy(false); }
  };
  const signOut = () => void fetch("/api/auth/logout", { method: "POST" }).finally(() => window.location.reload());
  const rule = idRule(country);
  const field = { autoComplete: "off", spellCheck: false, maxLength: 26, inputMode: (rule.numeric ? "numeric" : "text") as "numeric" | "text" };
  // say what is wrong as soon as enough has been typed, not only on sending
  const typed = number.replace(/[\s\-/]/g, "").length;
  const live = country && typed >= (country === "BD" ? 10 : rule.length === 20 && country !== "TZ" ? 6 : rule.length) ? checkNationalId(country, number) : null;

  return createPortal(<div className="idg-backdrop">
    <div className="idg-sheet" role="dialog" aria-modal="true" aria-labelledby="idg-title">
      <span className="idg-icon"><ShieldCheck size={26} /></span>
      {issued ? <>
        <h2 id="idg-title">Your company ID</h2>
        <p className="idg-number">{issued}</p>
        <p>It now appears on your ID card, with its barcode.</p>
        <button type="button" className="idg-primary" onClick={() => window.location.reload()}>Show my card</button>
      </> : <form onSubmit={submit} noValidate>
        <h2 id="idg-title">Verify your identity</h2>
        <p>{name.split(" ")[0]}, add your national ID to receive your company ID. This is required to continue.</p>
        <label>Country
          <select value={country} onChange={(event) => { setCountry(event.target.value); setError(""); }} required>
            <option value="" disabled>Choose your country</option>
            {COUNTRY_CHOICES.map((choice: { code: string; name: string }) => <option key={choice.code} value={choice.code}>{choice.name}</option>)}
          </select>
        </label>
        <label>{country ? rule.label : "ID number"}<input {...field} value={number} onChange={(event) => { setNumber(event.target.value); setError(""); }} disabled={!country} aria-invalid={live ? !live.ok : undefined} />
          {country && <small className={live ? live.ok ? "idg-good" : "idg-bad" : ""}>{live ? live.ok ? "Looks right." : live.error : rule.hint}</small>}</label>
        <label>Enter it again<input {...field} value={again} onChange={(event) => setAgain(event.target.value)} onPaste={(event) => event.preventDefault()} disabled={!country} /></label>
        <label className="idg-consent"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
          <span>This is my own ID number. Olyxee may use it to issue my company ID. Only its last four characters and an unreadable fingerprint are kept.</span></label>
        {error && <p className="idg-error" role="alert">{error}</p>}
        <button type="submit" className="idg-primary" disabled={busy || !country || !checkNationalId(country, number).ok || !again || !consent}>{busy ? "Saving…" : "Get my company ID"}</button>
        {state.readOnly
          ? <button type="button" className="idg-link" onClick={() => setState(null)}>Close (read-only preview)</button>
          : <button type="button" className="idg-link" onClick={signOut}>Sign out</button>}
      </form>}
    </div>
  </div>, document.body);
}
