import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Bell, X } from "lucide-react";
import type { Notice } from "./data";
import "./notifications.css";

// Notifications that are hard to miss: a large red count on a ringing bell, a banner that slides in when something is
// waiting or arrives, and a list in which what is new stands out.

const SHOWN = 10;
let announced = false; // the "you have notifications" banner appears once per page load

export function NotificationPopover({ notices, open, onToggle }: { notices: Notice[]; open: boolean; onToggle: () => void }) {
  const unread = notices.filter((item) => !item.read);
  const count = unread.length;
  // opening marks everything read, so remember what was new to keep it highlighted while the list is open
  const [fresh, setFresh] = useState<string[]>([]);
  const toggle = () => { if (!open) setFresh(unread.map((item) => item.id)); setBanner(null); onToggle(); };

  const [banner, setBanner] = useState<{ title: string; body: string; leaving?: boolean } | null>(null);
  const latest = useRef(unread);
  latest.current = unread;
  const known = useRef<number | null>(null);
  const announce = () => {
    const list = latest.current;
    if (!list.length) return;
    setBanner(list.length === 1 ? { title: list[0].title, body: list[0].body } : { title: `${list.length} new notifications`, body: list[0].title });
  };
  // after the greeting has had its turn
  useEffect(() => {
    if (announced) return;
    const timer = window.setTimeout(() => { announced = true; known.current = latest.current.length; announce(); }, 4600);
    return () => window.clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (known.current !== null && count > known.current && !open) announce();
    if (known.current !== null) known.current = count;
  }, [count]);
  useEffect(() => {
    if (!banner) return;
    const timer = window.setTimeout(() => setBanner(banner.leaving ? null : { ...banner, leaving: true }), banner.leaving ? 420 : 6500);
    return () => window.clearTimeout(timer);
  }, [banner]);

  const label = count ? `${count} unread notifications` : "Notifications";
  return <div className="notification-wrap">
    <button className={`notification-trigger${count ? " has-unread" : ""}`} title={label} aria-label={label} aria-expanded={open} aria-haspopup="dialog" onClick={toggle}>
      <Bell size={22} />
      {count > 0 && <span className="notification-count" key={count}>{count > 99 ? "99+" : count}</span>}
    </button>
    {open && <div className="notification-popover" role="dialog" aria-label="Notifications">
      <div className="notification-head"><div><b>Notifications</b><span>{fresh.length ? `${fresh.length} new · ${notices.length} in total` : `${notices.length} updates`}</span></div><button className="close" onClick={onToggle} aria-label="Close notifications"><X size={16} /></button></div>
      <div className="notification-list">
        {notices.slice(0, Math.max(SHOWN, fresh.length)).map((item) => <div className={`notification-item${fresh.includes(item.id) || !item.read ? " is-new" : ""}`} key={item.id}>
          <div className={`notification-mark ${fresh.includes(item.id) || !item.read ? "" : "read"}`} />
          <div><b>{item.title}</b><p>{item.body}</p><span>{item.time}</span></div>
        </div>)}
        {!notices.length && <div className="empty"><strong>All clear</strong>No notifications need your attention.</div>}
      </div>
    </div>}
    {banner && !open && createPortal(<div className={`notice-banner${banner.leaving ? " leaving" : ""}`} role="status">
      <button type="button" className="notice-banner-open" onClick={toggle}>
        <i><Bell size={19} /></i>
        <span><small><b>Olyxee Ops</b><em>now</em></small><strong>{banner.title}</strong><span>{banner.body}</span></span>
      </button>
      <button type="button" className="notice-banner-close" onClick={() => setBanner({ ...banner, leaving: true })} aria-label="Dismiss"><X size={13} /></button>
    </div>, document.body)}
  </div>;
}
