import { useAuth } from "../context/AuthContext";
import { useCallback, useEffect, useState } from "react";
import { getDayChanges, pauseTimetable, saveDayChange, saveRooms, undoDayOff } from "../api/everyday";
import { formatFriendlyDate, TIME_SLOTS } from "../utils/dates";
import "./Everyday.css";

const MODES = [["day", "No college"], ["teacher", "A teacher is away"], ["from", "Off from a certain time"], ["pick", "Choose classes"], ["room", "Room changed"], ["stop", "We've stopped following the timetable"]];
const idOf = (c) => `${c.timetableSlotId}|${c.subjectId}|${c.batchNumber || ""}`;

/** The rep's "something changed" panel: shows exactly what goes before anything happens */
export default function DayChange({ sectionId, startDate, onDone, onClose }) {
  const { isPersonal } = useAuth();
  const [date, setDate] = useState(startDate);
  const [day, setDay] = useState(null);
  const [mode, setMode] = useState("day");
  const [teacher, setTeacher] = useState("");
  const [from, setFrom] = useState("");
  const [picked, setPicked] = useState(new Set());
  const [rooms, setRooms] = useState({}); // class → what is typed
  const [reason, setReason] = useState("");
  const [notify, setNotify] = useState(!isPersonal);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setDay(null); setError(null); setPicked(new Set()); setTeacher(""); setFrom(""); setRooms({});
    if (!date) return;
    try { setDay(await getDayChanges(sectionId, date)); } catch (err) { setError(err.message); }
  }, [sectionId, date]);
  useEffect(() => { load(); }, [load]);

  const classes = day?.classes || [], open = classes.filter((c) => !c.cancelled);
  const teachers = [...new Set(open.map((c) => c.teacher).filter(Boolean))].sort();
  const choose = (test) => setPicked(new Set(open.filter(test).map(idOf)));
  const chosen = open.filter((c) => picked.has(idOf(c)));
  const moved = open.filter((c) => rooms[idOf(c)] !== undefined && rooms[idOf(c)].trim() !== (c.roomNow || ""));
  const label = date ? formatFriendlyDate(date) : "";

  function changeMode(m) { setMode(m); setPicked(new Set()); setTeacher(""); setFrom(""); setError(null); }
  const toggle = (c) => setPicked((p) => { const n = new Set(p); if (!n.delete(idOf(c))) n.add(idOf(c)); return n; });

  async function save(e) {
    e.preventDefault();
    setBusy(true); setError(null);
    if (mode === "room") {
      try {
        const r = await saveRooms(sectionId, date, moved.map((c) => ({ timetableSlotId: c.timetableSlotId, subjectId: c.subjectId, batchNumber: c.batchNumber, room: rooms[idOf(c)].trim() })), notify);
        onDone(r.changed ? `${r.changed} ${r.changed === 1 ? "room" : "rooms"} updated for ${label}. It shows on Today.` : "Those rooms were already set.");
      } catch (err) { setError(err.message); setBusy(false); }
      return;
    }
    if (mode === "stop") {
      try { await pauseTimetable(sectionId, date); onDone(`The timetable is off from ${label}. Add each day's lectures as they happen.`); } catch (err) { setError(err.message); setBusy(false); }
      return;
    }
    try {
      const r = await saveDayChange(sectionId, { date, reason: reason.trim(), notify, ...(mode === "day" ? { wholeDay: true } : { classes: chosen.map(({ timetableSlotId, subjectId, batchNumber }) => ({ timetableSlotId, subjectId, batchNumber })) }) });
      onDone(mode === "day" ? `${label} is marked as no college. It won't count towards attendance.` : `${r.cancelled} ${r.cancelled === 1 ? "class" : "classes"} cancelled on ${label}.`);
    } catch (err) { setError(err.message); setBusy(false); }
  }
  async function undo() {
    setBusy(true); setError(null);
    try { await undoDayOff(sectionId, date); onDone(`College is back on for ${label}.`); } catch (err) { setError(err.message); setBusy(false); }
  }

  return (
    <form className="surface change" onSubmit={save}>
      <div className="change__top"><h2>What changed?</h2><button type="button" className="btn btn--ghost btn--sm" onClick={onClose}>Close</button></div>
      {error && <div className="error-banner" role="alert">{error}</div>}
      <div className="field change__date"><label htmlFor="ch-date">Day</label><input id="ch-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></div>

      {!day ? !error && <p className="text-ghost">Loading that day…</p> : day.holiday ? (
        <div className="change__off"><p><strong>{label} is already off:</strong> {day.holiday.name}.</p>
          <button type="button" className="btn btn--primary" onClick={undo} disabled={busy}>College is on after all</button></div>
      ) : (
        <>
          <fieldset className="kinds"><legend className="label">Pick one</legend>
            {MODES.map(([id, text]) => <label key={id} className={mode === id ? "is-on" : ""}><input type="radio" name="change" checked={mode === id} onChange={() => changeMode(id)} />{text}</label>)}
          </fieldset>

          {mode === "stop" ? (
            <>
              <p>From {label}, nothing on the timetable counts. You add the lectures that really happen, and only those count. Marks from before stay, and you can go back to the timetable any time.</p>
              <button className="btn btn--primary" disabled={busy}>{busy ? "Saving…" : `Stop from ${label}`}</button>
            </>
          ) : mode === "room" && open.length ? (
            <>
              <fieldset className="change__list change__rooms"><legend className="label">Type the new room next to a class. It's only for {label}.</legend>
                {open.map((c) => (
                  <div key={idOf(c)}><b>{TIME_SLOTS[c.slotIndex]}</b><span>{c.subject}{c.batchNumber ? `, batch ${c.batchNumber}` : ""}{c.room && <small>Usually {c.room}</small>}</span>
                    <input className="input" aria-label={`Room for ${c.subject} at ${TIME_SLOTS[c.slotIndex]}${c.batchNumber ? `, batch ${c.batchNumber}` : ""}`} placeholder="New room" maxLength={60} value={rooms[idOf(c)] ?? c.roomNow ?? ""} onChange={(e) => setRooms({ ...rooms, [idOf(c)]: e.target.value })} /></div>
                ))}
              </fieldset>
              {!isPersonal && <label className="check"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />Post it on the notice board too</label>}
              <button className="btn btn--primary" disabled={busy || !moved.length}>{busy ? "Saving…" : moved.length ? `Update ${moved.length} ${moved.length === 1 ? "room" : "rooms"}` : "Update rooms"}</button>
            </>
          ) : mode !== "day" && !open.length ? <p>{classes.length ? "Every class that day is already cancelled." : "There are no classes on the timetable that day."}</p> : (
            <>
              {mode === "teacher" && (teachers.length ? (
                <div className="field"><label htmlFor="ch-t">Who is away?</label>
                  <select id="ch-t" value={teacher} onChange={(e) => { setTeacher(e.target.value); choose((c) => c.teacher === e.target.value); }}>
                    <option value="">Choose a teacher</option>{teachers.map((t) => <option key={t}>{t}</option>)}</select></div>
              ) : <p className="text-caution">No teacher names are saved for that day yet. Add them in Admin, or use "Choose classes".</p>)}
              {mode === "from" && (
                <div className="field"><label htmlFor="ch-f">Classes are off from</label>
                  <select id="ch-f" value={from} onChange={(e) => { setFrom(e.target.value); if (e.target.value === "") setPicked(new Set()); else choose((c) => c.slotIndex + c.hours - 1 >= Number(e.target.value)); }}>
                    <option value="">Choose a time</option>{TIME_SLOTS.map((t, i) => t !== "BREAK" && <option key={t} value={i}>{t}</option>)}</select></div>
              )}
              {mode !== "day" && (mode === "pick" || teacher || from) && (
                <fieldset className="change__list"><legend className="label">{mode === "pick" ? "Tick what's cancelled" : "These will be cancelled. Untick any that are still on."}</legend>
                  {(mode === "teacher" ? open.filter((c) => c.teacher === teacher) : open).map((c) => (
                    <label key={idOf(c)}><input type="checkbox" checked={picked.has(idOf(c))} onChange={() => toggle(c)} />
                      <b>{TIME_SLOTS[c.slotIndex]}</b><span>{c.subject}{c.batchNumber ? `, batch ${c.batchNumber}` : ""}{c.hours > 1 ? ", 2 hours" : ""}{c.teacher && <small>{c.teacher}</small>}</span></label>
                  ))}
                </fieldset>
              )}
              <div className="field"><label htmlFor="ch-r">Reason (optional)</label><input id="ch-r" value={reason} maxLength={120} onChange={(e) => setReason(e.target.value)} placeholder={mode === "day" ? "Heavy rain" : "On leave"} /></div>
              {!isPersonal && <label className="check"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />Post it on the notice board too</label>}
              {mode === "day" && day.marked > 0 && <p className="text-caution">{day.marked} {day.marked === 1 ? "mark" : "marks"} already made that day will be removed, since the classes didn't happen.</p>}
              <button className="btn btn--primary" disabled={busy || (mode !== "day" && !chosen.length)}>{busy ? "Saving…" : mode === "day" ? `No college on ${label}` : chosen.length ? `Cancel ${chosen.length} ${chosen.length === 1 ? "class" : "classes"} on ${label}` : "Cancel classes"}</button>
            </>
          )}
        </>
      )}
    </form>
  );
}
