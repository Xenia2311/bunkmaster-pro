import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { discardCombined, listCombined, listDocuments } from "../api/prep";
import { listSubjects } from "../api/subjects";
import PlanView from "../components/PlanView";
import UploadForm from "../components/UploadForm";
import { Title } from "../components/motion";
import "./Prep.css";

export default function Prep() {
  const { activeSectionId, isClassAdmin, isPast } = useAuth();
  const [subjects, setSubjects] = useState(null);
  const [docs, setDocs] = useState([]);
  const [combined, setCombined] = useState([]);
  const [limits, setLimits] = useState({ maxUploadMb: 25 });
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    try {
      const [s, d, c] = await Promise.all([listSubjects(activeSectionId), listDocuments(activeSectionId), listCombined(activeSectionId)]);
      setCombined(c.files); setSubjects(s.subjects); setDocs(d.documents); setLimits(d.limits); setError(null);
    } catch (err) { setError(err.message); }
  }, [activeSectionId]);
  useEffect(() => { load(); }, [load]);

  // Keep checking while uploaded files are being read
  const reading = docs.filter((d) => d.status === "processing").length;
  const sorting = combined.filter((c) => c.status === "processing").length;
  useEffect(() => {
    if (!reading && !sorting) return undefined;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [reading, sorting, load]);
  const failed = docs.filter((d) => d.status === "failed");

  const count = (id, kinds) => docs.filter((d) => d.subjectId === id && kinds.includes(d.kind) && d.status === "ready").length;
  const say = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  return (
    <div className="app-shell">
      <div className="page-head">
        <div>
          <Title mark="aplus" color="red">Exam prep</Title>
          <p>Add past papers, notes and books. BunkMaster finds what keeps getting asked and where to read it.</p>
        </div>
        {subjects?.length > 0 && !uploading && <div className="row">{!isPast && <Link className="btn btn--ghost" to="/prep/plan">Study plan</Link>}{!isPast && <button className="btn btn--primary" onClick={() => setUploading(true)}>Upload a file</button>}</div>}
      </div>
      {error && <div className="error-banner">{error}</div>}
      {uploading && (
        <UploadForm sectionId={activeSectionId} subjects={subjects} limits={limits} onClose={() => setUploading(false)} onUploaded={load} />
      )}
      {reading > 0 && <div className="reading" role="status">Uploaded. Now reading {reading} {reading === 1 ? "file" : "files"}. Scans take longer; you can leave this page.</div>}
      {combined.map((c) => (
        <div key={c.id} className="reading sort-card">
          <span><strong>{c.fileName}</strong>{" "}
            {c.status === "processing" ? (c.pagesTotal ? `is being read: ${c.pagesRead} of ${c.pagesTotal} pages.` : "is being read. You can leave this page.")
              : c.status === "review" ? "is sorted by subject. Check it, then save." : `couldn't be sorted. ${c.statusNote || ""}`}</span>
          {c.status === "review" && <Link className="btn btn--primary btn--sm" to={`/prep/sort/${c.id}`}>Check and save</Link>}
          {c.status === "failed" && <button className="btn btn--ghost btn--sm" onClick={async () => { await discardCombined(activeSectionId, c.id).catch((e) => setError(e.message)); load(); }}>Remove</button>}
        </div>
      ))}
      {subjects?.length > 0 && !isPast && <PlanView sectionId={activeSectionId} subjects={subjects} compact />}
      {failed.map((d) => <div key={d.id} className="error-banner">{d.title}: {d.statusNote} <Link to={`/prep/${d.subjectId}?tab=files`}>See files</Link></div>)}
      {!subjects ? <p>Loading…</p> : subjects.length === 0 ? (
        <div className="empty">
          <h2>Add subjects first</h2>
          <p>{isClassAdmin ? "Exam prep is organised by subject." : "Your class rep needs to add subjects before files can be uploaded."}</p>
          {isClassAdmin && <Link className="btn btn--primary" to="/admin">Add subjects</Link>}
        </div>
      ) : (
        <ul className="prep-subjects">
          {subjects.map((s) => {
            const busy = docs.filter((d) => d.subjectId === s.id && d.status === "processing").length;
            const papers = count(s.id, ["pyq"]), sources = count(s.id, ["notes", "book"]);
            return (
              <li key={s.id}>
                <Link to={`/prep/${s.id}`}>
                  <strong>{s.name}</strong>
                  <span>{say(papers, "past paper", "past papers")}, {say(sources, "set of notes or book", "notes and books")}</span>
                  <em className={!busy && papers >= 3 ? "is-ready" : ""}>{busy ? `Reading ${say(busy, "file", "files")}…` : papers >= 3 ? "Ready to analyse" : papers === 0 && docs.some((d) => d.subjectId === s.id && d.status === "ready") ? "Topics ready, no past papers" : papers === 0 ? "Start with papers or a syllabus" : `${say(3 - papers, "more paper", "more papers")} for likely topics`}</em>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
