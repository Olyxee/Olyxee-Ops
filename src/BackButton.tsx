import { ChevronLeft } from "lucide-react";

// The one back button, used by every account and every page.
export function BackButton({ onClick, label, className = "" }: { onClick: () => void; label: string; className?: string }) {
  return <button type="button" className={`back-button ${className}`.trim()} onClick={onClick} aria-label={label} title={label}><ChevronLeft size={19} strokeWidth={2.6} aria-hidden="true" /><span aria-hidden="true">Back</span></button>;
}
