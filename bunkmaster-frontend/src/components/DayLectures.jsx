import { useAuth } from "../context/AuthContext";
import { useEffect, useState } from "react";
import { createAnnouncement } from "../api/announcements";
import { createExtraLecture } from "../api/extraLectures";
import { listSubjects } from "../api/subjects";
import { formatFriendlyDate, TIME_SLOTS } from "../utils/dates";
import "./Everyday.css";

const TIMES = TIME_SLOTS.filter((t) => t !== "BREAK");
let nextId = 1;

/** Say what is really being taught on a day: tap the subjects, times fill themselves in */
export default function DayLectures({ sectionId, startDate, onDone, onClose }) {
  const { isPersonal } = useAuth();
  const [subjects, setSubjects] = useState(null);
  const [date, setDate] = useState(startDate);
  const [rows, setRows] = useState([]);
  const [notify, setNotify] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => { listSubjects(sectionId).then((r) => setSubjects(r.subjects)).catch((e) => setError(e.message)); }, [sectionId]);

  const patch = (id, p) => setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...p } : r)));
  // The next hour after the last one picked, else the first that's free
  function add(s) {
    setRows((prev) => {
      const used = new Set(prev.map((r) => r.time)), last = prev.length ? TIMES.indexOf(prev[prev.length - 1].time) : -1;
      const time = TIMES.slice(last + 1).find((t) => !used.has(t)) || TIMES.find((t) => !used.has(t)) || "";
      return [...prev, { id: nextId++, subject: s, time, batch: "", room: "" }];
    });
  }
  async function save(e) {
    e.preventDefault();
    const list = [...rows].sort((a, b) => a.time.localeCompare(b.time)), twice = list.find((r, i) => list.some((x, j) => j > i && x.subject.id === r.subject.id && x.time === r.time && x.batch === r.batch));
    if (twice) { setError(`${twice.subject.name} is there twice at ${twice.time || "no time"}. Change one of the times.`); return; }
    setBusy(true); setError(null);
    try {
      for (const r of list) { await createExtraLecture(sectionId, { date, subjectId: r.subject.id, startTime: r.time || undefined, batchNumber: r.batch ? Number(r.batch) : undefined, reason: r.room.trim() || undefined }); setRows((prev) => prev.filter((x) => x.id !== r.id)); }
      if (notify) await createAnnouncement(sectionId, { type: "notice", date, title: `Lectures on ${formatFriendlyDate(date)}`, body: list.map((r) => `${r.time ? `${r.time} ` : ""}${r.subject.name}${r.batch ? ` (batch ${r.batch})` : ""}${r.room.trim() ? `, ${r.room.trim()}` : ""}`).join("\n") });
      onDone(`${list.length} ${list.length === 1 ? "lecture" : "lectures"} added for ${formatFriendlyDate(date)}.`, date);
    } catch (err) { setError(err.message); setBusy(false); }
  }

  return (
    <form className="surface change" onSubmit={save}>
      <div className="change__top"><h2>What's being taught?</h2><button type="button" className="btn btn--ghost btn--sm" onClick={onClose}>Close</button></div>
      {error && <div className="error-banner" role="alert">{error}</div>}
      <div className="field"><label htmlFor="dl-date">Day</label><input id="dl-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></div>
      <div><p className="label" style={{ marginBottom: 8 }}>Tap each lecture, in order. Tap twice for two hours.</p>
        <div className="chips">{subjects?.map((s) => <button key={s.id} type="button" onClick={() => add(s)}>{s.name}</button>)}{subjects?.length === 0 && <p>No subjects yet. Add them in {isPersonal ? "Set up" : "Admin"}.</p>}</div></div>
      {rows.length > 0 && (
        <ul className="picked">{rows.map((r) => (
          <li key={r.id}><strong>{r.subject.name}</strong>
            <select className="input" aria-label={`Time of ${r.subject.name}`} value={r.time} onChange={(e) => patch(r.id, { time: e.target.value })}><option value="">No time</option>{TIMES.map((t) => <option key={t}>{t}</option>)}</select>
            {!isPersonal && <select className="input" aria-label={`Who has ${r.subject.name}`} value={r.batch} onChange={(e) => patch(r.id, { batch: e.target.value })}><option value="">Whole class</option>{[1, 2, 3, 4].map((b) => <option key={b} value={b}>Batch {b}</option>)}</select>}
            <input className="input" aria-label={`Room of ${r.subject.name}`} placeholder="Room or link" maxLength={200} value={r.room} onChange={(e) => patch(r.id, { room: e.target.value })} />
            <button type="button" className="btn btn--link" onClick={() => setRows(rows.filter((x) => x.id !== r.id))}>Remove</button></li>
        ))}</ul>
      )}
      {!isPersonal && <label className="check"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />Post it on the notice board too</label>}
      <button className="btn btn--primary" disabled={busy || !rows.length}>{busy ? "Adding…" : rows.length ? `Add ${rows.length} ${rows.length === 1 ? "lecture" : "lectures"}` : "Add lectures"}</button>
    </form>
  );
}
