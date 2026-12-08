import { useState } from "react";
import { Download, RotateCw } from "lucide-react";
import { code128Bars } from "../shared/code128.mjs";
import { countryByCode, countryFromPhone } from "../shared/countries.mjs";
import { Lanyard, useLanyard } from "./Lanyard";

// Everyone's ID card, laid out like a badge with a front (photo, name, details) and a back (company logos and a Code
// 128 barcode of their number, for scanning at the office later). The card is valid at both companies, so both logos are
// on it. Its colour and pattern show the level. It hangs from the navigation bar on a lanyard carrying the flag of the
// holder's country, and swings when the page loads. Download and flip sit at the top; the download holds both sides.

export type IdCardLevel = "Executive" | "Manager" | "Employee" | "Intern";
export type IdCardPerson = { name: string; email: string; avatarUrl?: string; employeeNumber?: string; countryCode?: string; identityDocumentType?: "national_id" | "passport"; identityIssuingCountry?: string; contactDetails?: string };
type Props = { person: IdCardPerson; title: string; level: IdCardLevel; department?: string; avatar: React.ReactNode; onError: (message: string) => void; viewOnly?: boolean };

// gradient from the first colour to the second, text in the accent, and the pattern laid over the coloured shapes
const THEMES: Record<IdCardLevel, { from: string; to: string; accent: string; pattern: "squares" | "bubbles" | null }> = {
  Executive: { from: "#5c0610", to: "#c8102e", accent: "#b00d27", pattern: "squares" },
  Manager: { from: "#08214a", to: "#1558b0", accent: "#1250a3", pattern: "squares" },
  Employee: { from: "#16211c", to: "#46594f", accent: "#33463d", pattern: null },
  Intern: { from: "#0b7a43", to: "#f2b705", accent: "#0b7a43", pattern: "bubbles" },
};
// x, y, radius, filled — inside a 96 x 96 tile
const BUBBLES: [number, number, number, boolean][] = [[16, 18, 11, true], [58, 10, 5, false], [76, 40, 15, false], [34, 52, 6, true], [14, 78, 8, false], [56, 76, 10, true], [86, 86, 4, true], [44, 30, 3, false]];
const patternSvg = (kind: "squares" | "bubbles") => {
  const size = kind === "squares" ? 8 : 96;
  const shapes = kind === "squares"
    ? "<rect x='1' y='1' width='2.4' height='2.4' fill='#fff' fill-opacity='.34'/>"
    : BUBBLES.map(([x, y, r, filled]) => `<circle cx='${x}' cy='${y}' r='${r}' ${filled ? "fill='#fff' fill-opacity='.22'" : "fill='none' stroke='#fff' stroke-opacity='.45' stroke-width='1.5'"}/>`).join("");
  return `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${size}' height='${size}'>${shapes}</svg>`)}")`;
};
const QUIET = 10; // blank modules a scanner needs either side
const STATEMENT = "This card identifies its holder at Olyxee and Blackroid. If found, please return it to either company.";

const phoneOf = (person: IdCardPerson) => (/\+?\d[\d\s()-]{6,}/.exec(person.contactDetails || "")?.[0] || "").trim();
const detailsOf = (person: IdCardPerson, department?: string) => ([
  ["Company ID", person.employeeNumber], ["Document", person.identityDocumentType === "passport" ? "Passport" : "National ID"], ["Dept", department], ["Email", person.email], ["Phone", phoneOf(person)],
] as [string, string | undefined][]).map(([label, value]) => [label, label === "ID No" ? value || "—" : value] as const).filter((row): row is [string, string] => Boolean(row[1]));

function Barcode({ value }: { value: string }) {
  const code = code128Bars(value);
  if (!code) return null;
  return <svg viewBox={`0 0 ${code.width + QUIET * 2} 40`} preserveAspectRatio="none" role="img" aria-label={`Barcode ${value}`} shapeRendering="crispEdges">
    <rect width={code.width + QUIET * 2} height="40" fill="#fff" />
    {code.bars.map((bar: { x: number; width: number }) => <rect key={bar.x} x={bar.x + QUIET} y="2" width={bar.width} height="36" fill="#000" />)}
  </svg>;
}

const loadImage = (src: string) => new Promise<HTMLImageElement | null>((resolve) => {
  const image = new window.Image();
  if (!src.startsWith("data:")) image.crossOrigin = "anonymous";
  image.onload = () => resolve(image);
  image.onerror = () => resolve(null);
  image.src = src;
});

type CardData = Pick<Props, "person" | "title" | "level" | "department">;
const SIDE = { width: 640, height: 1016 }; // the shape of a standard ID badge
const GAP = 40;

/** The same tile the screen uses, drawn at twice the size for the picture. */
function patternTile(kind: "squares" | "bubbles") {
  const tile = document.createElement("canvas");
  tile.width = tile.height = kind === "squares" ? 16 : 192;
  const ctx = tile.getContext("2d")!;
  ctx.scale(2, 2);
  if (kind === "squares") { ctx.fillStyle = "rgba(255,255,255,.34)"; ctx.fillRect(1, 1, 2.4, 2.4); return tile; }
  for (const [x, y, r, filled] of BUBBLES) {
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    if (filled) { ctx.fillStyle = "rgba(255,255,255,.22)"; ctx.fill(); } else { ctx.strokeStyle = "rgba(255,255,255,.45)"; ctx.lineWidth = 1.5; ctx.stroke(); }
  }
  return tile;
}

/** Draws the front and back side by side. */
async function drawCard({ person, title, level, department }: CardData) {
  const { width, height } = SIDE;
  const canvas = document.createElement("canvas");
  canvas.width = width * 2 + GAP * 3; canvas.height = height + GAP * 2;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot draw the card.");
  const { from, to, accent, pattern } = THEMES[level];
  const font = (size: number, weight = 400) => `${weight} ${size}px -apple-system, "Segoe UI", Helvetica, Arial, sans-serif`;
  const fit = (text: string, max: number, size: number, weight: number) => { let s = size; do { ctx.font = font(s, weight); s -= 2; } while (ctx.measureText(text).width > max && s > 14); };
  const [mark, blackroid, photo] = await Promise.all([loadImage("/olyxee-mark.png"), loadImage("/blackroid-logo-dark.png"), person.avatarUrl ? loadImage(person.avatarUrl) : null]);
  /** Fills the current path with the level's colours and pattern. */
  const paintShape = (y0: number, y1: number) => {
    const gradient = ctx.createLinearGradient(0, y0, 0, y1);
    gradient.addColorStop(0, from); gradient.addColorStop(1, to);
    ctx.fillStyle = gradient; ctx.fill();
    const tile = pattern && ctx.createPattern(patternTile(pattern), "repeat");
    if (tile) { ctx.fillStyle = tile; ctx.fill(); }
  };
  const arc = (x: number, y: number, r: number, start: number, end: number) => {
    ctx.strokeStyle = "#fff"; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(x, y, r, start, end); ctx.stroke();
    ctx.fillStyle = "#fff"; for (const angle of [start, end]) { ctx.beginPath(); ctx.arc(x + r * Math.cos(angle), y + r * Math.sin(angle), 8, 0, Math.PI * 2); ctx.fill(); }
  };
  /** The white badge with its half circle at the foot; draws inside its own corner. */
  const side = (left: number, paint: () => void) => {
    ctx.save(); ctx.translate(left, GAP);
    ctx.beginPath(); ctx.roundRect(0, 0, width, height, 36); ctx.fillStyle = "#fff"; ctx.fill();
    ctx.strokeStyle = "#dfe5e2"; ctx.lineWidth = 2; ctx.stroke(); ctx.clip();
    ctx.textBaseline = "middle"; ctx.textAlign = "center";
    paint();
    ctx.beginPath(); ctx.arc(width / 2, height + 14, 134, Math.PI, Math.PI * 2); paintShape(height - 120, height);
    arc(width / 2, height + 14, 82, Math.PI * 1.22, Math.PI * 1.78);
    ctx.restore();
  };
  /** Both company logos on one line, centred. */
  const logos = (y: number, scale: number) => {
    ctx.font = font(30 * scale, 700);
    const markSize = 46 * scale, word = ctx.measureText("Olyxee").width, other = 150 * scale, space = 22 * scale;
    let x = (width - (markSize + 10 * scale + word + space * 2 + 2 + other)) / 2;
    if (mark) ctx.drawImage(mark, x, y - markSize / 2, markSize, markSize);
    x += markSize + 10 * scale;
    ctx.textAlign = "left"; ctx.fillStyle = "#111a16"; ctx.fillText("Olyxee", x, y); x += word + space;
    ctx.fillStyle = "#d5ddd9"; ctx.fillRect(x, y - markSize / 2, 2, markSize); x += 2 + space;
    if (blackroid) { const h = other * blackroid.naturalHeight / blackroid.naturalWidth; ctx.drawImage(blackroid, x, y - h / 2, other, h); }
    ctx.textAlign = "center";
  };

  side(GAP, () => {
    const cx = width / 2;
    ctx.beginPath(); ctx.roundRect(cx - 172, -40, 344, 482, [0, 0, 172, 172]); paintShape(0, 442);
    const cy = 280, radius = 128;
    arc(cx, cy, radius + 18, Math.PI * 1.18, Math.PI * 1.82);
    ctx.beginPath(); ctx.arc(cx, cy, radius + 6, 0, Math.PI * 2); ctx.fillStyle = "#fff"; ctx.fill();
    ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, radius, 0, Math.PI * 2); ctx.clip();
    if (photo) {
      const crop = Math.min(photo.naturalWidth, photo.naturalHeight);
      ctx.drawImage(photo, (photo.naturalWidth - crop) / 2, (photo.naturalHeight - crop) / 2, crop, crop, cx - radius, cy - radius, radius * 2, radius * 2);
    } else {
      ctx.fillStyle = "#e9eeeb"; ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
      ctx.fillStyle = accent; ctx.font = font(92, 700);
      ctx.fillText(person.name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase(), cx, cy);
    }
    ctx.restore();
    ctx.fillStyle = accent; fit(person.name.toUpperCase(), width - 80, 46, 800); ctx.fillText(person.name.toUpperCase(), cx, 505);
    ctx.fillStyle = "#3d4c45"; fit(title, width - 80, 28, 500); ctx.fillText(title, cx, 552);
    ctx.fillStyle = accent; ctx.font = font(20, 800); ctx.fillText(level.toUpperCase(), cx, 592);
    ctx.textAlign = "left";
    detailsOf(person, department).forEach(([label, value], index) => {
      const y = 650 + index * 44;
      ctx.fillStyle = "#111a16"; ctx.font = font(24, 700); ctx.fillText(label, 80, y); ctx.fillText(":", 190, y);
      ctx.fillStyle = "#3d4c45"; fit(value, width - 290, 24, 400); ctx.fillText(value, 214, y);
    });
    ctx.textAlign = "center";
    logos(848, 0.9);
  });

  side(width + GAP * 2, () => {
    const cx = width / 2;
    logos(170, 1.15);
    ctx.fillStyle = "#3d4c45"; ctx.font = font(28, 400);
    let line = "", y = 330;
    for (const word of STATEMENT.split(" ")) {
      if (line && ctx.measureText(`${line} ${word}`).width > width - 150) { ctx.fillText(line, cx, y); y += 44; line = word; }
      else line = line ? `${line} ${word}` : word;
    }
    ctx.fillText(line, cx, y);
    const code = person.employeeNumber ? code128Bars(person.employeeNumber) : null;
    if (code && person.employeeNumber) {
      const module = Math.floor((width - 100) / (code.width + QUIET * 2) * 10) / 10;
      const left = Math.round((width - (code.width + QUIET * 2) * module) / 2);
      ctx.fillStyle = "#000";
      for (const bar of code.bars as { x: number; width: number }[]) ctx.fillRect(left + (bar.x + QUIET) * module, 560, bar.width * module, 150);
      ctx.fillStyle = "#111a16"; ctx.font = font(28, 700); ctx.fillText(person.employeeNumber, cx, 748);
    }
    ctx.fillStyle = "#7b8983"; ctx.font = font(24, 500); ctx.fillText("olyxee.com", cx, 820);
  });
  return canvas;
}

function Logos() {
  return <span className="idc-logos"><span className="idc-brand"><img src="/olyxee-mark.png" alt="" /><b>Olyxee</b></span><img className="idc-blackroid" src="/blackroid-logo-dark.png" alt="Blackroid" /></span>;
}

let hasSwung = false; // the card swings once each time the page is loaded, not on every visit to Home

export function IdCard({ person, title, level, department, avatar, onError, viewOnly = false }: Props) {
  // a colleague's card swings every time it is opened, and cannot be downloaded from here
  const [swinging, setSwinging] = useState(() => viewOnly || !hasSwung);
  const { ref, size } = useLanyard();
  // the country they registered with their ID; until then, the dialling code of their number
  const country = countryByCode(person.countryCode) || countryFromPhone(person.contactDetails);
  const [busy, setBusy] = useState(false);
  const [back, setBack] = useState(false);
  const theme = THEMES[level];
  const style = { "--from": theme.from, "--to": theme.to, "--accent": theme.accent, "--pattern": theme.pattern ? patternSvg(theme.pattern) : "none" } as React.CSSProperties;
  const download = async () => {
    setBusy(true);
    try {
      const canvas = await drawCard({ person, title, level, department });
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("The card could not be created.");
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `Olyxee-ID-${(person.employeeNumber || person.name).replace(/[^A-Za-z0-9-]+/g, "-")}.png`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      onError(error instanceof Error ? error.message : "The card could not be downloaded.");
    } finally { setBusy(false); }
  };
  return <div className={`idc idc-${level.toLowerCase()}${back ? " is-back" : ""}`} style={style}>
    <div className="idc-actions">
      {!viewOnly && <button type="button" onClick={() => void download()} disabled={busy} aria-label="Download my ID card" title="Download card"><Download size={15} /></button>}
      <button type="button" onClick={() => setBack((value) => !value)} aria-pressed={back} aria-label="Flip card" title="Flip card"><RotateCw size={15} /></button>
    </div>
    <div className={`idc-hang${size ? swinging ? " is-swinging" : "" : " is-waiting"}`} style={{ "--reach": `${size?.reach || 0}px` } as React.CSSProperties}
      onAnimationEnd={(event) => { if (event.target === event.currentTarget) { if (!viewOnly) hasSwung = true; setSwinging(false); } }}>
    <div className="idc-strap" ref={ref}>{size && <Lanyard length={size.space + size.reach} country={country} />}</div>
    <div className="idc-clip" aria-hidden="true"><i /><b /></div>
    <div className="idc-holder">
    <div className="idc-badge">
    <div className="idc-flip">
      <div className="idc-face idc-front" aria-hidden={back}>
        <div className="idc-arch"><div className="idc-photo">{avatar}</div></div>
        <h2 className="idc-name">{person.name}</h2>
        <p className="idc-title">{title} · <b>{level}</b></p>
        <ul className="idc-details">{detailsOf(person, department).map(([label, value]) => <li key={label}><b>{label}</b><span title={value}>{value}</span></li>)}</ul>
        <Logos />
        <i className="idc-dome" />
      </div>
      <div className="idc-face idc-back" aria-hidden={!back}>
        <Logos />
        <p className="idc-statement">{STATEMENT}</p>
        {person.employeeNumber ? <figure className="idc-code"><Barcode value={person.employeeNumber} /><figcaption>{person.employeeNumber}</figcaption></figure> : <p className="idc-statement">Company ID not issued yet.</p>}
        <span className="idc-site">olyxee.com</span>
        <i className="idc-dome" />
      </div>
    </div>
    </div>
    </div>
    </div>
  </div>;
}
