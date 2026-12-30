import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { catchupAttendance } from "../api/attendance";
import { deletePersonal, updateMyBatch, updateSection } from "../api/sections";
import { formatFriendlyDate, todayISO } from "../utils/dates";

/** Name, start date and batch of a personal space */
export function PersonalInfo({ section, sectionId, onSaved, setError }) {
  const { activeMembership, refreshMe } = useAuth();
  const [f, setF] = useState({ title: section.name, semesterStartDate: String(section.semesterStartDate || "").slice(0, 10), batch: String(activeMembership.batchNumber) });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function save(e) {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      const r = await updateSection(sectionId, { title: f.title.trim(), semesterStartDate: f.semesterStartDate });
      if (Number(f.batch) !== activeMembership.batchNumber) await updateMyBatch(sectionId, Number(f.batch));
      await refreshMe(); onSaved(r.section);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  return (
    <form className="surface admin__card" onSubmit={save}><h3>Basics</h3>
      <div className="field"><label htmlFor="pi-t">Name</label><input id="pi-t" value={f.title} onChange={set("title")} maxLength={40} required /></div>
      <div className="field"><label htmlFor="pi-d">Counting starts from</label><input id="pi-d" type="date" value={f.semesterStartDate} onChange={set("semesterStartDate")} required /></div>
      <div className="field"><label htmlFor="pi-b">Your lab batch</label><select id="pi-b" value={f.batch} onChange={set("batch")}>{[1, 2, 3, 4].map((b) => <option key={b} value={b}>Batch {b}</option>)}</select></div>
      <button className="btn btn--primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
    </form>
  );
}

/** Joined late: fill in every unmarked lecture at once, then fix the odd ones on Today */
export function CatchUp({ section, sectionId, setError, flash, onDone }) {
  const { user } = useAuth();
  const [f, setF] = useState({ from: String(section.semesterStartDate || "").slice(0, 10), to: todayISO(), status: "attended" });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function save(e) {
    e.preventDefault(); setBusy(true); setError(null);
    try { const { updated } = await catchupAttendance(sectionId, user.id, f); flash(updated ? `${updated} ${updated === 1 ? "lecture" : "lectures"} marked as ${f.status}.` : "Every lecture in those dates is already marked."); if (updated) onDone(); } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  return (
    <form className="surface admin__card" onSubmit={save}><h3>Catch up on past days</h3>
      <p className="hint">Marks every lecture you haven't marked yet between these dates. Then go to Today, pick a date, and fix the ones that were different.</p>
      <div className="subj__edit">
        <div className="field"><label htmlFor="cu-f">From</label><input id="cu-f" type="date" max={todayISO()} value={f.from} onChange={set("from")} required /></div>
        <div className="field"><label htmlFor="cu-t">To</label><input id="cu-t" type="date" max={todayISO()} value={f.to} onChange={set("to")} required /></div>
        <div className="field"><label htmlFor="cu-s">Mark them as</label><select id="cu-s" value={f.status} onChange={set("status")}><option value="attended">Attended</option><option value="missed">Missed</option></select></div>
      </div>
      <button className="btn btn--primary" disabled={busy || f.from > f.to}>{busy ? "Marking…" : f.from && f.from <= f.to ? `Mark ${formatFriendlyDate(f.from)} to ${formatFriendlyDate(f.to)}` : "Mark them"}</button>
    </form>
  );
}

export function DeletePersonal({ section, sectionId, setError }) {
  const { refreshMe } = useAuth();
  const navigate = useNavigate();
  const [word, setWord] = useState(null);
  const [busy, setBusy] = useState(false);
  async function go(e) {
    e.preventDefault(); setBusy(true); setError(null);
    try { await deletePersonal(sectionId, word.trim()); await refreshMe(); navigate("/sections"); } catch (err) { setError(err.message); setBusy(false); }
  }
  return (
    <div className="surface admin__card"><h3>Delete this space</h3>
      <p>Removes {section.name} with its attendance, reminders, files and past semesters. Your account and any class you're in stay.</p>
      {word === null ? <button className="btn btn--ghost btn--sm" style={{ justifySelf: "start", marginTop: 12 }} onClick={() => setWord("")}>Delete {section.name}</button> : (
        <form className="today-row__flag" style={{ marginTop: 12 }} onSubmit={go}><input className="input" aria-label="Type DELETE to confirm" placeholder="Type DELETE. It can't be undone." value={word} onChange={(e) => setWord(e.target.value)} autoComplete="off" autoFocus />
          <button className="btn btn--danger btn--sm" disabled={busy || word.trim() !== "DELETE"}>{busy ? "Deleting…" : "Delete for good"}</button><button type="button" className="btn btn--link" onClick={() => setWord(null)}>Cancel</button></form>
      )}
    </div>
  );
}
