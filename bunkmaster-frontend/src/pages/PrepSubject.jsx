import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { deleteDocument, downloadDocument, getAnalysis, getGuide, listDocuments, setPrepared } from "../api/prep";
import UploadForm from "../components/UploadForm";
import { formatFriendlyDate, shiftDate, todayISO } from "../utils/dates";
import { practicePaper, studyPlan } from "../utils/study";
import "./Prep.css";

const TABS = [["topics", "What to study"], ["plan", "Study plan"], ["practice", "Practice paper"], ["syllabus", "Syllabus"], ["files", "Files"]];
const GROUPS = [
  ["high", "Keeps coming back", "Asked in most papers, weighted towards recent ones."],
  ["medium", "Comes up now and then", "Asked more than once."],
  ["low", "Asked once", "Could return, but there's no pattern yet."],
  ["unknown", "Asked so far", "Add at least 3 papers to see which topics repeat."],
];
const EXAMS = { end: "End semester", mid: "Mid semester", class: "Class test" };

export default function PrepSubject() {
  const { subjectId } = useParams();
  const { activeSectionId } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = TABS.some(([t]) => t === params.get("tab")) ? params.get("tab") : "topics";
  const exam = params.get("exam") || "";
  const [data, setData] = useState(null);
  const [docs, setDocs] = useState([]);
  const [limits, setLimits] = useState({ maxUploadMb: 25 });
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    try {
      const [a, d] = await Promise.all([getAnalysis(activeSectionId, subjectId, exam), listDocuments(activeSectionId)]);
      setData(a); setDocs(d.documents.filter((x) => x.subjectId === subjectId)); setLimits(d.limits); setError(null);
    } catch (err) { setError(err.message); }
  }, [activeSectionId, subjectId, exam]);
  useEffect(() => { load(); }, [load]);

  // Check again while files are being read
  const reading = docs.filter((d) => d.status === "processing").length;
  useEffect(() => {
    if (!reading) return undefined;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [reading, load]);

  const go = (key, value) => setParams((p) => { const n = new URLSearchParams(p); value ? n.set(key, value) : n.delete(key); return n; }, { replace: true });

  async function toggle(topic) {
    const next = !topic.prepared;
    const apply = (v) => setData((d) => ({ ...d, topics: d.topics.map((t) => (t.id === topic.id ? { ...t, prepared: v } : t)) }));
    apply(next);
    try { await setPrepared(activeSectionId, topic.questions.map((q) => q.id), next); } catch (err) { apply(!next); setError(err.message); }
  }

  if (!data) return <div className="app-shell">{error ? <><div className="error-banner">{error}</div><Link to="/prep">Back to all subjects</Link></> : <p>Reading your papers…</p>}</div>;

  const types = [...new Set(docs.filter((d) => d.kind === "pyq" && d.examType).map((d) => d.examType))];
  const hasPapers = data.papers.length > 0;

  return (
    <div className="app-shell">
      <Link to="/prep" className="back no-print">All subjects</Link>
      <div className="page-head no-print">
        <h1>{data.subject.name}</h1>
        <div className="row">
          {(types.length > 1 || exam) && (
            <select className="input exam-filter" value={exam} onChange={(e) => go("exam", e.target.value)} aria-label="Exam type">
              <option value="">All exams</option>
              {Object.entries(EXAMS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          )}
          {!uploading && <button className="btn btn--primary" onClick={() => setUploading(true)}>Upload a file</button>}
        </div>
      </div>
      {error && <div className="error-banner">{error}</div>}
      {uploading && <UploadForm sectionId={activeSectionId} subjectId={subjectId} subjects={[data.subject]} limits={limits} onClose={() => setUploading(false)} onUploaded={load} />}
      {reading > 0 && <div className="reading" role="status">Reading {reading} {reading === 1 ? "file" : "files"}. Scans take longer; you can leave this page.</div>}

      <div className="tabs no-print" role="tablist">
        {TABS.map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => go("tab", id === "topics" ? "" : id)}>{label}{id === "files" ? ` (${docs.length})` : ""}</button>)}
      </div>

      {tab === "files" ? <Files docs={docs} sectionId={activeSectionId} onChange={load} onError={setError} />
        : !hasPapers ? (
          <div className="empty">
            <h2>{exam ? "No papers for this exam yet" : "Start with past papers"}</h2>
            <p>Upload at least 3 question papers from earlier years. Photos and scans are fine. Then add notes and the syllabus to see where to read each topic.</p>
            <button className="btn btn--primary" onClick={() => setUploading(true)}>Upload papers</button>
          </div>
        ) : tab === "topics" ? <Topics data={data} sectionId={activeSectionId} onToggle={toggle} />
          : tab === "plan" ? <Plan data={data} onToggle={toggle} />
            : tab === "practice" ? <Practice data={data} />
              : <Syllabus data={data} />}
    </div>
  );
}

function Evidence({ data }) {
  const b = data.backtest;
  const years = data.papers.map((p) => p.examYear).filter(Boolean);
  const span = years.length ? (Math.min(...years) === Math.max(...years) ? `from ${years[0]}` : `from ${Math.min(...years)} to ${Math.max(...years)}`) : "";
  return (
    <section className="evidence" aria-label="How far to trust this">
      <p>
        Based on <strong>{data.papers.length} {data.papers.length === 1 ? "paper" : "papers"}</strong> {span}.{" "}
        {b ? (
          <>We checked it by hiding {b.runs.length === 1 ? "a paper" : `${b.runs.length} papers`} and predicting from the older ones. The top {b.topN} topics covered <strong>{b.covered}% of the marks</strong>, against {b.random}% for {b.topN} past topics picked at random.</>
        ) : <>With {data.papers.length < 3 ? "fewer than 3 papers" : "so few papers"}, treat this as a list of past questions, not a forecast.</>}
      </p>
      {b && b.covered - b.random < 10 && <p className="text-caution">That's a weak edge, so this subject's papers don't repeat much. Cover the whole syllabus.</p>}
      <p className="hint">Papers change. Use this to decide what to study first, not what to skip.</p>
    </section>
  );
}

function Topics({ data, sectionId, onToggle }) {
  const [open, setOpen] = useState(null);
  const [hideDone, setHideDone] = useState(false);
  const done = data.topics.filter((t) => t.prepared).length;
  const papers = [...data.papers].reverse();
  return (
    <>
      <Evidence data={data} />
      <div className="prep-bar">
        <span><strong>{done} of {data.topics.length}</strong> topics prepared</span>
        <label className="check"><input type="checkbox" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} />Hide prepared</label>
      </div>
      {GROUPS.map(([level, title, sub]) => {
        const list = data.topics.filter((t) => t.likelihood === level && !(hideDone && t.prepared));
        if (!list.length) return null;
        return (
          <section key={level} className="topic-group">
            <h2>{title}</h2><p>{sub}</p>
            <ol className="paper-sheet">
              {list.map((t) => (
                <li key={t.id} className={`topic ${t.prepared ? "topic--done" : ""}`}>
                  <input type="checkbox" checked={t.prepared} onChange={() => onToggle(t)} aria-label={`Prepared: ${t.title}`} />
                  <button className="topic__main" aria-expanded={open === t.id} onClick={() => setOpen(open === t.id ? null : t.id)}>
                    <span className="topic__title">{level === "high" ? <mark>{t.title}</mark> : t.title}</span>
                    <span className="topic__meta">
                      <span className="years" role="img" aria-label={`Asked in ${t.papersCount} of ${papers.length} papers`}>
                        {papers.map((p) => <i key={p.id} className={t.questions.some((q) => q.paper.id === p.id) ? "on" : ""} title={p.title}>{p.examYear ? `'${String(p.examYear).slice(2)}` : "?"}</i>)}
                      </span>
                      {t.unit && <span>{t.unit}</span>}
                    </span>
                  </button>
                  <span className="topic__marks" title="Average marks when it appears">{t.marksPerPaper ? `[${t.marksPerPaper}]` : ""}</span>
                  {open === t.id && <TopicDetail topic={t} data={data} sectionId={sectionId} />}
                </li>
              ))}
            </ol>
          </section>
        );
      })}
    </>
  );
}

function TopicDetail({ topic, data, sectionId }) {
  const [guide, setGuide] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function outline() {
    setBusy(true); setError(null);
    try { setGuide((await getGuide(sectionId, data.subject.id, topic.id)).guide); } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  return (
    <div className="topic__detail">
      <h3>How it was asked</h3>
      <ul className="asked">
        {topic.questions.map((q) => <li key={q.id}><span>{q.text}</span><em>{q.paper.examYear || q.paper.title}{q.marks ? `, ${q.marks} marks` : ""}</em></li>)}
      </ul>
      <h3>Where to read</h3>
      {topic.readFrom.length ? (
        <ul className="sources">
          {topic.readFrom.map((r, i) => <li key={i}><strong>{r.title}, page {r.page}</strong><p>{r.snippet}…</p></li>)}
        </ul>
      ) : <p>{data.sourceCount ? "Nothing in your notes or books matches this topic. That's a gap to fill." : "Upload notes or a book to see the pages that cover this."}</p>}
      {data.aiEnabled && !guide && <button className="btn btn--ghost btn--sm" onClick={outline} disabled={busy}>{busy ? "Writing an outline…" : "Outline an answer with AI"}</button>}
      {error && <p className="text-signal">{error}</p>}
      {guide && (
        <div className="guide">
          <h3>Answer outline</h3>
          <p>{guide.summary}</p>
          <ol>{guide.outline.map((o, i) => <li key={i}>{o.point}{o.source && <em> ({o.source.title}, page {o.source.page})</em>}</li>)}</ol>
          {guide.beyondNotes.length > 0 && <><h3>Not in your notes</h3><ul>{guide.beyondNotes.map((b, i) => <li key={i}>{b}</li>)}</ul></>}
          {guide.practice.length > 0 && <><h3>Try these</h3><ul>{guide.practice.map((b, i) => <li key={i}>{b}</li>)}</ul></>}
          <p className="hint">Written by AI. Check it against your notes before relying on it.</p>
        </div>
      )}
    </div>
  );
}

function Plan({ data, onToggle }) {
  const key = `bunkmaster_exam_${data.subject.id}`;
  const [date, setDate] = useState(() => { try { const d = localStorage.getItem(key); return d && d > todayISO() ? d : ""; } catch { return ""; } });
  const plan = useMemo(() => (date ? studyPlan(data.topics, date) : []), [data.topics, date]);
  const left = data.topics.filter((t) => !t.prepared).length;
  function pick(v) { setDate(v); try { localStorage.setItem(key, v); } catch { /* fine */ } }
  return (
    <>
      <div className="field plan-date"><label htmlFor="exam-date">When is the exam?</label>
        <input id="exam-date" type="date" value={date} min={shiftDate(todayISO(), 1)} onChange={(e) => pick(e.target.value)} /></div>
      {!date ? <p>Pick the date and your unprepared topics are spread over the days left, most valuable first.</p> : left === 0 ? (
        <div className="empty"><h2>Every topic is ticked off</h2><p>Use the days left for practice papers.</p></div>
      ) : (
        <ol className="plan">
          {plan.filter((d) => d.topics.length || d.revise).map((d) => (
            <li key={d.date} className={d.date === todayISO() ? "is-today" : ""}>
              <strong>{d.date === todayISO() ? "Today" : formatFriendlyDate(d.date)}</strong>
              {d.revise ? <p>Revise, and write one practice paper against the clock.</p> : (
                <ul>{d.topics.map((t) => (
                  <li key={t.id}><label className="check"><input type="checkbox" checked={t.prepared} onChange={() => onToggle(t)} />{t.title}</label>
                    {t.readFrom[0] && <span>{t.readFrom[0].title}, page {t.readFrom[0].page}</span>}</li>
                ))}</ul>
              )}
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

function Practice({ data }) {
  const latest = data.papers[0]?.marksFound;
  const [target, setTarget] = useState(latest >= 60 ? 70 : 30);
  const [n, setN] = useState(0);
  const paper = useMemo(() => practicePaper(data.topics, target), [data.topics, target, n]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <div className="prep-bar no-print">
        <label className="row">Total marks
          <select className="input" value={target} onChange={(e) => setTarget(Number(e.target.value))}>{[20, 30, 50, 60, 70, 80, 100].map((m) => <option key={m}>{m}</option>)}</select></label>
        <div className="row"><button className="btn btn--ghost" onClick={() => setN(n + 1)}>Make another</button><button className="btn btn--primary" onClick={() => window.print()}>Print</button></div>
      </div>
      {paper.questions.length === 0 ? <div className="empty"><h2>No marks to work with</h2><p>Add marks to the questions in your papers, from the Files tab.</p></div> : (
        <article className="exam">
          <header><h2>{data.subject.name}</h2><p>Practice paper</p><div><span>Time: {Math.max(0.5, Math.round((paper.total * 180) / 70 / 30) / 2)} hours</span><span>Marks: {paper.total}</span></div></header>
          <ol>{paper.questions.map((q) => <li key={q.id}><span>{q.text}</span><b>[{q.marks}]</b></li>)}</ol>
          <footer>Real questions from past papers, picked at random with repeated topics favoured. {paper.total < target && `Only ${paper.total} marks could be filled from your papers.`}</footer>
        </article>
      )}
    </>
  );
}

function Syllabus({ data }) {
  if (!data.hasSyllabus) return <div className="empty"><h2>No syllabus yet</h2><p>Upload it to see how marks split across units, and which topics have never been asked.</p></div>;
  if (!data.units.length) return <div className="empty"><h2>Units weren't recognised</h2><p>The syllabus needs headings like "Unit 1" or "Module 2". Try a text or Word version.</p></div>;
  const max = Math.max(...data.units.map((u) => u.share || 0), 1);
  return (
    <>
      <h2>Marks by unit</h2>
      <p className="sub">Share of all marks found across your {data.papers.length} papers.</p>
      <table className="units"><tbody>
        {data.units.map((u) => (
          <tr key={u.name}><th scope="row">{u.name}<span>{u.title}</span></th>
            <td><div className="units__bar"><span style={{ width: `${((u.share || 0) / max) * 100}%` }} /></div></td>
            <td className="units__n">{u.share === null ? "–" : `${u.share}%`}</td></tr>
        ))}
      </tbody></table>
      <h2>Not asked in these papers</h2>
      <p className="sub">In the syllabus, but no matching question was found. They may be due, or just rarely examined.</p>
      {data.neverAsked.length === 0 ? <p>Every syllabus topic has come up at least once.</p> : (
        <ul className="never">{data.neverAsked.map((t, i) => <li key={i}><strong>{t.name}</strong><span>{t.unit}</span></li>)}</ul>
      )}
    </>
  );
}

const KIND = { pyq: "Past papers", notes: "Notes", book: "Reference books", syllabus: "Syllabus" };
function Files({ docs, sectionId, onChange, onError }) {
  async function act(fn) { try { await fn(); } catch (err) { onError(err.message); } }
  if (!docs.length) return <div className="empty"><h2>No files yet</h2><p>Past papers, notes, books and the syllabus for this subject will be listed here.</p></div>;
  return Object.entries(KIND).map(([kind, label]) => {
    const list = docs.filter((d) => d.kind === kind).sort((a, b) => (b.examYear || 0) - (a.examYear || 0));
    if (!list.length) return null;
    return (
      <section key={kind} className="files"><h2>{label}</h2>
        <ul>{list.map((d) => (
          <li key={d.id}>
            <div><strong>{d.title}</strong>
              <span>{[d.examYear, d.examType && EXAMS[d.examType].toLowerCase(), d.status === "ready" && kind === "pyq" && `${d.questionCount} questions found`, d.status === "ready" && kind !== "pyq" && d.pageCount > 1 && `${d.pageCount} pages`, d.visibility === "private" ? "only you can see this" : `shared by ${d.uploadedBy?.name}`].filter(Boolean).join(", ")}</span>
              {d.status === "processing" && <span>Reading…</span>}
              {d.statusNote && d.status !== "processing" && <span className={d.status === "failed" ? "text-signal" : "text-caution"}>{d.statusNote}</span>}
            </div>
            <div className="row">
              {kind === "pyq" && d.status === "ready" && <Link className="btn btn--ghost btn--sm" to={`/prep/paper/${d.id}`}>{d.canEdit ? "Check questions" : "See questions"}</Link>}
              <button className="btn btn--ghost btn--sm" onClick={() => act(() => downloadDocument(sectionId, d))}>Download</button>
              {d.canEdit && <button className="btn btn--link" onClick={() => window.confirm(`Delete "${d.title}"? This can't be undone.`) && act(async () => { await deleteDocument(sectionId, d.id); await onChange(); })}>Delete</button>}
            </div>
          </li>
        ))}</ul>
      </section>
    );
  });
}
