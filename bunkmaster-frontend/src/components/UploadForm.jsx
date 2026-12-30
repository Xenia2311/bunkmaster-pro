import { useAuth } from "../context/AuthContext";
import { useState } from "react";
import { uploadDocument } from "../api/prep";

const KINDS = [
  { id: "pyq", label: "Past paper", hint: "A question paper from an earlier exam." },
  { id: "notes", label: "Notes", hint: "Teacher's notes, slides or your own." },
  { id: "book", label: "Reference book", hint: "Kept private to you, since most books can't be shared freely." },
  { id: "syllabus", label: "Syllabus", hint: "Used to show marks by unit and what has never been asked." },
];
const yearIn = (name) => { const y = name.match(/(?:19|20)\d{2}/)?.[0]; return y && Number(y) <= new Date().getFullYear() ? y : ""; };

export default function UploadForm({ sectionId, subjects, subjectId: fixed, limits, onClose, onUploaded }) {
  const { isPersonal } = useAuth();
  const [kind, setKind] = useState("pyq");
  const [subjectId, setSubjectId] = useState(fixed || (subjects.length === 1 ? subjects[0].id : ""));
  const [examType, setExamType] = useState("end");
  const [visibility, setVisibility] = useState("section");
  const [items, setItems] = useState([]); // { file, year, state, message }
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [asked, setAsked] = useState(false); // tried to upload with something missing

  function pick(list) {
    const files = [...list]; // copy now: the browser empties the list when the input resets
    setItems((prev) => [...prev, ...files.map((file) => ({
      file, year: yearIn(file.name),
      state: file.size > limits.maxUploadMb * 1024 * 1024 ? "error" : "new",
      message: file.size > limits.maxUploadMb * 1024 * 1024 ? `Over the ${limits.maxUploadMb} MB limit` : "",
    }))]);
  }
  const canSort = !fixed && ["pyq", "syllabus"].includes(kind);
  const auto = subjectId === "auto";
  const patch = (i, p) => setItems((prev) => prev.map((x, j) => (j === i ? { ...x, ...p } : x)));
  function chooseKind(id) {
    if (subjectId === "auto" && !["pyq", "syllabus"].includes(id)) setSubjectId("");
    setKind(id); setVisibility(id === "book" ? "private" : "section"); }

  async function submit(e) {
    e.preventDefault();
    if (missing) {
      setAsked(true);
      document.getElementById(missing.id)?.focus();
      return;
    }
    setBusy(true);
    let failed = false;
    for (const [i, it] of items.entries()) {
      if (it.state === "done" || it.file.size > limits.maxUploadMb * 1024 * 1024) continue;
      patch(i, { state: "sending", message: "Uploading…" });
      const onProgress = (n) => patch(i, { message: n < 100 ? `Uploading ${n}%` : "Saving on the server…" });
      try {
        await uploadDocument(sectionId, { subjectId, kind, visibility, examYear: kind === "pyq" && !auto ? it.year : "", examType: kind === "pyq" && !auto ? examType : "", file: it.file }, onProgress);
        patch(i, { state: "done", message: "Uploaded" });
      } catch (err) { failed = true; patch(i, { state: "error", message: err.message }); }
    }
    setBusy(false);
    await onUploaded();
    if (!failed) onClose();
  }
  const waiting = items.filter((i) => i.state !== "done");
  const noYear = kind === "pyq" && !auto ? items.findIndex((i) => i.state !== "done" && !i.year) : -1;
  const missing = !subjectId ? { id: "up-sub", text: "Choose a subject first." }
    : !waiting.length ? { id: "up-file", text: "Choose a file first." }
      : noYear >= 0 ? { id: `up-year-${noYear}`, text: `Type the year of the exam next to "${items[noYear].file.name}".` } : null;

  return (
    <form className="surface upload" onSubmit={submit} noValidate>
      <h2>Upload files</h2>
      <fieldset className="kinds">
        <legend className="label">What is it?</legend>
        {KINDS.map((k) => (
          <label key={k.id} className={kind === k.id ? "is-on" : ""}>
            <input type="radio" name="kind" checked={kind === k.id} onChange={() => chooseKind(k.id)} />{k.label}
          </label>
        ))}
        <p className="hint">{KINDS.find((k) => k.id === kind).hint}</p>
      </fieldset>
      <div className="upload__grid">
        {!fixed && (
          <div className="field"><label htmlFor="up-sub">Subject</label>
            <select id="up-sub" value={subjectId} onChange={(e) => setSubjectId(e.target.value)} required>
              <option value="">Choose a subject</option>
              {canSort && <option value="auto">Several subjects: sort it for me</option>}
              {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select></div>
        )}
        {kind === "pyq" && !auto && (
          <div className="field"><label htmlFor="up-type">Exam</label>
            <select id="up-type" value={examType} onChange={(e) => setExamType(e.target.value)}>
              <option value="end">End semester</option><option value="mid">Mid semester</option><option value="class">Class test</option>
            </select></div>
        )}
        {!isPersonal && <div className="field"><label htmlFor="up-vis">Who can see it</label>
          <select id="up-vis" value={visibility} onChange={(e) => setVisibility(e.target.value)}>
            <option value="section">Everyone in my class</option><option value="private">Only me</option>
          </select></div>}
      </div>
      {auto && <p className="hint">One file with all your subjects is fine. It gets split by subject{kind === "pyq" ? ", year and exam" : ""}, and you check the result before anything is saved.</p>}
      <label className={`drop ${over ? "drop--over" : ""}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files); }}>
        <input id="up-file" type="file" multiple accept=".pdf,.docx,.pptx,.txt,.md,image/jpeg,image/png,image/webp" onChange={(e) => { pick(e.target.files); e.target.value = ""; }} />
        <strong>Choose files or drop them here</strong>
        <span>PDF, Word, PowerPoint or a clear photo, up to {limits.maxUploadMb} MB each. Scans work too.</span>
      </label>
      {items.length > 0 && (
        <ul className="upload__list">
          {items.map((it, i) => (
            <li key={i}>
              <span className="upload__name">{it.file.name}</span>
              {kind === "pyq" && !auto && it.state !== "done" && (
                <label>Year of exam <input id={`up-year-${i}`} className={`input ${asked && !it.year ? "input--missing" : ""}`} placeholder="2024" type="number" min="1990" max={new Date().getFullYear()} value={it.year} onChange={(e) => patch(i, { year: e.target.value })} required /></label>
              )}
              {it.message && <span role="status" className={it.state === "error" ? "text-signal" : "text-go"}>{it.message}</span>}
              {it.state !== "sending" && it.state !== "done" && <button type="button" className="btn btn--link" onClick={() => setItems((p) => p.filter((_, j) => j !== i))}>Remove</button>}
            </li>
          ))}
        </ul>
      )}
      {missing && (asked || items.length > 0) && <p className={asked ? "text-signal" : "text-caution"} role="alert">{missing.text}</p>}
      <div className="row">
        <button className="btn btn--primary" disabled={busy}>{busy ? "Uploading…" : `Upload${waiting.length > 1 ? ` ${waiting.length} files` : ""}`}</button>
        <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}
