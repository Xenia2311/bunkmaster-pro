import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { addQuestion, deleteQuestion, getQuestions, updateQuestion } from "../api/prep";
import { Title } from "../components/motion";
import "./Prep.css";

/** Check what was read from a paper, and fix anything the scan got wrong */
export default function PrepPaper() {
  const { documentId } = useParams();
  const { activeSectionId } = useAuth();
  const [doc, setDoc] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [editing, setEditing] = useState(null); // question id or "new"
  const [error, setError] = useState(null);

  async function load() {
    try { const r = await getQuestions(activeSectionId, documentId); setDoc(r.document); setQuestions(r.questions); } catch (err) { setError(err.message); }
  }
  useEffect(() => { load(); }, [activeSectionId, documentId]); // eslint-disable-line react-hooks/exhaustive-deps
  async function run(fn) { setError(null); try { await fn(); setEditing(null); await load(); } catch (err) { setError(err.message); } }

  if (!doc) return <div className="app-shell">{error ? <div className="error-banner">{error}</div> : <p>Loading…</p>}</div>;
  const total = questions.reduce((s, q) => s + (q.marks || 0), 0), missing = questions.filter((q) => q.marks === null).length;
  return (
    <div className="app-shell">
      <Link to={`/prep/${doc.subjectId}?tab=files`} className="back">Back to files</Link>
      <div className="page-head">
        <div><Title mark="underline" color="yellow" className="is-long">{doc.title}</Title>
          <p>{questions.length} questions, {total} marks including any choices.{missing > 0 && ` ${missing} ${missing === 1 ? "has" : "have"} no marks.`} {doc.canEdit ? "Fix anything that was read wrongly; the analysis updates straight away." : ""}</p></div>
        {doc.canEdit && editing !== "new" && <button className="btn btn--primary" onClick={() => setEditing("new")}>Add a question</button>}
      </div>
      {doc.statusNote && <div className="error-banner">{doc.statusNote}</div>}
      {error && <div className="error-banner">{error}</div>}
      {editing === "new" && <Editor onCancel={() => setEditing(null)} onSave={(b) => run(() => addQuestion(activeSectionId, documentId, b))} />}
      {questions.length === 0 && editing !== "new" ? <div className="empty"><h2>No questions yet</h2><p>None could be recognised in this file. Add them by hand to include this paper in the analysis.</p></div> : (
        <ol className="paper-sheet paper-sheet--edit">
          {questions.map((q) => (
            <li key={q.id}>{editing === q.id ? (
              <Editor question={q} onCancel={() => setEditing(null)} onSave={(b) => run(() => updateQuestion(activeSectionId, documentId, q.id, b))}
                onDelete={() => run(() => deleteQuestion(activeSectionId, documentId, q.id))} />
            ) : (
              <div className="q-row"><span className="q-row__label">{q.label}</span><span className="q-row__text">{q.text}</span>
                <span className={`topic__marks ${q.marks === null ? "text-signal" : ""}`}>{q.marks === null ? "No marks" : `[${q.marks}]`}</span>
                {doc.canEdit && <button className="btn btn--link" onClick={() => setEditing(q.id)} aria-label={`Edit question ${q.label || ""}`}>Edit</button>}</div>
            )}</li>
          ))}
        </ol>
      )}
    </div>
  );
}

function Editor({ question, onSave, onCancel, onDelete }) {
  const [text, setText] = useState(question?.text || "");
  const [marks, setMarks] = useState(question?.marks ?? "");
  return (
    <form className="surface q-edit" onSubmit={(e) => { e.preventDefault(); onSave({ text, marks: marks === "" ? null : Number(marks) }); }}>
      <div className="field"><label htmlFor="q-text">Question</label><textarea id="q-text" rows={3} value={text} onChange={(e) => setText(e.target.value)} required minLength={5} autoFocus /></div>
      <div className="field q-edit__marks"><label htmlFor="q-marks">Marks</label><input id="q-marks" type="number" min="0.5" max="100" step="0.5" value={marks} onChange={(e) => setMarks(e.target.value)} /></div>
      <div className="row"><button className="btn btn--primary btn--sm">Save question</button><button type="button" className="btn btn--ghost btn--sm" onClick={onCancel}>Cancel</button>
        {onDelete && <button type="button" className="btn btn--link" onClick={onDelete}>Delete question</button>}</div>
    </form>
  );
}
