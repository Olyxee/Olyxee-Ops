import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import "./greeting.css";

// The welcome arrives like a phone notification, stays a moment, then slides away. Once per page load.
let greeted = false;

export function GreetingToast({ message }: { message: string }) {
  const [stage, setStage] = useState<"in" | "out" | "gone">(() => greeted ? "gone" : "in");
  useEffect(() => {
    if (stage === "gone") return;
    // counted as seen only once it has had its time, so a screen that redraws while loading does not swallow it
    if (stage === "out") greeted = true;
    const timer = window.setTimeout(() => setStage(stage === "in" ? "out" : "gone"), stage === "in" ? 3800 : 450);
    return () => window.clearTimeout(timer);
  }, [stage]);
  if (stage === "gone") return null;
  return createPortal(<button type="button" className={`greet-toast${stage === "out" ? " leaving" : ""}`} role="status" onClick={() => setStage("out")}>
    <img src="/olyxee-mark.png" alt="" />
    <span><small><b>Olyxee Ops</b><em>now</em></small><strong>{message}</strong></span>
  </button>, document.body);
}
