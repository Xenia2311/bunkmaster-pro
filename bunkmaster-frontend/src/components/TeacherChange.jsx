import { useEffect, useState } from "react";
import { replaceTeacher } from "../api/everyday";

/** One teacher leaves, another takes over: lectures and labs together */
export default function TeacherChange({ sectionId, teachers, setError, onSaved, onClose }) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [initials, setInitials] = useState("");
  const [ids, setIds] = useState([]);
  const [later, setLater] = useState(false);
  const [busy, setBusy] = useState(false);
  const teaches = teachers.find((t) => t.name === from)?.subjects || [];
  useEffect(() => { setIds(teaches.map((s) => s.id)); }, [from]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save(e) {
    e.preventDefault(); setBusy(true); setError(null);
    try { onSaved((await replaceTeacher(sectionId, { from, to: later ? "" : to.trim(), initials: initials.trim(), subjectIds: ids })).subjects, later ? `${from} is removed. Add the new teacher when you know who it is.` : `${to.trim()} now takes over from ${from}.`); }
    catch (err) { setError(err.message); setBusy(false); window.scrollTo({ top: 0, behavior: "smooth" }); }
  }
  return (
    <form className="sublist teacher-change" onSubmit={save}>
      <div className="subj__edit">
        <div className="field"><label htmlFor="tc-from">Who is leaving?</label><select id="tc-from" value={from} onChange={(e) => setFrom(e.target.value)} required><option value="">Choose a teacher</option>{teachers.map((t) => <option key={t.name}>{t.name}</option>)}</select></div>
        <div className="field"><label htmlFor="tc-to">Who takes over?</label><input id="tc-to" value={to} maxLength={100} disabled={later} required={!later} onChange={(e) => setTo(e.target.value)} placeholder="Ms. Full Name" /></div>
        <div className="field"><label htmlFor="tc-in">Initials (optional)</label><input id="tc-in" value={initials} maxLength={10} disabled={later} onChange={(e) => setInitials(e.target.value)} /></div>
      </div>
      <label className="check"><input type="checkbox" checked={later} onChange={(e) => setLater(e.target.checked)} />Nobody is assigned yet</label>
      {teaches.length > 0 && <fieldset className="change__checks"><legend className="label">In which subjects?</legend>{teaches.map((s) => <label key={s.id} className="check"><input type="checkbox" checked={ids.includes(s.id)} onChange={() => setIds((p) => (p.includes(s.id) ? p.filter((x) => x !== s.id) : [...p, s.id]))} />{s.name}</label>)}</fieldset>}
      <div className="row"><button className="btn btn--primary btn--sm" disabled={busy || !from || !ids.length}>{busy ? "Saving…" : "Change teacher"}</button><button type="button" className="btn btn--ghost btn--sm" onClick={onClose}>Cancel</button></div>
    </form>
  );
}
