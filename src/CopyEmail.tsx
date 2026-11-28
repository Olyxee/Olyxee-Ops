import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";

// An e-mail address that copies on a tap. The only feedback is on the button itself: the copy icon turns into a tick.
export function CopyEmail({ email, name, onError }: { email: string; name: string; onError: (message: string) => void }) {
  const [copied, setCopied] = useState(0); // counts taps, so tapping again restarts the tick
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(0), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const copy = () => {
    navigator.clipboard.writeText(email)
      .then(() => setCopied((times) => times + 1))
      .catch(() => onError("Could not copy. Select the email and copy it."));
  };
  return <button type="button" className={`people-copy${copied ? " copied" : ""}`} onClick={copy} title={copied ? "Copied" : "Copy email"} aria-label={`Copy ${name}\u2019s email`}>
    <span>{email}</span>
    <i className="people-copy-icon" aria-hidden="true"><Copy size={14} /><Check size={15} strokeWidth={3} /></i>
    <span className="sr-only" role="status">{copied ? "Email copied" : ""}</span>
  </button>;
}
