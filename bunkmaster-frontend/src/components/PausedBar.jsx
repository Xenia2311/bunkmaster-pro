import { useAuth } from "../context/AuthContext";
import { useState } from "react";
import { resumeTimetable } from "../api/everyday";
import { formatFriendlyDate, todayISO } from "../utils/dates";
import "./Everyday.css";

/** Shown while the class isn't following its timetable */
export default function PausedBar({ sectionId, from, canEdit, onResumed, onError }) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(todayISO());
  const { isPersonal } = useAuth();
  const [busy, setBusy] = useState(false);
  async function resume(e) {
    e.preventDefault(); setBusy(true); onError(null);
    try { await resumeTimetable(sectionId, date); onResumed(`The timetable counts again from ${formatFriendlyDate(date)}.`); } catch (err) { onError(err.message); setBusy(false); }
  }
  return (
    <div className="paused">
      <p><strong>{from > todayISO() ? `The timetable stops on ${formatFriendlyDate(from)}.` : `Not following the timetable since ${formatFriendlyDate(from)}.`}</strong> Only lectures {isPersonal ? "you add" : "your class rep adds"} count.</p>
      {canEdit && !open && <button className="btn btn--ghost btn--sm" onClick={() => setOpen(true)}>Follow it again</button>}
      {open && <form className="row" onSubmit={resume}><label htmlFor="resume">From</label><input id="resume" className="input" style={{ width: "auto" }} type="date" value={date} onChange={(e) => setDate(e.target.value)} required /><button className="btn btn--primary btn--sm" disabled={busy}>{busy ? "Saving…" : "Follow it again"}</button><button type="button" className="btn btn--link" onClick={() => setOpen(false)}>Cancel</button></form>}
    </div>
  );
}
