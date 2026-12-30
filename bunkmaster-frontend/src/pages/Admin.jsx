import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { getSection, updateSection } from "../api/sections";
import { createSubject, deleteSubject, listSubjects, updateSubject } from "../api/subjects";
import { addHoliday, deleteHoliday, listHolidays } from "../api/holidays";
import { getTimetable } from "../api/timetable";
import { createCancellation } from "../api/cancellations";
import { updateMember } from "../api/sections";
import { addSubjects, getBatchRanges, getTeachers, saveBatchRanges } from "../api/everyday";
import { readSubjectList } from "../utils/subjectList";
import { todayISO, TIME_SLOTS } from "../utils/dates";
import { CatchUp, DeletePersonal, PersonalInfo } from "../components/PersonalSetup";
import TeacherChange from "../components/TeacherChange";
import SemesterCard from "../components/SemesterCard";
import { Title } from "../components/motion";
import "../styles/page.css";
import "./Admin.css";
import "./Prep.css";
import "../components/Everyday.css";

export default function Admin() {
  const { activeSectionId, isClassAdmin, isPersonal } = useAuth();
  const [section, setSection]   = useState(null);
  const [subjects, setSubjects] = useState([]);
  const [holidays, setHolidays] = useState([]);
  const [timetable, setTimetable] = useState([]);
  const [members, setMembers]   = useState([]);
  const [loading, setLoading]   = useState(true);
  const [error, setError]       = useState(null);
  const [success, setSuccess]   = useState(null);

  const load = useCallback(async () => {
    if (!activeSectionId) return;
    setLoading(true); setError(null);
    try {
      const [sec, subs, hols, tt] = await Promise.all([
        getSection(activeSectionId),
        listSubjects(activeSectionId),
        listHolidays(activeSectionId),
        getTimetable(activeSectionId),
      ]);
      setSection(sec.section);
      setSubjects(subs.subjects);
      setHolidays(hols.holidays);
      setTimetable(tt.timetable);
      setMembers(sec.members || []);
    } catch (err) { setError(err.message); }
    finally { setLoading(false); }
  }, [activeSectionId]);

  useEffect(() => { load(); }, [load]);

  function flash(msg) {
    setSuccess(msg);
    setTimeout(() => setSuccess(null), 3000);
  }

  if (!isClassAdmin) {
    return (
      <div className="app-shell">
        <div className="surface" style={{ textAlign: "center", padding: 48 }}>
          <h2>CR/SR only</h2>
          <p>This page is for Class Representatives and Student Representatives.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <Title mark="underline" color="blue" className="page-title">{isPersonal ? "Set up" : "Class controls"}</Title>
      <p className="page-sub">{isPersonal ? "Your subjects, dates and holidays. Only you can see or change them." : "Manage subjects, semester window, holidays, cancellations and member batches."}</p>

      {error   && <div className="error-banner">{error}</div>}
      {success && <div className="success-banner">{success}</div>}

      {loading ? <p className="text-ghost">Loading…</p> : (
        <div className="admin__grid">
          <SemesterCard sectionId={activeSectionId} onChanged={load} setError={setError} flash={flash} />
          {isPersonal ? <><PersonalInfo section={section} sectionId={activeSectionId} onSaved={(s) => { setSection(s); flash("Saved."); }} setError={setError} /><CatchUp key={String(section.semesterStartDate)} section={section} sectionId={activeSectionId} setError={setError} flash={flash} onDone={load} /></> : <SectionInfoCard
            section={section}
            sectionId={activeSectionId}
            onUpdated={(s) => { setSection(s); flash("Saved."); }}
            setError={setError}
          />}
          <SubjectsCard
            sectionId={activeSectionId}
            subjects={subjects}
            onChange={setSubjects}
            setError={setError}
            flash={flash}
          />
          <HolidaysCard
            sectionId={activeSectionId}
            holidays={holidays}
            onChange={setHolidays}
            setError={setError}
            flash={flash}
          />
          {isPersonal ? <DeletePersonal section={section} sectionId={activeSectionId} setError={setError} /> : <><BatchManagerCard
            sectionId={activeSectionId}
            members={members}
            onChange={setMembers}
            setError={setError}
            flash={flash}
          />
          <CancelLectureCard
            sectionId={activeSectionId}
            timetable={timetable}
            setError={setError}
            flash={flash}
          /></>}
        </div>
      )}
    </div>
  );
}

/* ── Section info ───────────────────────────────────────────── */
function SectionInfoCard({ section, sectionId, onUpdated, setError }) {
  const [date, setDate] = useState(
    section?.semesterStartDate ? String(section.semesterStartDate).slice(0, 10) : ""
  );
  const [saving, setSaving] = useState(false);

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true); setError(null);
    try {
      const res = await updateSection(sectionId, { semesterStartDate: date });
      onUpdated(res.section);
    } catch (err) { setError(err.message); }
    finally { setSaving(false); }
  }

  return (
    <div className="surface admin__card">
      <h3>Section</h3>
      <p className="eyebrow" style={{ marginBottom: 12 }}>
        Join code: <span className="mono">{section?.joinCode}</span>
      </p>
      <form onSubmit={handleSave}>
        <div className="field">
          <label>Semester start date</label>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        </div>
        <p className="text-ghost" style={{ fontSize: "0.8rem", marginBottom: 12 }}>
          Required before attendance sync and stats work.
        </p>
        <button className="btn btn--primary" type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save"}
        </button>
      </form>
    </div>
  );
}

/* ── Subjects ───────────────────────────────────────────────── */
function SubjectsCard({ sectionId, subjects, onChange, setError, flash }) {
  const [name, setName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [openId, setOpenId] = useState(null);
  const [pasting, setPasting] = useState(false);
  const [swapping, setSwapping] = useState(false);
  const [staff, setStaff] = useState({ teachers: [], without: [] });
  useEffect(() => { getTeachers(sectionId).then(setStaff).catch(() => {}); }, [sectionId, subjects]);
  const onLabs = (s) => staff.teachers.filter((t) => t.subjects.some((x) => x.id === s.id)).map((t) => t.name).join(", ");

  async function handleAdd(e) {
    e.preventDefault();
    setSubmitting(true); setError(null);
    try {
      const res = await createSubject(sectionId, { name: name.trim() });
      onChange([...subjects, res.subject]);
      setName(""); setOpenId(res.subject.id);
      flash("Subject added.");
    } catch (err) { setError(err.message); }
    finally { setSubmitting(false); }
  }
  async function handleDelete(s) {
    if (!window.confirm(`Delete ${s.name} and all its attendance records?`)) return;
    setError(null);
    try { await deleteSubject(sectionId, s.id); onChange(subjects.filter((x) => x.id !== s.id)); } catch (err) { setError(err.message); }
  }

  return (
    <div className="surface admin__card admin__card--wide">
      <div className="subj__top"><h3 style={{ flex: 1 }}>Subjects and teachers</h3>{!pasting && !swapping && <div className="row">{staff.teachers.length > 0 && <button className="btn btn--ghost btn--sm" onClick={() => setSwapping(true)}>A teacher changed</button>}<button className="btn btn--ghost btn--sm" onClick={() => setPasting(true)}>Paste a list</button></div>}</div>
      {swapping && <TeacherChange sectionId={sectionId} teachers={staff.teachers} setError={setError} onClose={() => setSwapping(false)} onSaved={(list, message) => { onChange(list); setSwapping(false); flash(message); }} />}
      {!swapping && staff.without.length > 0 && <p className="hint">No teacher yet: {staff.without.map((s, i) => <span key={s.id}>{i ? ", " : ""}<button type="button" className="btn--link" style={{ padding: 0 }} onClick={() => { setOpenId(s.id); setTimeout(() => document.getElementById(`teacher-${s.id}`)?.focus(), 60); }}>{s.name}</button></span>)}. Add them once they're assigned.</p>}
      {pasting && <PasteSubjects sectionId={sectionId} setError={setError} onClose={() => setPasting(false)} onSaved={(r) => { onChange(r.subjects); setPasting(false); flash(`${r.added} added${r.updated ? `, ${r.updated} filled in` : ""}.`); }} />}
      <div>
        {subjects.length === 0 && <p className="text-ghost">No subjects yet. Paste your list, or upload the timetable from the Timetable page.</p>}
        {subjects.map((s) => (
          <div key={s.id} className="subj">
            <div className="subj__top">
              <div><strong>{s.name}</strong><span>{[s.shortName, s.teacher ? `${s.teacher}${s.teacherInitials ? ` (${s.teacherInitials})` : ""}` : onLabs(s), s.semesterTotal && `${s.semesterTotal} lectures this semester`].filter(Boolean).join(", ") || "No teacher added"}</span></div>
              <button className="btn btn--ghost btn--sm" aria-expanded={openId === s.id} onClick={() => setOpenId(openId === s.id ? null : s.id)}>{openId === s.id ? "Close" : "Edit"}</button>
            </div>
            {openId === s.id && <SubjectEdit sectionId={sectionId} subject={s} setError={setError} onDelete={() => handleDelete(s)} onSaved={(n) => { onChange(subjects.map((x) => (x.id === n.id ? n : x))); setOpenId(null); flash("Saved."); }} />}
          </div>
        ))}
      </div>
      <form onSubmit={handleAdd} className="admin__inline-form">
        <input placeholder="Subject name" aria-label="Subject name" value={name} onChange={(e) => setName(e.target.value)} required style={{ flex: 1 }} />
        <button className="btn btn--primary" type="submit" disabled={submitting}>Add</button>
      </form>
    </div>
  );
}

function SubjectEdit({ sectionId, subject, setError, onSaved, onDelete }) {
  const [f, setF] = useState({ name: subject.name, shortName: subject.shortName || "", teacher: subject.teacher || "", teacherInitials: subject.teacherInitials || "", semesterTotal: subject.semesterTotal ?? "" });
  const [busy, setBusy] = useState(false);
  async function save(e) {
    e.preventDefault(); setBusy(true); setError(null);
    try { onSaved((await updateSubject(sectionId, subject.id, { ...f, name: f.name.trim(), semesterTotal: f.semesterTotal === "" ? null : Number(f.semesterTotal) })).subject); }
    catch (err) { setError(err.message); setBusy(false); }
  }
  const box = (key, label, extra) => <div className="field"><label htmlFor={`${key}-${subject.id}`}>{label}</label><input id={`${key}-${subject.id}`} value={f[key]} maxLength={100} onChange={(e) => setF({ ...f, [key]: e.target.value })} {...extra} /></div>;
  return (
    <form className="subj__edit" onSubmit={save}>
      {box("name", "Name", { required: true })}{box("shortName", "Short form", { placeholder: "DBMS" })}{box("teacher", "Teacher")}{box("teacherInitials", "Teacher's initials", { placeholder: "AB" })}{box("semesterTotal", "Lectures this semester", { type: "number", min: 0 })}
      <div className="row"><button className="btn btn--primary btn--sm" disabled={busy}>{busy ? "Saving…" : "Save"}</button><button type="button" className="btn btn--link" onClick={onDelete}>Delete subject</button></div>
    </form>
  );
}

function PasteSubjects({ sectionId, setError, onSaved, onClose }) {
  const [text, setText] = useState("");
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState(false);
  const patch = (i, p) => setRows((prev) => prev.map((r, j) => (j === i ? { ...r, ...p } : r)));
  async function save(e) {
    e.preventDefault(); setBusy(true); setError(null);
    try { onSaved(await addSubjects(sectionId, rows)); } catch (err) { setError(err.message); setBusy(false); }
  }
  if (!rows) return (
    <form className="sublist" onSubmit={(e) => { e.preventDefault(); setRows(readSubjectList(text)); }}>
      <div className="field" style={{ margin: 0 }}><label htmlFor="paste">One subject on each line. The order of short form, name and teacher doesn't matter.</label>
        <textarea id="paste" value={text} onChange={(e) => setText(e.target.value)} placeholder={"DBMS - Database Management Systems - Prof. Anita Bhosle (AB)\nOS - Operating Systems - Dr. Rohan Kulkarni (RK)"} /></div>
      <div className="row"><button className="btn btn--primary btn--sm" disabled={!text.trim()}>Check the list</button><button type="button" className="btn btn--ghost btn--sm" onClick={onClose}>Cancel</button></div>
    </form>
  );
  return (
    <form className="sublist" onSubmit={save}>
      <p>{rows.length ? "Fix anything that landed in the wrong box, then save." : "No subjects found in that text."}</p>
      <div className="sublist__rows">
        {rows.length > 0 && <div className="sublist__row sublist__head"><span>Subject</span><span>Short</span><span>Teacher</span><span>Initials</span><span /></div>}
        {rows.map((r, i) => (
          <div key={i} className="sublist__row">
            {[["name", "Subject"], ["shortName", "Short form"], ["teacher", "Teacher"], ["teacherInitials", "Initials"]].map(([k, l]) => <input key={k} className="input" aria-label={`${l}, row ${i + 1}`} placeholder={l} value={r[k]} required={k === "name"} minLength={k === "name" ? 2 : undefined} maxLength={100} onChange={(e) => patch(i, { [k]: e.target.value })} />)}
            <button type="button" className="btn btn--link" aria-label={`Remove ${r.name}`} onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remove</button>
          </div>
        ))}
      </div>
      <div className="row"><button className="btn btn--primary btn--sm" disabled={busy || !rows.length}>{busy ? "Saving…" : `Save ${rows.length} ${rows.length === 1 ? "subject" : "subjects"}`}</button><button type="button" className="btn btn--ghost btn--sm" onClick={() => setRows(null)}>Back to the text</button></div>
    </form>
  );
}

/* ── Holidays ───────────────────────────────────────────────── */
function HolidaysCard({ sectionId, holidays, onChange, setError, flash }) {
  const [date, setDate]   = useState("");
  const [name, setName]   = useState("");
  const [type, setType]   = useState("custom");
  const [submitting, setSubmitting] = useState(false);

  async function handleAdd(e) {
    e.preventDefault();
    setSubmitting(true); setError(null);
    try {
      const res = await addHoliday(sectionId, { date, name, type });
      onChange([...holidays.filter((h) => String(h.date).slice(0,10) !== date), res.holiday]
        .sort((a, b) => String(a.date).localeCompare(String(b.date))));
      setDate(""); setName("");
      flash("Holiday added.");
    } catch (err) { setError(err.message); }
    finally { setSubmitting(false); }
  }

  async function handleDelete(holidayId) {
    setError(null);
    try {
      await deleteHoliday(sectionId, holidayId);
      onChange(holidays.filter((h) => h.id !== holidayId));
    } catch (err) { setError(err.message); }
  }

  return (
    <div className="surface admin__card">
      <h3>Holiday calendar</h3>
      <div className="admin__list admin__list--scroll">
        {holidays.length === 0 && <p className="text-ghost">No holidays added.</p>}
        {holidays.map((h) => (
          <div key={h.id} className="admin__list-row">
            <span className="mono">{String(h.date).slice(0, 10)}</span>
            <span className="admin__list-name">{h.name}</span>
            <span className="eyebrow">{h.type}</span>
            <button className="btn btn--ghost admin__delete-btn" onClick={() => handleDelete(h.id)}>✕</button>
          </div>
        ))}
      </div>
      <form onSubmit={handleAdd} className="admin__inline-form admin__inline-form--wrap">
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        <input placeholder="Holiday name" value={name} onChange={(e) => setName(e.target.value)}
          required style={{ flex: 1, minWidth: 120 }} />
        <select value={type} onChange={(e) => setType(e.target.value)}>
          <option value="national">National</option>
          <option value="college">College</option>
          <option value="custom">Custom</option>
        </select>
        <button className="btn btn--primary" type="submit" disabled={submitting}>Add</button>
      </form>
    </div>
  );
}

/* ── Batch manager ──────────────────────────────────────────── */
function BatchManagerCard({ sectionId, members, onChange, setError, flash }) {
  const [saving, setSaving] = useState(null); // userId being saved
  const [ranges, setRanges] = useState([1, 2, 3, 4].map((batch) => ({ batch, from: "", to: "" })));
  const [result, setResult] = useState(null);
  useEffect(() => {
    getBatchRanges(sectionId).then((r) => {
      if (r.ranges.length) setRanges([1, 2, 3, 4].flatMap((b) => { const mine = r.ranges.filter((x) => x.batch === b); return mine.length ? mine : [{ batch: b, from: "", to: "" }]; }));
    }).catch(() => {});
  }, [sectionId]);
  const setRange = (i, p) => setRanges((prev) => prev.map((r, j) => (j === i ? { ...r, ...p } : r)));

  async function sortByRoll(e) {
    e.preventDefault(); setError(null); setResult(null);
    const full = ranges.filter((r) => r.from !== "" && r.to !== "");
    if (!full.length || ranges.some((r) => (r.from === "") !== (r.to === ""))) { setError("Fill in both roll numbers for each batch you use."); return; }
    setSaving("ranges");
    try {
      const r = await saveBatchRanges(sectionId, full.map((x) => ({ from: Number(x.from), to: Number(x.to), batch: x.batch })));
      setResult(r); onChange((await getSection(sectionId)).members || []);
      flash(`${r.moved} ${r.moved === 1 ? "student" : "students"} moved.`);
    } catch (err) { setError(err.message); } finally { setSaving(null); }
  }

  async function handleBatchChange(userId, batchNumber) {
    setSaving(userId); setError(null);
    try {
      await updateMember(sectionId, userId, { batchNumber: Number(batchNumber) });
      onChange(members.map((m) =>
        m.userId === userId ? { ...m, batchNumber: Number(batchNumber) } : m
      ));
      flash(`Batch updated.`);
    } catch (err) { setError(err.message); }
    finally { setSaving(null); }
  }

  return (
    <div className="surface admin__card admin__card--wide">
      <h3>Member batches</h3>
      <p className="text-ghost" style={{ fontSize: "0.85rem", marginBottom: 12 }}>
        Type the roll numbers in each batch. Anyone who gets a roll number later is sorted too.
      </p>
      <form onSubmit={sortByRoll}>
        <div className="ranges">{ranges.map((r, i) => (
          <div key={i}><span>Batch {r.batch}</span><input className="input" type="number" min="1" placeholder="1" aria-label={`Batch ${r.batch} from roll number`} value={r.from} onChange={(e) => setRange(i, { from: e.target.value })} /><span>to</span><input className="input" type="number" min="1" placeholder="20" aria-label={`Batch ${r.batch} to roll number`} value={r.to} onChange={(e) => setRange(i, { to: e.target.value })} /></div>
        ))}</div>
        <button className="btn btn--primary btn--sm" style={{ marginTop: 8 }} disabled={saving === "ranges"}>{saving === "ranges" ? "Sorting…" : "Sort by roll number"}</button>
      </form>
      {result?.notCovered.length > 0 && <p className="text-caution">Not sorted, since {result.notCovered.length === 1 ? "this student has" : "these students have"} no roll number or one outside the ranges: {result.notCovered.map((m) => m.name).join(", ")}.</p>}
      <p className="hint">Or change one person at a time:</p>
      <div className="admin__batch-grid">
        {members.map((m) => (
          <div key={m.userId} className="admin__batch-row">
            <span className="admin__batch-name">{m.name}</span>
            <span className="eyebrow admin__batch-role">{m.role.toUpperCase()}</span>
            <select
              value={m.batchNumber}
              onChange={(e) => handleBatchChange(m.userId, e.target.value)}
              disabled={saving === m.userId}
              className="admin__batch-select"
            >
              {[1,2,3,4].map((b) => (
                <option key={b} value={b}>Batch {b}</option>
              ))}
            </select>
          </div>
        ))}
        {members.length === 0 && <p className="text-ghost">No members yet.</p>}
      </div>
    </div>
  );
}

/* ── Cancel lecture ─────────────────────────────────────────── */
function CancelLectureCard({ sectionId, timetable, setError, flash }) {
  const [date, setDate]               = useState(todayISO());
  const [timetableSlotId, setSlotId]  = useState("");
  const [subjectId, setSubjectId]     = useState("");
  const [reason, setReason]           = useState("");
  const [submitting, setSubmitting]   = useState(false);

  function jsDateToTimetableDay(isoDate) {
    const [y, m, d] = isoDate.split("-").map(Number);
    const jsDay = new Date(y, m - 1, d).getDay();
    if (jsDay === 0 || jsDay === 6) return null;
    return jsDay - 1;
  }

  const dayOfWeek = date ? jsDateToTimetableDay(date) : null;

  // FIX: only show slots that actually have something scheduled
  const daySlots = timetable.filter((s) => {
    if (s.dayOfWeek !== dayOfWeek || s.isBreak) return false;
    // Must have a lecture subject OR at least one lab with a subject
    const hasLecture = !!s.subject;
    const hasLab     = s.labSlots?.some((l) => !!l.subject);
    return hasLecture || hasLab;
  });

  const selectedSlot = daySlots.find((s) => s.id === timetableSlotId);

  // Build subject options from the selected slot
  const subjectOptions = selectedSlot
    ? [
        selectedSlot.subject
          ? { id: selectedSlot.subject.id, label: `${selectedSlot.subject.name} (lecture)` }
          : null,
        ...(selectedSlot.labSlots || [])
          .filter((l) => l.subject)
          .map((l) => ({ id: l.subject.id, label: `${l.subject.name} (lab B${l.batchNumber})` })),
      ].filter(Boolean)
    : [];

  async function handleSubmit(e) {
    e.preventDefault();
    setSubmitting(true); setError(null);
    try {
      await createCancellation(sectionId, {
        date, timetableSlotId, subjectId,
        reason: reason || undefined,
      });
      flash("Lecture marked as cancelled. Find a make-up slot on the Reschedules tab.");
      setSlotId(""); setSubjectId(""); setReason("");
    } catch (err) { setError(err.message); }
    finally { setSubmitting(false); }
  }

  return (
    <div className="surface admin__card admin__card--wide">
      <h3>Mark a lecture cancelled</h3>
      <p className="text-ghost" style={{ fontSize: "0.85rem", marginBottom: 16 }}>
        Only slots with something scheduled are shown. Paired lab slots are cancelled automatically.
      </p>
      <form onSubmit={handleSubmit} className="admin__cancel-form">
        <div className="field">
          <label>Date</label>
          <input type="date" value={date}
            onChange={(e) => { setDate(e.target.value); setSlotId(""); setSubjectId(""); }}
            required />
        </div>
        <div className="field">
          <label>Time slot</label>
          <select
            value={timetableSlotId}
            onChange={(e) => { setSlotId(e.target.value); setSubjectId(""); }}
            required
            disabled={dayOfWeek === null}
          >
            <option value="">
              {dayOfWeek === null ? "Weekend — no classes" : "Select a slot"}
            </option>
            {daySlots.map((s) => (
              <option key={s.id} value={s.id}>
                Slot {s.slotIndex + 1} · {TIME_SLOTS[s.slotIndex]}
                {s.subject ? ` · ${s.subject.name}` : " · Lab slot"}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>Subject</label>
          <select
            value={subjectId}
            onChange={(e) => setSubjectId(e.target.value)}
            required
            disabled={!selectedSlot}
          >
            <option value="">Select subject</option>
            {subjectOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>{opt.label}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>Reason (optional)</label>
          <input value={reason} onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Faculty on leave" />
        </div>
        <button className="btn btn--primary" type="submit"
          disabled={submitting || !subjectId}>
          {submitting ? "Marking…" : "Mark cancelled"}
        </button>
      </form>
    </div>
  );
}
