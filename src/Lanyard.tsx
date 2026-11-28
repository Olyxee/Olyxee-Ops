import { useLayoutEffect, useRef, useState } from "react";

// The strap an ID card hangs from: two ribbons that come down from the navigation bar and meet at the clip, printed
// with the company name and the flag of the holder's country.

type Country = { name: string; flag?: string } | null;
const WIDTH = 190, RIBBON = 28, SPREAD = 62, REPEAT = 92;

/** How far the strap must rise above its own space to start at the bottom of the navigation bar. */
function reachFrom(element: HTMLElement) {
  // in the card viewer the strap comes down from the top of the screen
  const viewer = element.closest(".card-viewer");
  if (viewer) return Math.max(0, Math.round((element.closest(".idc") || element).getBoundingClientRect().top - viewer.getBoundingClientRect().top) + 3);
  const tabs = document.querySelector<HTMLElement>(".intern-nav");
  const bar = document.querySelector<HTMLElement>(".workspace-topbar");
  // measured from the card's own space, which does not move while the card swings
  const top = (element.closest(".idc") || element).getBoundingClientRect().top + window.scrollY;
  // the member tab bar scrolls with the page; the top bar is stuck to the window
  const anchor = tabs && tabs.offsetHeight ? tabs.getBoundingClientRect().bottom + window.scrollY : bar ? bar.offsetHeight : top;
  return Math.max(0, Math.round(top - anchor) + 3);
}

export function useLanyard() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ space: number; reach: number } | null>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const next = { space: element.offsetHeight, reach: reachFrom(element) };
      setSize((current) => current && current.space === next.space && current.reach === next.reach ? current : next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(document.body);
    const board = element.closest(".workspace-board");
    if (board) observer.observe(board);
    window.addEventListener("resize", measure);
    // things above the card (tabs, notices) can arrive late and move it without resizing anything watched here
    const timers = [100, 400, 1000, 2500, 6000].map((delay) => window.setTimeout(measure, delay));
    const watch = window.setInterval(measure, 4000);
    return () => { observer.disconnect(); window.removeEventListener("resize", measure); timers.forEach(window.clearTimeout); window.clearInterval(watch); };
  }, []);
  return { ref, size };
}

export function Lanyard({ length, country }: { length: number; country: Country }) {
  const ribbon = (side: -1 | 1) => {
    const x = WIDTH / 2 + side * SPREAD, dx = -side * (SPREAD - 7); // from the top of the ribbon to the clip
    const long = Math.hypot(dx, length);
    const angle = -(Math.atan2(dx, length) * 180) / Math.PI;
    // marks are counted up from the clip, so a flag always sits where it can be seen
    const marks = Array.from({ length: Math.ceil(long / REPEAT) }, (_, i) => long - 46 - i * REPEAT).filter((y) => y > 14);
    return <g transform={`translate(${x} 0) rotate(${angle})`}>
      <rect className="idc-ribbon" x={-RIBBON / 2} y="-6" width={RIBBON} height={long + 8} />
      <path className="idc-stitch" d={`M${-RIBBON / 2 + 3} -6V${long}M${RIBBON / 2 - 3} -6V${long}`} />
      {marks.map((y) => <g key={y} transform={`translate(0 ${y}) rotate(90)`}>
        {country?.flag
          ? <><image href={country.flag} x="-13" y="-8.5" width="26" height="17" /><rect x="-13" y="-8.5" width="26" height="17" fill="none" stroke="#fff" strokeOpacity=".8" /></>
          : <text className="idc-strap-text" y="3">{(country?.name || "Olyxee").toUpperCase()}</text>}
        {y > 70 && <text className="idc-strap-text" x="-46" y="3">OLYXEE</text>}
      </g>)}
    </g>;
  };
  return <svg className="idc-lanyard" width={WIDTH} height={length} viewBox={`0 0 ${WIDTH} ${length}`} role="img" aria-label={country ? `Lanyard with the flag of ${country.name}` : "Lanyard"}>
    {ribbon(-1)}{ribbon(1)}
  </svg>;
}
