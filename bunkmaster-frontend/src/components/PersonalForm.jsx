import { useState } from "react";
import { createPersonal } from "../api/sections";
import { todayISO } from "../utils/dates";

/** Sets up a space for one person. Nothing here is shared with a class. */
export default function PersonalForm({ taken, onCreated, onError }) {
  const [f, setF] = useState({ title: taken.includes("just me") ? "" : "Just me", semester: "", semesterStartDate: "", batchNumber: "1" });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function save(e) {
    e.preventDefault(); setBusy(true); onError(null);
    try { await onCreated((await createPersonal({ ...f, title: f.title.trim(), semester: f.semester.trim(), batchNumber: Number(f.batchNumber) })).section); } catch (err) { onError(err.message); setBusy(false); }
  }
  return (
    <form className="surface just-me" onSubmit={save}>
      <p>You add your own subjects, mark yourself and keep your notes here. No class rep and no join code, and nobody else can see it.</p>
      <div className="subj__edit">
        <div className="field"><label htmlFor="pm-t">Name</label><input id="pm-t" value={f.title} onChange={set("title")} maxLength={40} placeholder="Minor degree" required /></div>
        <div className="field"><label htmlFor="pm-s">Semester (optional)</label><input id="pm-s" value={f.semester} onChange={set("semester")} maxLength={40} placeholder="Semester 6" /></div>
        <div className="field"><label htmlFor="pm-d">Counting starts from</label><input id="pm-d" type="date" value={f.semesterStartDate} onChange={set("semesterStartDate")} required /></div>
        <div className="field"><label htmlFor="pm-b">Your lab batch</label><select id="pm-b" value={f.batchNumber} onChange={set("batchNumber")}>{[1, 2, 3, 4].map((b) => <option key={b} value={b}>Batch {b}</option>)}</select></div>
      </div>
      <p className="hint">Use the first day of your semester and catch up on the days you've missed marking, or <button type="button" className="btn--link just-me__today" onClick={() => setF({ ...f, semesterStartDate: todayISO() })}>start counting from today</button>. If your college has no lab batches, leave it on Batch 1.</p>
      <button className="btn btn--primary" disabled={busy}>{busy ? "Setting up…" : "Start tracking"}</button>
    </form>
  );
}
