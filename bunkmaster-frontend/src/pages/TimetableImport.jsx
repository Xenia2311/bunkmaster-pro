import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { getTimetableImport, saveTimetableImport, uploadTimetable } from "../api/everyday";
import { getTimetable } from "../api/timetable";
import { listSubjects } from "../api/subjects";
import { classesOf, compareTimetable } from "../utils/compareTimetable";
import { DAY_NAMES, TIME_SLOTS, formatFriendlyDate, todayISO } from "../utils/dates";
import { Title } from "../components/motion";
import "./Prep.css";
import "../components/Everyday.css";

const NEW = "new", DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];
let nextId = 1;

/** Upload a photo or PDF of the timetable, check what was read, then save */
export default function TimetableImport() {
  const { activeSectionId, isClassAdmin } = useAuth();
  const navigate = useNavigate();
  const [file, setFile] = useState(null); // { url, type }
  const [step, setStep] = useState("pick"); // pick | sending | reading | review
  const [percent, setPercent] = useState(0);
  const [error, setError] = useState(null);
  const [tables, setTables] = useState([]);
  const [which, setWhich] = useState(0);
  const [subs, setSubs] = useState([]);
  const [classes, setClasses] = useState([]);
  const [have, setHave] = useState([]);
  const [saved, setSaved] = useState([]); // classes in the timetable they have now
  const [startDate, setStartDate] = useState(todayISO());
  const [onlyChanges, setOnlyChanges] = useState(false);
  const filled = saved.length > 0;
  const [openId, setOpenId] = useState(null);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => () => { if (file) URL.revokeObjectURL(file.url); }, [file]);

  if (!isClassAdmin) return <div className="app-shell"><div className="empty"><h2>CR and SR only</h2><p>Your class rep uploads the timetable.</p></div></div>;

  function show(t) {
    // A printed "w.e.f." date is used if it's anywhere near now
    if (t.startDate && Math.abs(new Date(t.startDate) - Date.now()) < 45 * 86400000) setStartDate(t.startDate);
    const names = Object.fromEntries(t.teachers.map((x) => [x.initials.toUpperCase(), x.name]));
    const main = Object.fromEntries(t.subjects.map((s) => [s.key, s.teacher]));
    setSubs(t.subjects.map((s) => ({ ...s, choice: s.subjectId || NEW })));
    setClasses(t.entries.map((e) => {
      const key = e.lab ? `${e.short}|lab` : e.short, full = e.teacher ? names[e.teacher.toUpperCase()] || e.teacher : "";
      return { id: nextId++, day: e.day, slotIndex: e.slotIndex, hours: e.hours, batch: e.batch, lab: e.lab, key, teacher: full && full !== main[key] ? full : "", room: e.room || "", unsure: !e.sure || !t.subjects.some((s) => s.key === key) };
    }));
  }
  async function upload(f) {
    if (!f) return;
    setError(null);
    if (f.size > 15 * 1024 * 1024) { setError("That file is over 15 MB. Take a smaller photo or crop it."); return; }
    setFile({ url: URL.createObjectURL(f), type: f.type }); setPercent(0); setStep("sending");
    try {
      const { id } = await uploadTimetable(activeSectionId, f, setPercent);
      setStep("reading");
      const [subjects, tt] = await Promise.all([listSubjects(activeSectionId), getTimetable(activeSectionId)]);
      setHave(subjects.subjects); const now = classesOf(tt.timetable); setSaved(now); setOnlyChanges(now.length > 0);
      let misses = 0;
      while (alive.current) {
        await new Promise((r) => { setTimeout(r, 2500); });
        let r;
        try { r = await getTimetableImport(activeSectionId, id); misses = 0; } catch (err) { if (err.status || ++misses > 5) throw err; continue; }
        if (r.status === "failed") throw new Error(r.error);
        if (r.status === "ready") { if (alive.current) { setTables(r.tables); setWhich(0); show(r.tables[0]); setStep("review"); } return; }
      }
    } catch (err) { if (alive.current) { setError(err.message); setStep("pick"); } }
  }
  const patchSub = (key, p) => setSubs((prev) => prev.map((s) => (s.key === key ? { ...s, ...p } : s)));
  const patch = (id, p) => setClasses((prev) => prev.map((c) => (c.id === id ? { ...c, ...p, unsure: false } : c)));
  const subOf = (key) => subs.find((s) => s.key === key);
  const nameOf = (s) => (!s ? "Choose a subject" : s.choice === NEW ? s.name : have.find((h) => h.id === s.choice)?.name);
  const unsure = classes.filter((c) => c.unsure).length;
  const { notes, gone } = filled ? compareTimetable(saved, classes.map((c) => ({ ...c, subjectId: subOf(c.key)?.choice === NEW ? null : subOf(c.key)?.choice }))) : { notes: new Map(), gone: [] };
  const changes = notes.size + gone.length;

  function addSubject() {
    const key = `added-${nextId++}`;
    setSubs((p) => [...p, { key, short: "", lab: false, name: "", teacher: "", teacherInitials: null, choice: NEW, added: true }]);
    setTimeout(() => document.getElementById(`name-${key}`)?.focus(), 50);
  }
  function addClass(day) { const id = nextId++; setClasses((p) => [...p, { id, day, slotIndex: 0, hours: 1, batch: null, lab: false, key: "", teacher: "", room: "", unsure: false }]); setOpenId(id); }

  async function save() {
    const used = subs.filter((s) => classes.some((c) => c.key === s.key));
    const lost = classes.find((c) => !subOf(c.key)), blank = used.find((s) => s.choice === NEW && s.name.trim().length < 2);
    if (lost) { setOpenId(lost.id); setError(`Choose a subject for ${DAY_NAMES[lost.day]} ${TIME_SLOTS[lost.slotIndex]}, or remove that class.`); return; }
    if (blank) { setError(`Type the full name of ${blank.short || "the subject you added"}.`); document.getElementById(`name-${blank.key}`)?.focus(); return; }
    setBusy(true); setError(null);
    try {
      await saveTimetableImport(activeSectionId, {
        ...(filled ? { from: startDate } : {}),
        subjects: used.map((s) => ({ key: s.key, subjectId: s.choice === NEW ? null : s.choice, name: nameOf(s).trim(), shortName: s.short, teacher: s.teacher.trim(), teacherInitials: s.teacherInitials })),
        entries: classes.map((c) => ({ day: c.day, slotIndex: c.slotIndex, hours: c.hours, batch: c.batch, lab: c.lab, key: c.key, teacher: (c.teacher || subOf(c.key).teacher).trim(), room: c.room.trim() })),
      });
      navigate("/timetable", { state: { saved: filled ? `New timetable saved. It counts from ${formatFriendlyDate(startDate)}, and earlier days keep the old one.` : "Timetable saved. Everyone's Today page uses it now." } });
    } catch (err) { setError(err.message); setBusy(false); }
  }

  return (
    <div className="app-shell">
      <Link className="back" to="/timetable">Back to timetable</Link>
      <Title mark="arrow" color="blue">Upload timetable</Title>
      {error && <div className="error-banner" role="alert">{error}</div>}

      {step === "pick" && (
        <>
          <label className="drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); upload(e.dataTransfer.files[0]); }}>
            <input type="file" accept=".pdf,image/jpeg,image/png,image/webp" onChange={(e) => { upload(e.target.files[0]); e.target.value = ""; }} />
            <strong>Choose a PDF or photo, or drop it here</strong><span>The PDF your college sends is read best. Up to 15 MB.</span>
          </label>
          <p className="hint" style={{ marginTop: 16 }}>For a photo: flat page, good light, whole page in view with the subject and teacher names below the table. You check everything before it's saved.</p>
        </>
      )}
      {(step === "sending" || step === "reading") && <div className="empty" role="status"><h2>{step === "sending" ? (percent < 100 ? `Uploading ${percent}%` : "Saving on the server…") : "Reading your timetable…"}</h2><p>{step === "reading" ? "A PDF takes a few seconds. A photo can take a couple of minutes. Keep this page open." : "Keep this page open."}</p></div>}

      {step === "review" && (
        <div className="imp">
          <div>
            <p>Found {classes.length} classes and {subs.length} subjects. {unsure ? `${unsure} ${unsure === 1 ? "is" : "are"} marked yellow because the text wasn't clear.` : "Compare it with your timetable before saving."}</p>
            {tables[which]?.notes?.map((n) => <p key={n} className="text-caution">{n}</p>)}
            {tables.length > 1 && <div className="field" style={{ marginTop: 14, maxWidth: 360 }}><label htmlFor="which">This file has {tables.length} timetables. Which one is yours?</label>
              <select id="which" value={which} onChange={(e) => { setWhich(Number(e.target.value)); show(tables[Number(e.target.value)]); }}>{tables.map((t, i) => <option key={i} value={i}>{t.heading || `Page ${t.page}`}</option>)}</select></div>}
            {file && <details style={{ marginTop: 14 }}><summary>Show what I uploaded</summary><div className="imp__pic">{file.type === "application/pdf" ? <iframe title="Uploaded timetable" src={file.url} /> : <img src={file.url} alt="The timetable you uploaded" />}</div></details>}
          </div>

          {filled && (
            <div className="surface imp__start">
              <div className="field" style={{ margin: 0 }}><label htmlFor="starts">First day of this timetable</label><input id="starts" type="date" value={startDate} onChange={(e) => e.target.value && setStartDate(e.target.value)} required /></div>
              <p>{changes ? <><strong>{changes} {changes === 1 ? "difference" : "differences"} from the timetable you have now.</strong> Days before the date keep the old one, so nobody's past attendance changes.</> : "This is the same as the timetable you have now."}</p>
              {changes > 0 && <label className="check"><input type="checkbox" checked={onlyChanges} onChange={(e) => setOnlyChanges(e.target.checked)} />Show only what's different</label>}
            </div>
          )}

          <section>
            <h2>Subjects</h2>
            <ul className="imp__subs">{subs.map((s) => (
              <li key={s.key} className={s.unsure && s.choice === NEW ? "is-unsure" : ""}>
                <strong>{s.short || "New"}</strong>
                <select className="input" aria-label={`Match ${s.short || "new subject"}`} value={s.choice} onChange={(e) => patchSub(s.key, { choice: e.target.value })}>
                  <option value={NEW}>Add as a new subject</option>{have.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}</select>
                {s.choice === NEW ? <input className="input" id={`name-${s.key}`} aria-label={`Name of ${s.short || "new subject"}`} placeholder="Full name" value={s.name} maxLength={100} onChange={(e) => patchSub(s.key, { name: e.target.value })} /> : <span className="text-ghost">Already in your class</span>}
                <input className="input" aria-label={`Teacher of ${s.short || "new subject"}`} placeholder={s.lab ? "Teacher (set per batch below)" : "Teacher"} value={s.teacher} maxLength={100} onChange={(e) => patchSub(s.key, { teacher: e.target.value })} />
              </li>))}</ul>
            <button type="button" className="btn btn--ghost btn--sm" onClick={addSubject}>Add a subject</button>
          </section>

          <section>
            <h2>Classes</h2>
            {DAYS.map((name, day) => {
              const lost = gone.filter((c) => c.day === day), hiding = filled && onlyChanges;
              const list = classes.filter((c) => c.day === day).sort((a, b) => a.slotIndex - b.slotIndex || (a.batch || 0) - (b.batch || 0) || a.id - b.id);
              const empty = TIME_SLOTS.filter((t, i) => t !== "BREAK" && !list.some((c) => i >= c.slotIndex && i < c.slotIndex + c.hours));
              return (
                <div key={name} className="imp__day"><h3>{name}</h3>
                  {empty.length > 0 && !hiding && <p className="text-caution">Nothing found at {empty.join(", ")}. If there's a class then, add it.</p>}
                  {hiding && !lost.length && !list.some((c) => notes.has(c.id) || c.unsure || openId === c.id) && <p className="text-ghost">No changes</p>}
                  <ul>{list.filter((c) => !hiding || notes.has(c.id) || c.unsure || openId === c.id).map((c) => {
                    const s = subOf(c.key), who = c.teacher || s?.teacher, open = openId === c.id;
                    return (
                      <li key={c.id} className={`imp__cls ${c.unsure ? "is-unsure" : ""}`}>
                        <div className="imp__line"><b>{TIME_SLOTS[c.slotIndex]}</b>
                          <div>{nameOf(s) || s?.short}{c.batch ? `, batch ${c.batch}` : ""}{c.hours > 1 ? ", 2 hours" : ""}{notes.has(c.id) && <span className="imp__note">{notes.get(c.id)}</span>}<small>{[who, c.room].filter(Boolean).join(", ") || "No teacher or room found"}</small></div>
                          <button type="button" className="btn btn--ghost btn--sm" aria-expanded={open} onClick={() => setOpenId(open ? null : c.id)}>{open ? "Close" : "Edit"}</button></div>
                        {open && (
                          <div className="imp__edit">
                            <div className="field"><label htmlFor={`s${c.id}`}>Subject</label><select id={`s${c.id}`} value={s ? c.key : ""} onChange={(e) => patch(c.id, { key: e.target.value, lab: Boolean(c.batch) || Boolean(subOf(e.target.value)?.lab) })}><option value="">Choose</option>{subs.map((x) => <option key={x.key} value={x.key}>{nameOf(x) || x.short || "New subject"}</option>)}</select></div>
                            <div className="field"><label htmlFor={`t${c.id}`}>Starts</label><select id={`t${c.id}`} value={c.slotIndex} onChange={(e) => patch(c.id, { slotIndex: Number(e.target.value) })}>{TIME_SLOTS.map((t, i) => t !== "BREAK" && <option key={t} value={i}>{t}</option>)}</select></div>
                            <div className="field"><label htmlFor={`h${c.id}`}>Length</label><select id={`h${c.id}`} value={c.hours} onChange={(e) => patch(c.id, { hours: Number(e.target.value) })}><option value={1}>1 hour</option><option value={2}>2 hours</option></select></div>
                            <div className="field"><label htmlFor={`b${c.id}`}>Who</label><select id={`b${c.id}`} value={c.batch || ""} onChange={(e) => patch(c.id, { batch: Number(e.target.value) || null, lab: Boolean(e.target.value) || Boolean(s?.lab) })}><option value="">Whole class</option>{[1, 2, 3, 4].map((b) => <option key={b} value={b}>Batch {b}</option>)}</select></div>
                            <div className="field"><label htmlFor={`p${c.id}`}>Teacher</label><input id={`p${c.id}`} value={c.teacher} placeholder={s?.teacher || ""} maxLength={100} onChange={(e) => patch(c.id, { teacher: e.target.value })} /></div>
                            <div className="field"><label htmlFor={`r${c.id}`}>Room</label><input id={`r${c.id}`} value={c.room} maxLength={100} onChange={(e) => patch(c.id, { room: e.target.value })} /></div>
                            <div className="row"><button type="button" className="btn btn--link" onClick={() => setClasses((p) => p.filter((x) => x.id !== c.id))}>Remove this class</button></div>
                          </div>
                        )}
                        {c.unsure && !open && <button type="button" className="btn btn--link" onClick={() => patch(c.id, {})}>This is right</button>}
                      </li>);
                  })}{lost.map((c) => <li key={`${c.slotIndex}-${c.batch}`} className="imp__gone">{TIME_SLOTS[c.slotIndex]} {c.name}{c.batch ? `, batch ${c.batch}` : ""} is no longer there</li>)}</ul>
                  <button type="button" className="btn btn--ghost btn--sm" onClick={() => addClass(day)}>Add a class</button>
                </div>);
            })}
          </section>

          <div className="imp__save"><p>{unsure ? `${unsure} still marked yellow. Check them against your timetable.` : filled ? `This one counts from ${formatFriendlyDate(startDate)}.` : "Nothing is saved until you press the button."}</p>
            <div className="row"><button className="btn btn--ghost" onClick={() => { setStep("pick"); setError(null); }} disabled={busy}>Start over</button><button className="btn btn--primary" onClick={save} disabled={busy || !classes.length}>{busy ? "Saving…" : "Save timetable"}</button></div></div>
          {error && <div className="error-banner" role="alert">{error}</div>}
        </div>
      )}
    </div>
  );
}
