import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { deleteSemester, getSemesters, restoreSemester, startSemester } from "../api/everyday";
import { formatFriendlyDate, todayISO } from "../utils/dates";
import "./Everyday.css";

const YEARS = [["First", "1st Year"], ["Second", "2nd Year"], ["Third", "3rd Year"], ["Fourth", "4th Year"]];
const span = (p) => (p.semesterStartDate && p.semesterEndDate ? `${formatFriendlyDate(p.semesterStartDate)} to ${formatFriendlyDate(p.semesterEndDate)} ${String(p.semesterEndDate).slice(0, 4)}` : "");

/** Put the finished semester away and start the next one with the same class */
export default function SemesterCard({ sectionId, onChanged, setError, flash }) {
  const { refreshMe, switchSection, isPersonal } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(false);
  const [keep, setKeep] = useState(true);
  const [f, setF] = useState({ oldName: "", newName: "", startDate: todayISO(), year: "" });
  const [word, setWord] = useState("");
  const [removing, setRemoving] = useState(null); // { id, word }
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const d = await getSemesters(sectionId);
    setData(d); setF((p) => ({ ...p, oldName: d.current.semester || "", year: d.current.year }));
  }, [sectionId]);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load, setError]);

  async function run(work, message) {
    setBusy(true); setError(null);
    try { await work(); await refreshMe(); flash(message); await load(); onChanged(); setOpen(false); setWord(""); setRemoving(null); }
    catch (err) { setError(err.message); window.scrollTo({ top: 0, behavior: "smooth" }); }
    finally { setBusy(false); }
  }
  if (!data) return null;
  const { current, past } = data, set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  return (
    <div className="surface admin__card admin__card--wide">
      <div className="subj__top">
        <div><h3>{current.semester || "This semester"}</h3><span>{current.subjects ? `${current.subjects} subjects, ${current.marks} attendance marks` : "No subjects yet"}</span></div>
        {current.subjects > 0 && !open && <button className="btn btn--primary btn--sm" onClick={() => setOpen(true)}>Start a new semester</button>}
      </div>

      {!current.subjects && (
        <p>{isPersonal ? "Next, " : "Everyone is still in the class. Next, "} <Link to="/timetable/upload">upload the new timetable</Link>, which adds the subjects too, or paste your subject list below.</p>
      )}

      {open && (
        <form className="sem" onSubmit={(e) => { e.preventDefault(); run(() => startSemester(sectionId, { ...f, keepOld: keep, ...(keep ? {} : { confirm: word.trim() }) }), keep ? `${f.oldName} is put away. You're ready for the new semester.` : "The old semester is deleted. You're ready for the new one."); }}>
          <p>{isPersonal ? "" : "Students, roll numbers, batches, reps and the join code all stay. "}Subjects, timetable, attendance and exam prep files start empty.</p>
          <fieldset className="sem__choice"><legend className="label">What should happen to the old semester?</legend>
            <label className={keep ? "is-on" : ""}><input type="radio" name="keep" checked={keep} onChange={() => setKeep(true)} /><span><b>Keep it</b>{isPersonal ? "You can still open it under Sections, but not change it." : "Everyone can still open it under Sections, but nobody can change it."}</span></label>
            <label className={!keep ? "is-on" : ""}><input type="radio" name="keep" checked={!keep} onChange={() => setKeep(false)} /><span><b>Delete it</b>Attendance, {isPersonal ? "reminders and uploaded files are gone." : "notices and uploaded files are gone for the whole class."} This can't be undone.</span></label>
          </fieldset>
          <div className="subj__edit">
            {keep && <div className="field"><label htmlFor="sem-old">Name of the old semester</label><input id="sem-old" value={f.oldName} onChange={set("oldName")} placeholder="Semester 5" maxLength={40} required /></div>}
            <div className="field"><label htmlFor="sem-new">Name of the new semester</label><input id="sem-new" value={f.newName} onChange={set("newName")} placeholder="Semester 6" maxLength={40} required /></div>
            <div className="field"><label htmlFor="sem-start">First day of the new semester</label><input id="sem-start" type="date" value={f.startDate} onChange={set("startDate")} required /></div>
            {!isPersonal && <div className="field"><label htmlFor="sem-year">Year</label><select id="sem-year" value={f.year} onChange={set("year")}>{YEARS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>}
            {!keep && <div className="field"><label htmlFor="sem-word">Type DELETE to confirm</label><input id="sem-word" value={word} onChange={(e) => setWord(e.target.value)} autoComplete="off" required /></div>}
          </div>
          <div className="row"><button className={`btn ${keep ? "btn--primary" : "btn--danger"}`} disabled={busy || (!keep && word.trim() !== "DELETE")}>{busy ? "Working…" : keep ? "Put it away and start new" : "Delete it and start new"}</button><button type="button" className="btn btn--ghost" onClick={() => { setOpen(false); setWord(""); }} disabled={busy}>Cancel</button></div>
        </form>
      )}

      {past.length > 0 && (
        <div className="sem__past"><h4>Past semesters</h4>
          {past.map((p, i) => (
            <div key={p.id} className="subj">
              <div className="subj__top"><div><strong>{p.semester || "Earlier semester"}</strong><span>{[span(p), `${p.subjects} subjects`].filter(Boolean).join(", ")}</span></div>
                <button className="btn btn--ghost btn--sm" onClick={() => { switchSection(p.id); navigate("/"); }}>Open</button>
                {i === 0 && !current.subjects && <button className="btn btn--ghost btn--sm" disabled={busy} onClick={() => { if (window.confirm(`Bring ${p.semester || "it"} back as the current semester?`)) run(() => restoreSemester(sectionId, p.id), "It's back, as it was."); }}>Undo</button>}
                <button className="btn btn--link" onClick={() => setRemoving(removing?.id === p.id ? null : { id: p.id, word: "" })}>Delete</button></div>
              {removing?.id === p.id && (
                <form className="today-row__flag" style={{ marginTop: 10 }} onSubmit={(e) => { e.preventDefault(); run(() => deleteSemester(sectionId, p.id, removing.word.trim()), "Deleted."); }}>
                  <input className="input" aria-label="Type DELETE to confirm" placeholder={isPersonal ? "Type DELETE. It can't be undone." : "Type DELETE. It's gone for the whole class."} value={removing.word} onChange={(e) => setRemoving({ id: p.id, word: e.target.value })} />
                  <button className="btn btn--danger btn--sm" disabled={busy || removing.word.trim() !== "DELETE"}>Delete for good</button>
                </form>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
