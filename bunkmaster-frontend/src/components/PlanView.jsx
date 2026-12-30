import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import Dots from "./Dots";
import { getPlan, setExamDate, setStudyTime, setTopicPrepared } from "../api/prep";
import { formatFriendlyDate, shiftDate, todayISO } from "../utils/dates";

const TIMES = [30, 45, 60, 90, 120, 150, 180, 240, 300, 360, 480, 600];
export const timeText = (m) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`);
const BASIS = { syllabus: "from the syllabus", notes: "from your notes", papers: "from past papers" };

/**
 * The plan is worked out by the server from what's left to do, so every change
 * here (ticking, a new date, more time) simply loads it again.
 * Pass `only` to show a single subject.
 */
export default function PlanView({ sectionId, subjects, only, compact = false, onChange }) {
  const [plan, setPlan] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setPlan(await getPlan(sectionId)); setError(null); } catch (err) { setError(err.message); }
  }, [sectionId]);
  useEffect(() => { load(); }, [load]);

  async function change(fn) {
    setBusy(true);
    try { await fn(); await load(); onChange?.(); } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  if (!plan) return error ? <div className="error-banner">{error}</div> : <p>Working out your plan…</p>;

  const mine = (x) => !only || x.subjectId === only;
  const dateOf = (id) => plan.examDates.find((d) => d.subjectId === id)?.date || "";
  const today = todayISO();
  const days = plan.days.map((d) => ({ ...d, items: d.items.filter(mine), revise: d.revise.filter(mine), exams: only ? d.exams.filter((n) => n === subjects.find((s) => s.id === only)?.name) : d.exams }))
    .filter((d) => d.items.length || d.revise.length || d.exams.length || d.date === today);
  const done = plan.doneToday.filter(mine);
  const left = plan.notFitting.filter(mine);
  const facts = plan.subjects.filter(mine);
  const tick = (x, prepared) => change(() => setTopicPrepared(sectionId, x.subjectId, x, prepared));
  const row = (x) => (
    <li key={x.subjectId + x.id}>
      <label className="check"><input type="checkbox" checked={Boolean(x.done)} disabled={busy} onChange={() => tick(x, !x.done)} /><span className={x.done ? "plan__done" : ""}>{x.title}</span></label>
      <span>{[!only && x.subject, timeText(x.minutes), x.readFrom && `${x.readFrom.title}, page ${x.readFrom.page}`].filter(Boolean).join(", ")}</span>
    </li>
  );

  if (compact) {
    const now = days.find((d) => d.date === today);
    if (!facts.length) return (
      <section className="dots-box night"><Dots words={["exams", "when?"]} /><h2>Tell me when they are</h2><p>Add your exam dates and you get a plan for every day until then.</p><div className="row"><Link className="btn btn--primary" to="/prep/plan">Add exam dates</Link></div></section>
    );
    const next = [...facts].sort((a, b) => a.daysLeft - b.daysLeft)[0];
    return (
      <section className="surface plan-today night">
        <Dots words={next.daysLeft === 0 ? ["today", "good luck"] : [`${next.daysLeft} ${next.daysLeft === 1 ? "day" : "days"}`]} />
        <p className="plan-today__next">{next.daysLeft === 0 ? `${next.name} is today.` : `until ${next.name}`}</p>
        <div className="page-head"><h2>Today's plan</h2><Link to="/prep/plan">Full plan</Link></div>
        {error && <div className="error-banner">{error}</div>}
        {now?.exams.length > 0 && <p>Exam today: {now.exams.join(", ")}</p>}
        {!now?.items.length && !done.length && !now?.revise.length ? <p>Nothing left for today.</p> : <ul>{done.map(row)}{now?.items.map(row)}</ul>}
        {now?.revise.length > 0 && <p>Revise {now.revise.map((r) => r.subject).join(" and ")} for tomorrow's exam.</p>}
      </section>
    );
  }

  return (
    <>
      {error && <div className="error-banner">{error}</div>}
      <div className="plan-settings">
        {(only ? subjects.filter((s) => s.id === only) : subjects).map((s) => (
          <div key={s.id} className="field"><label htmlFor={`exam-${s.id}`}>{only ? "Exam date" : `${s.name} exam`}</label>
            <input id={`exam-${s.id}`} type="date" min={shiftDate(today, 1)} value={dateOf(s.id)} disabled={busy} onChange={(e) => change(() => setExamDate(sectionId, s.id, e.target.value || null))} /></div>
        ))}
        <div className="field"><label htmlFor="study-time">Study time a day{only ? ", all subjects" : ""}</label>
          <select id="study-time" value={plan.minutesPerDay} disabled={busy} onChange={(e) => change(() => setStudyTime(sectionId, Number(e.target.value)))}>
            {[...new Set([...TIMES, plan.minutesPerDay])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{timeText(m)}</option>)}
          </select></div>
      </div>

      {!facts.length ? <p>{only ? "Set the exam date to get a day-by-day plan." : "Set at least one exam date to get a day-by-day plan."}</p> : (
        <>
          <ul className="plan-facts">
            {facts.map((f) => (
              <li key={f.subjectId}><strong>{only ? `${f.daysLeft} ${f.daysLeft === 1 ? "day" : "days"} left` : `${f.name}: ${f.daysLeft} ${f.daysLeft === 1 ? "day" : "days"} left`}</strong>
                <span>{f.total ? `${f.done} of ${f.total} topics done, ${BASIS[f.basis] || ""}` : <>No topics yet. <Link to={`/prep/${f.subjectId}`}>Upload a syllabus, notes or papers</Link></>}</span></li>
            ))}
          </ul>
          {left.length > 0 && (
            <div className="plan-warn">
              <strong>{left.length} {left.length === 1 ? "topic doesn't" : "topics don't"} fit before the exam.</strong>
              <p>{plan.minutesNeeded ? `${timeText(plan.minutesNeeded)} a day would cover everything.` : "Even 12 hours a day wouldn't cover everything, so focus on what's planned."} The least likely topics are left out first.</p>
              <details><summary>See what's left out</summary><ul>{left.map((x) => <li key={x.subjectId + x.id}>{x.title}{!only && `, ${x.subject}`}</li>)}</ul></details>
            </div>
          )}
          <ol className="plan">
            {days.map((d) => (
              <li key={d.date} className={d.date === today ? "is-today" : ""}>
                <strong>{d.date === today ? "Today" : formatFriendlyDate(d.date)}</strong>
                <div>
                  {d.exams.map((n) => <p key={n} className="plan__exam">{n} exam</p>)}
                  {d.revise.map((r) => <p key={r.subjectId}>Revise {r.subject}, and write a practice paper if you can.</p>)}
                  {(d.items.length > 0 || (d.date === today && done.length > 0)) && <ul>{d.date === today && done.map(row)}{d.items.map(row)}</ul>}
                  {d.date === today && !d.items.length && !done.length && !d.revise.length && !d.exams.length && <p>Nothing planned today.</p>}
                </div>
              </li>
            ))}
          </ol>
          <p className="hint">The plan adjusts itself. If you miss a day, the topics move forward; if you finish early, tomorrow gets lighter.</p>
        </>
      )}
    </>
  );
}
