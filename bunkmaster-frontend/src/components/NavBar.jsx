import { useEffect, useRef, useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import Brand from "./Brand";
import "./NavBar.css";

const MAIN = [
  { to: "/",          label: "Dashboard", icon: "M4 13a8 8 0 0 1 16 0M12 13l4-4M4 17h16" },
  { to: "/today",     label: "Today",     icon: "M5 12.5l4.5 4.5L19 7" },
  { to: "/prep",      label: "Exam prep", icon: "M4 20l1-4L16 5l3 3L8 19l-4 1zM13.5 7.5l3 3" },
  { to: "/timetable", label: "Timetable", icon: "M4 6h16v14H4zM4 10h16M9 10v10M15 10v10M8 3v4M16 3v4" },
];
const MORE = [
  { to: "/notices",       label: "Notices" },
  { to: "/members",       label: "Members" },
  { to: "/cancellations", label: "Reschedules" },
];
const CR_ITEMS = [
  { to: "/assistant",      label: "Assistant" },
  { to: "/extra-lectures", label: "Extra lectures" },
  { to: "/admin",          label: "Admin" },
  { to: "/bulk-import",    label: "Import" },
];
const PERSONAL = [
  { to: "/notices",        label: "Reminders" },
  { to: "/extra-lectures", label: "Extra lectures" },
  { to: "/cancellations",  label: "Reschedules" },
  { to: "/assistant",      label: "Assistant" },
  { to: "/admin",          label: "Set up" },
];
const ACCOUNT = [
  { to: "/sections",        label: "Sections" },
  { to: "/change-password", label: "Password" },
];

export default function NavBar() {
  const { user, activeMembership, memberships, switchSection, logout, isClassAdmin, isPast, isPersonal } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [away, setAway] = useState(false);
  const menu = useRef(null);

  // The bar steps aside while reading down the page, and comes back on the way up
  useEffect(() => {
    let last = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      if (Math.abs(y - last) < 8) return;
      setAway(y > last && y > 140); last = y;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  useEffect(() => { setOpen(false); setAway(false); }, [pathname]);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (e.key === "Escape" || (e.type === "pointerdown" && !e.target.closest("[data-menu]"))) setOpen(false); };
    document.addEventListener("pointerdown", close); document.addEventListener("keydown", close);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", close); };
  }, [open]);

  if (!user || user.mustChangePassword) return null;

  const current = memberships.filter((m) => !m.section.archivedAt);
  const more = isPersonal ? PERSONAL.filter((i) => isClassAdmin || ["/notices", "/cancellations"].includes(i.to)) : [...MORE, ...(isClassAdmin ? CR_ITEMS : [])];
  const inMore = [...more, ...ACCOUNT].some((i) => pathname.startsWith(i.to));
  const link = (cls) => ({ isActive }) => `${cls}${isActive ? ` ${cls}--active` : ""}`;

  return (
    <>
      <header className={`navbar ${away && !open ? "navbar--away" : ""}`}>
        <div className="navbar__inner">
          <button className="navbar__brand" aria-label="BunkMaster, go to the dashboard" onClick={() => navigate("/")}>
            <Brand sub={activeMembership ? [activeMembership.section.name, activeMembership.section.semester].filter(Boolean).join(", ") : null} />
          </button>

          {current.length > 1 && (
            <select className="navbar__section-select" value={activeMembership?.sectionId || ""} onChange={(e) => switchSection(e.target.value)} aria-label="Switch section">
              {(isPast ? [activeMembership, ...current] : current).map((m) => <option key={m.sectionId} value={m.sectionId}>{[m.section.name, m.section.semester].filter(Boolean).join(", ")}</option>)}
            </select>
          )}

          <nav className="navbar__links" aria-label="Main">
            {MAIN.map((i) => <NavLink key={i.to} to={i.to} end={i.to === "/"} className={link("navbar__link")}>{i.label}</NavLink>)}
          </nav>
          <button data-menu className={`navbar__more ${inMore ? "navbar__more--active" : ""}`} aria-expanded={open} aria-controls="more-menu" onClick={() => setOpen((v) => !v)}>
            More <span aria-hidden="true" className="navbar__plus" />
          </button>
        </div>
      </header>

      {open && (
        <div className="more" id="more-menu" data-menu ref={menu}>
          <nav aria-label="More pages">
            {more.map((i) => <NavLink key={i.to} to={i.to} className={link("more__big")}>{i.label}</NavLink>)}
          </nav>
          <div className="more__small">
            {ACCOUNT.map((i) => <NavLink key={i.to} to={i.to} className={link("more__link")}>{i.label}</NavLink>)}
            <button className="more__link" onClick={() => { setOpen(false); logout(); }}>Log out</button>
          </div>
        </div>
      )}

      <nav className="bottom-nav" aria-label="Main">
        {MAIN.map((i) => (
          <NavLink key={i.to} to={i.to} end={i.to === "/"} className={link("bottom-nav__item")}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={i.icon} /></svg><span>{i.label}</span>
          </NavLink>
        ))}
        <button data-menu className={`bottom-nav__item ${inMore ? "bottom-nav__item--active" : ""}`} aria-expanded={open} aria-controls="more-menu" onClick={() => setOpen((v) => !v)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14M5 12h14M5 16h9" /></svg><span>More</span>
        </button>
      </nav>
    </>
  );
}
