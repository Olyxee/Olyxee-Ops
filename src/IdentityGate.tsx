import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ShieldCheck } from "lucide-react";
import { COUNTRY_CHOICES, registrationDefault } from "../shared/countries.mjs";
import { checkNationalId, idRule } from "../shared/national-id.mjs";
import "./identity.css";

// Nobody can skip this. Until a person has registered their country and national ID number, the app is not even
// started: only this sheet is shown, with no close button, and the server refuses everything else. If the check cannot
// be made, it offers to try again.

const POLICY_PAGE = "/why-we-need-your-id.html";
type Choice = { code: string; name: string; flag: string; emblem?: string };

export function IdentityGate({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<{ status: "checking" | "registered" | "needed" | "unavailable"; readOnly: boolean }>({ status: "checking", readOnly: false });
  const [me, setMe] = useState<{ name?: string; contactDetails?: string }>({});
  const [attempt, setAttempt] = useState(0);
  // their own pick wins; until then, the country of their contact number (which may arrive after the first draw)
  const [picked, setCountry] = useState("");
  const country = picked || registrationDefault(me.contactDetails);
  const [number, setNumber] = useState("");
  const [again, setAgain] = useState("");
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState("");

  useEffect(() => {
    let cancelled = false;
    let retry = 0;
    const read = (path: string) => fetch(path).then((response) => {
      // signed out meanwhile: let the app's own sign-in screen deal with it
      if (response.status === 401) return null;
      if (!response.ok) throw new Error("unavailable");
      return response.json();
    });
    read("/api/me/identity").then(async (result) => {
      if (cancelled) return;
      if (!result || result.submitted) return setState({ status: "registered", readOnly: false });
      const person = await read("/api/me").catch(() => null);
      if (cancelled) return;
      setMe(person || {});
      setState({ status: "needed", readOnly: Boolean(result.readOnly) });
    }).catch(() => {
      if (cancelled) return;
      // one quiet retry first, so a passing network blip is not shown as a problem
      if (attempt === 0) retry = window.setTimeout(() => setAttempt(1), 2500);
      else setState({ status: "unavailable", readOnly: false });
    });
    return () => { cancelled = true; window.clearTimeout(retry); };
  }, [attempt]);
  // fetch every emblem as the sheet opens, so choosing a country shows its own at once
  const [broken, setBroken] = useState<string[]>([]);
  const showing = state.status === "needed";
  useEffect(() => {
    if (showing) for (const choice of COUNTRY_CHOICES as Choice[]) if (choice.emblem) new Image().src = choice.emblem;
  }, [showing]);
  if (state.status === "registered") return <>{children}</>;
  if (state.status === "checking") return <div className="login"><div className="login-card"><div className="loading-bar loading-profile-name" /><div className="loading-bar loading-profile-meta" /></div></div>;
  const name = me.name || "";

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

  const chosen = COUNTRY_CHOICES.find((choice: Choice) => choice.code === country) as Choice | undefined;
  const hint = !country ? "Choose your country to continue." : live ? live.ok ? "Looks right." : live.error : rule.hint;

  return createPortal(<div className="idg-backdrop">
    <div className="idg-sheet" role="dialog" aria-modal="true" aria-labelledby="idg-title">
      <div className="idg-brand"><img src="/olyxee-mark.png" alt="" /><b>Olyxee</b><i /><img className="idg-word" src="/blackroid-logo-dark.png" alt="Blackroid" /></div>
      {/* the chosen country's national emblem, or its flag where we have no emblem */}
      <div className="idg-emblem" key={country || "none"}>
        {chosen ? chosen.emblem && !broken.includes(chosen.code)
          // if the picture cannot be loaded, the country's flag (which is built in) takes its place
          ? <img src={chosen.emblem} alt={`${chosen.name} national emblem`} onError={() => setBroken((codes) => [...codes, chosen.code])} />
          : <img className="flag" src={chosen.flag} alt={`${chosen.name} flag`} />
          : <ShieldCheck size={30} />}
      </div>
      {state.status === "unavailable" ? <>
        <h2 id="idg-title">We could not check your ID</h2>
        <p>Ops needs to confirm your registration before you continue. Check your connection and try again.</p>
        <button type="button" className="idg-primary" onClick={() => setAttempt((count) => count + 1)}>Try again</button>
        <button type="button" className="idg-link" onClick={signOut}>Sign out</button>
      </> : issued ? <>
        <h2 id="idg-title">Your company ID</h2>
        <p className="idg-number">{issued}</p>
        <p>It now appears on your ID card, with its barcode.</p>
        <button type="button" className="idg-primary" onClick={() => window.location.reload()}>Show my card</button>
      </> : <form onSubmit={submit} noValidate>
        <h2 id="idg-title">Verify your identity</h2>
        <p>{name ? `${name.split(" ")[0]}, your` : "Your"} company requires this before you can use Ops. <a className="idg-more" href={POLICY_PAGE} target="_blank" rel="noopener">Learn more</a></p>
        <div className="idg-group">
          <label><span>Country</span>
            <select value={country} onChange={(event) => { setCountry(event.target.value); setNumber(""); setAgain(""); setError(""); }} required>
              <option value="" disabled>Select</option>
              {COUNTRY_CHOICES.map((choice: Choice) => <option key={choice.code} value={choice.code}>{choice.name}</option>)}
            </select>
          </label>
          <label><span>ID number</span><input {...field} placeholder="Required" aria-label={country ? rule.label : "ID number"} value={number} onChange={(event) => { setNumber(event.target.value); setError(""); }} disabled={!country} aria-invalid={live ? !live.ok : undefined} /></label>
          <label><span>Confirm</span><input {...field} placeholder="Enter it again" aria-label="Enter your ID number again" value={again} onChange={(event) => setAgain(event.target.value)} onPaste={(event) => event.preventDefault()} disabled={!country} /></label>
        </div>
        <small className={`idg-hint${live ? live.ok ? " idg-good" : " idg-bad" : ""}`}>{country && !live ? `${rule.label}: ${hint}` : hint}</small>
        <label className="idg-consent"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
          <span>This is my own number and may be used to issue my company ID.</span></label>
        {error && <p className="idg-error" role="alert">{error}</p>}
        <button type="submit" className="idg-primary" disabled={busy || !country || !checkNationalId(country, number).ok || !again || !consent}>{busy ? "Saving…" : "Continue"}</button>
        <div className="idg-foot"><button type="button" className="idg-link" onClick={signOut}>Sign out</button>{state.readOnly && <span>Read-only preview: nothing is saved</span>}</div>
      </form>}
    </div>
  </div>, document.body);
}
