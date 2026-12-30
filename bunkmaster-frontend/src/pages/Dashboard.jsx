import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { getStats, syncAttendance } from "../api/attendance";
import { saveTarget } from "../api/everyday";
import { ApiError } from "../api/client";
import SubjectTicket from "../components/SubjectTicket";
import AttendanceGauge from "../components/AttendanceGauge";
import { getQuip, getZone } from "../utils/quips";
import { Link } from "react-router-dom";
import AskBar from "../components/AskBar";
import Dots from "../components/Dots";
import { Count, Fill, Pen, Words } from "../components/motion";
import "../styles/page.css";
import "./Prep.css";
import "./Dashboard.css";

const DEFAULT_TARGET = 75;

export default function Dashboard() {
  const { activeSectionId, activeMembership, user, patchMembership, isPast, isClassAdmin } = useAuth();
  const target = activeMembership?.targetPercent ?? DEFAULT_TARGET;
  const [typed, setTyped] = useState(String(target));
  useEffect(() => { setTyped(String(target)); }, [target, activeSectionId]);
  const [stats, setStats]   = useState([]);
  const [loading, setLoading]   = useState(true);
  const [syncing, setSyncing]   = useState(false);
  const [error, setError]       = useState(null);

  const load = useCallback(async () => {
    if (!activeSectionId) return;
    setLoading(true);
    setError(null);
    try {
      const data = await getStats(activeSectionId, target);
      setStats(data.stats);
    } catch (err) {
      if (err instanceof ApiError && err.status === 400 && /semesterStartDate/i.test(err.message)) {
        setError("Your CR/SR hasn't set a semester start date yet. Head to Admin → Section to set it.");
      } else {
        setError(err.message);
      }
    } finally {
      setLoading(false);
    }
  }, [activeSectionId, target]);

  useEffect(() => { load(); }, [load]);

  // Saved once they finish typing, and remembered on every device
  async function commitTarget() {
    const n = Math.round(Number(typed));
    if (typed.trim() === "" || !Number.isFinite(n) || n < 1 || n > 100) { setTyped(String(target)); return; }
    if (n === target) { setTyped(String(n)); return; }
    setError(null);
    try { await saveTarget(activeSectionId, n); patchMembership(activeSectionId, { targetPercent: n }); } catch (err) { setError(err.message); setTyped(String(target)); }
  }

  async function handleSync() {
    setSyncing(true); setError(null);
    try { await syncAttendance(activeSectionId); await load(); }
    catch (err) { setError(err.message); }
    finally { setSyncing(false); }
  }

  // Derived overall stats
  const overall = useMemo(() => {
    if (!stats.length) return { pct: 0, attended: 0, conducted: 0, safe: 0, atRisk: 0 };
    const attended  = stats.reduce((a, s) => a + s.attended, 0);
    const conducted = stats.reduce((a, s) => a + s.conducted, 0);
    const pct = conducted > 0 ? (attended / conducted) * 100 : 0;
    const safe  = stats.filter((s) => s.conducted > 0 && s.attended * 100 >= target * s.conducted).length;
    const atRisk= stats.filter((s) => s.conducted > 0 && s.attended * 100 < target * s.conducted).length;
    return { pct, attended, conducted, safe, atRisk };
  }, [stats, target]);

  const zone  = getZone(overall.pct, target);
  const quip  = useMemo(() => stats.length ? (overall.conducted ? getQuip(overall.pct, target) : "Clean slate.") : "Add subjects to get started.", [overall.pct, overall.conducted, target, stats.length]);

  const greeting = () => {
    const h = new Date().getHours();
    if (h < 12) return "Good morning";
    if (h < 17) return "Good afternoon";
    return "Good evening";
  };

  // One sentence that says what to do about it
  const low = stats.filter((s) => s.conducted > 0 && s.attended * 100 < target * s.conducted).sort((a, b) => a.percentage - b.percentage);
  const names = low.slice(0, 3).map((s) => s.name);
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
  const verdict = !overall.conducted ? "No classes counted yet. Your numbers start with the first one."
    : low.length ? `${list} ${names.length > 1 ? "are" : "is"} below ${target}%.${low.length > 3 ? ` So are ${low.length - 3} more.` : ""} Go to ${names.length > 1 ? "those" : "that one"} first.`
      : `Every subject is above ${target}%. You've earned some room. Spend it wisely.`;

  // What the dots spell: the short version of the verdict
  const semester = activeMembership?.section?.semester?.toLowerCase();
  const word = !overall.conducted ? [semester || "day one", "0 bunks"] : low.length ? ["show up", `${low.length} at risk`] : ["relax", `${overall.safe} safe`];
  const empty = !loading && !error && stats.length === 0;

  return (
    <div className="app-shell dash">
      <div className="dash-top">
        <Words as="p" className="dash-hello">{`${greeting()}${user ? `, ${user.name.split(" ")[0]}` : ""}`}</Words>
        <div className="dash-top__actions">
          <label className="dash-target">My target
            <input type="number" inputMode="numeric" min="1" max="100" value={typed} disabled={isPast} onChange={(e) => setTyped(e.target.value)} onBlur={commitTarget} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} aria-label="My target percentage" />%
          </label>
          {!isPast && <button className="btn btn--ghost" onClick={handleSync} disabled={syncing}>{syncing ? "Syncing…" : "Sync"}</button>}
        </div>
      </div>

      {error && <div className="error-banner">{error}</div>}
      <AskBar />

      {!empty && <section className={`dash-hero dash-hero--${zone}`}>
        <div>
          <h1 className="dash-hero__pct"><span className="sr-only">Overall attendance </span><Count value={overall.pct} decimals={1} /><i>%</i>
            {overall.conducted > 0 && <Pen mark="circle" color={overall.pct >= target ? "green" : "red"} width={3.2} delay={650} />}</h1>
          <p className="dash-hero__label">Overall attendance</p>
          <p className="dash-hero__quip">{quip}</p>
        </div>
        {overall.conducted > 0 && <AttendanceGauge percentage={overall.pct} target={target} size="lg" />}
      </section>}

      {stats.length > 0 && (
        <dl className="dash-counts">
          {[["Attended", overall.attended], ["Held so far", overall.conducted], [overall.safe === 1 ? "Subject safe" : "Subjects safe", overall.safe, "go"], ["At risk", overall.atRisk, overall.atRisk ? "signal" : ""]].map(([k, v, c]) => (
            <div key={k}><dd className={c ? `text-${c}` : ""}><Count value={v} /></dd><dt>{k}</dt></div>
          ))}
        </dl>
      )}

      {loading ? (
        <p className="text-ghost">Loading your stats…</p>
      ) : stats.length === 0 && !error ? (
        <section className="dots-box night" style={{ marginTop: 26 }}>
          <Dots words={word} />
          <h2>No subjects yet</h2>
          {isClassAdmin ? (
            <><p>Upload the timetable and the subjects and teachers come with it.</p>
              <div className="row"><Link className="btn btn--primary" to="/timetable/upload">Upload timetable</Link><Link className="btn btn--ghost" to="/admin">Add subjects by hand</Link></div></>
          ) : <p>Your class rep hasn't added this semester's subjects. Your attendance shows up here as soon as they do.</p>}
        </section>
      ) : stats.length > 0 && (
        <section className="dash-subjects night bleed">
          <Dots words={word} />
          <Fill className="dash-verdict fill--wide">{verdict}</Fill>
          <Words as="h2">Subject by subject</Words>
          <ul>{stats.map((s) => <SubjectTicket key={s.subjectId} stat={s} target={target} />)}</ul>
        </section>
      )}

      {!loading && stats.length > 0 && !isPast && (
        <section className="dash-next">
          <span className="dash-next__line"><Words as="h2">Exams don't bunk.</Words><Pen mark="underline" color="yellow" width={8} delay={500} /></span>
          <p>See what keeps getting asked, and what to study today.</p>
          <div className="row"><Link className="btn btn--primary" to="/prep">Open exam prep</Link><Link className="btn btn--ghost" to="/today">Mark today's classes</Link></div>
        </section>
      )}
    </div>
  );
}
