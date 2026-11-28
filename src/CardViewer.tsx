import { useEffect } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { IdCard, type IdCardLevel, type IdCardPerson } from "./IdCard";

// A colleague's ID card, and nothing else: it drops from the top of the screen on its lanyard. Tap outside to close.
type Props = { person: IdCardPerson; title: string; level: IdCardLevel; department?: string; avatar: React.ReactNode; onClose: () => void; onError: (message: string) => void };

export function CardViewer({ onClose, ...card }: Props) {
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", escape);
    return () => { document.body.style.overflow = previous; window.removeEventListener("keydown", escape); };
  }, [onClose]);
  return createPortal(<div className="app card-viewer" role="dialog" aria-modal="true" aria-label={`${card.person.name}'s ID card`} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <button type="button" className="card-viewer-close" onClick={onClose} aria-label="Close card" autoFocus><X size={20} /></button>
    <section className="me-card card-viewer-card"><IdCard {...card} viewOnly /></section>
  </div>, document.body);
}
