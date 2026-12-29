import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { confirmCombined, discardCombined, getCombined } from "../api/prep";
import { listSubjects } from "../api/subjects";
import { Title } from "../components/motion";
import "./Prep.css";

const SKIP = "", NEW = "new";

/** Check how a combined file was split before anything is saved */
export default function PrepSort() {
  const { fileId } = useParams();
  const { activeSectionId } = useAuth();
  const navigate = useNavigate();
  const [file, setFile] = useState(null);
  const [subjects, setSubjects] = useState([]);
  const [mayAdd, setMayAdd] = useState(false);
  const [rows, setRows] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [f, s] = await Promise.all([getCombined(activeSectionId, fileId), listSubjects(activeSectionId)]);
      setFile(f.file); setSubjects(s.subjects); setMayAdd(f.mayAddSubjects); setError(null);
      if (f.file.status === "review") setRows(f.file.parts.map((p) => ({ ...p, choice: p.subjectId || SKIP, newName: p.title, examYear: p.examYear || "", examType: p.examType || "end" })));
    } catch (err) { setError(err.message); }
  }, [activeSectionId, fileId]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (file?.status !== "processing") return undefined;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [file?.status, load]);

  const patch = (id, p) => setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...p } : r)));
  const saving = rows.filter((r) => r.choice !== SKIP);
  const isPapers = file?.kind === "pyq";
  const noun = isPapers ? ["paper", "papers"] : ["syllabus", "syllabuses"];

  async function save() {
    const bad = saving.find((r) => (isPapers && !r.examYear) || (r.choice === NEW && !r.newName.trim()));
    if (bad) {
      setError(bad.choice === NEW && !bad.newName.trim() ? "Give the new subject a name." : `Type the year for "${bad.title || `pages ${bad.pageFrom} to ${bad.pageTo}`}".`);
      document.getElementById(`${bad.choice === NEW && !bad.newName.trim() ? "name" : "year"}-${bad.id}`)?.focus();
      return;
    }
    setBusy(true); setError(null);
    try {
      await confirmCombined(activeSectionId, fileId, saving.map((r) => ({
        id: r.id, ...(r.choice === NEW ? { newSubject: r.newName.trim() } : { subjectId: r.choice }), ...(isPapers ? { examYear: Number(r.examYear), examType: r.examType } : {}),
      })));
      navigate("/prep");
    } catch (err) { setError(err.message); setBusy(false); }
  }
  async function discard() {
    if (!window.confirm("Discard this upload? Nothing from it will be saved.")) return;
    try { await discardCombined(activeSectionId, fileId); navigate("/prep"); } catch (err) { setError(err.message); }
  }

  if (!file) return <div className="app-shell">{error ? <><div className="error-banner">{error}</div><Link to="/prep">Back to Exam prep</Link></> : <p>Loading…</p>}</div>;
  if (file.status !== "review") {
    return (
      <div className="app-shell"><Link to="/prep" className="back">Back to Exam prep</Link>
        <div className="empty"><h2>{file.status === "failed" ? "This file couldn't be sorted" : "Reading your file"}</h2>
          <p>{file.status === "failed" ? file.statusNote : file.pagesTotal ? `${file.pagesRead} of ${file.pagesTotal} pages read. Scanned pages take longer.` : "This can take a few minutes for scans."}</p>
          {file.status === "failed" && <button className="btn btn--primary" onClick={discard}>Remove it</button>}</div></div>
    );
  }
  const unknown = rows.filter((r) => !r.subjectId).length;
  const noYear = isPapers ? saving.filter((r) => !r.examYear).length : 0;

  return (
    <div className="app-shell">
      <Link to="/prep" className="back">Back to Exam prep</Link>
      <div className="page-head"><div><Title mark="tick" color="green">Check the sorting</Title>
        <p>{file.fileName} holds {rows.length} {rows.length === 1 ? noun[0] : noun[1]}. Fix anything that's wrong, then save.{unknown > 0 && ` ${unknown} ${unknown === 1 ? "isn't" : "aren't"} one of your subjects, so ${unknown === 1 ? "it's" : "they're"} set to not save.`}{noYear > 0 && ` ${noYear} ${noYear === 1 ? "paper needs" : "papers need"} a year: it couldn't be read, so type it in.`}</p></div></div>
      {file.statusNote && <div className="error-banner">{file.statusNote}</div>}
      {error && <div className="error-banner" role="alert">{error}</div>}
      <ol className="paper-sheet sort">
        {rows.map((r) => (
          <li key={r.id} className={r.choice === SKIP ? "sort__skip" : ""}>
            <div className="sort__about">
              <strong>{r.title || "No subject printed"}</strong>
              <span>{r.pageFrom === r.pageTo ? `Page ${r.pageFrom}` : `Pages ${r.pageFrom} to ${r.pageTo}`}, {r.count} {isPapers ? "questions" : "units"}</span>
              <span className={r.sure ? "text-go" : "text-caution"}>{r.sure ? r.reason : r.subjectId ? `${r.reason}. Please check.` : r.reason}</span>
              <details><summary>Show the text</summary><ul>{r.preview.map((t, i) => <li key={i}>{t}</li>)}</ul></details>
            </div>
            <div className="sort__set">
              <div className="field"><label htmlFor={`sub-${r.id}`}>Save to</label>
                <select id={`sub-${r.id}`} value={r.choice} onChange={(e) => patch(r.id, { choice: e.target.value })}>
                  <option value={SKIP}>Don't save</option>
                  {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  {mayAdd && <option value={NEW}>A new subject…</option>}
                </select></div>
              {r.choice === NEW && <div className="field"><label htmlFor={`name-${r.id}`}>New subject</label><input id={`name-${r.id}`} value={r.newName} maxLength={100} onChange={(e) => patch(r.id, { newName: e.target.value })} /></div>}
              {isPapers && r.choice !== SKIP && (
                <>
                  <div className="field sort__year"><label htmlFor={`year-${r.id}`}>Year</label><input id={`year-${r.id}`} type="number" min="1990" max={new Date().getFullYear()} placeholder="Type it" value={r.examYear} onChange={(e) => patch(r.id, { examYear: e.target.value })} /></div>
                  <div className="field"><label htmlFor={`type-${r.id}`}>Exam</label>
                    <select id={`type-${r.id}`} value={r.examType} onChange={(e) => patch(r.id, { examType: e.target.value })}><option value="end">End semester</option><option value="mid">Mid semester</option><option value="class">Class test</option></select></div>
                </>
              )}
            </div>
          </li>
        ))}
      </ol>
      {rows.some((r) => r.choice === NEW) && <p className="hint">New subjects are added for the whole class, and also show up in attendance.</p>}
      <div className="row sort__save">
        <button className="btn btn--primary" disabled={!saving.length || busy} onClick={save}>{busy ? "Saving…" : `Save ${saving.length} ${saving.length === 1 ? noun[0] : noun[1]}`}</button>
        <button className="btn btn--ghost" onClick={discard} disabled={busy}>Discard upload</button>
      </div>
    </div>
  );
}
