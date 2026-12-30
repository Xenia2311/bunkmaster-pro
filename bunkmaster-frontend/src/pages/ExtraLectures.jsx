import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import {
  listExtraLectures,
  createExtraLecture,
  updateExtraLectureAttendance,
  deleteExtraLecture,
} from "../api/extraLectures";
import { getMembers } from "../api/attendance";
import { listSubjects } from "../api/subjects";
import { todayISO, formatFriendlyDate } from "../utils/dates";
import QuickMark from "../components/QuickMark";
import { Title } from "../components/motion";
import "../styles/page.css";
import "./ExtraLectures.css";
import "../components/Everyday.css";

export default function ExtraLectures() {
  const { activeSectionId, isClassAdmin, isPersonal } = useAuth();
  const [extras, setExtras]     = useState([]);
  const [members, setMembers]   = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [loading, setLoading]   = useState(true);
  const [error, setError]       = useState(null);
  const [success, setSuccess]   = useState(null);
  const [showForm, setShowForm] = useState(false);
  // Which extra lecture's attendance is expanded
  const [expandedId, setExpandedId] = useState(null);

  const load = useCallback(async () => {
    if (!activeSectionId) return;
    setLoading(true); setError(null);
    try {
      const [e, m, s] = await Promise.all([
        listExtraLectures(activeSectionId),
        getMembers(activeSectionId, { full: false }),
        listSubjects(activeSectionId),
      ]);
      setExtras(e.extraLectures);
      setMembers(m.members);
      setSubjects(s.subjects);
    } catch (err) { setError(err.message); }
    finally { setLoading(false); }
  }, [activeSectionId]);

  useEffect(() => { load(); }, [load]);

  async function handleDelete(id) {
    if (!window.confirm("Delete this extra lecture and its attendance records?")) return;
    setError(null);
    try {
      await deleteExtraLecture(activeSectionId, id);
      setExtras((prev) => prev.filter((e) => e.id !== id));
      if (expandedId === id) setExpandedId(null);
    } catch (err) { setError(err.message); }
  }

  async function handleAttendanceEdit(extraId, recordId, status) {
    setError(null);
    try {
      await updateExtraLectureAttendance(activeSectionId, extraId, { recordId, status });
      // Update local state
      setExtras((prev) => prev.map((e) => {
        if (e.id !== extraId) return e;
        const attendance = e.attendance.map((a) =>
          a.recordId === recordId ? { ...a, status } : a
        );
        const attended = attendance.filter((a) => a.status === "attended").length;
        return {
          ...e,
          attendance,
          summary: { ...e.summary, attended, missed: attendance.filter((a) => a.status === "missed").length, unmarked: attendance.filter((a) => a.status === "not_yet_occurred").length },
        };
      }));
    } catch (err) { setError(err.message); }
  }

  async function markRest(e) {
    setError(null);
    try {
      await createExtraLecture(activeSectionId, { date: String(e.date).slice(0, 10), subjectId: e.subject.id, startTime: e.startTime || undefined, batchNumber: e.batchNumber || undefined, online: e.online, reason: e.reason || undefined,
        attendance: e.attendance.filter((a) => a.status === "not_yet_occurred").map((a) => ({ userId: a.userId, status: "attended" })) });
      load();
    } catch (err) { setError(err.message); }
  }

  if (!isClassAdmin) {
    return (
      <div className="app-shell">
        <div className="surface" style={{ textAlign: "center", padding: 48 }}>
          <h2>CR/SR only</h2>
          <p>Only Class Representatives and Student Representatives can manage extra lectures.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <div className="el-header">
        <div>
          <div className="eyebrow">Attendance</div>
          <Title mark="scribble" color="green">Extra Lectures</Title>
          <p>Saturday, evening or online lectures that aren't on the timetable. They count like any other.</p>
        </div>
        <button className="btn btn--primary" onClick={() => setShowForm((v) => !v)}>
          {showForm ? "Cancel" : "Add extra lecture"}
        </button>
      </div>

      {error   && <div className="error-banner">{error}</div>}
      {success && <div className="success-banner">{success}</div>}

      {showForm && (
        <ExtraLectureForm
          sectionId={activeSectionId}
          members={members}
          subjects={subjects}
          onSaved={(extra) => {
            setShowForm(false);
            setSuccess(`Extra lecture saved: ${extra.subject?.name || ""}.`);
            setTimeout(() => setSuccess(null), 3000);
            load(); // reload to get full attendance data
          }}
          onError={setError}
        />
      )}

      {loading ? (
        <p className="text-ghost">Loading…</p>
      ) : extras.length === 0 ? (
        <div className="surface el-empty">
          <h3>No extra lectures yet</h3>
          <p>Add one when a lecture is held outside the timetable, like on a Saturday or online in the evening.</p>
        </div>
      ) : (
        <div className="el-list">
          {extras.map((e) => (
            <div key={e.id} className="surface el-card">
              <div className="el-card__header">
                <div className="el-card__left">
                  <div className="el-card__subject">{e.subject.name}</div>
                  <div className="hint">{[`${formatFriendlyDate(e.date)}${e.startTime ? ` at ${e.startTime}` : ""}`, e.online && "online", e.batchNumber && `batch ${e.batchNumber}`].filter(Boolean).join(", ")}</div>
                  {e.reason && <p className="el-card__reason">"{e.reason}"</p>}
                  <div className="el-card__summary">{isPersonal ? <span className={`stat-pill stat-pill--${e.summary.attended ? "go" : e.summary.missed ? "signal" : "caution"}`}>{e.summary.attended ? "Attended" : e.summary.missed ? "Missed" : "Not marked"}</span> : <>
                    <span className="stat-pill stat-pill--go">{e.summary.attended} present</span>
                    <span className="stat-pill stat-pill--signal">{e.summary.missed} absent</span>
                    {e.summary.unmarked > 0 && <span className="stat-pill stat-pill--caution">{e.summary.unmarked} not marked</span>}</>}
                  </div>
                </div>
                <div className="el-card__actions">
                  {isPersonal ? e.attendance.slice(0, 1).map((a) => [["attended", "Attended", "btn--go"], ["missed", "Missed", "btn--primary"]].map(([v, l, c]) => <button key={v} className={`btn btn--sm ${a.status === v ? c : "btn--ghost"}`} onClick={() => handleAttendanceEdit(e.id, a.recordId, v)}>{l}</button>)) : <button
                    className="btn btn--ghost btn--sm"
                    onClick={() => setExpandedId(expandedId === e.id ? null : e.id)}
                  >
                    {expandedId === e.id ? "Hide attendance" : e.summary.unmarked ? "Mark attendance" : "View or edit"}
                  </button>}
                  <button className="btn btn--ghost btn--sm" onClick={() => handleDelete(e.id)}>
                    Delete
                  </button>
                </div>
              </div>

              {/* ── Expanded attendance view/edit ── */}
              {expandedId === e.id && (
                <div className="el-attendance-view">
                  <div className="el-attendance-view__header row">
                    <span className="hint">P is present, A is absent.</span>
                    {e.summary.unmarked > 0 && <button className="btn btn--go btn--sm" onClick={() => markRest(e)}>Mark the other {e.summary.unmarked} present</button>}
                  </div>
                  <div className="el-attendance-grid">
                    {e.attendance.map((a) => (
                      <div key={a.recordId}
                        className={`el-att-row ${a.status === "attended" ? "el-att-row--present" : a.status === "missed" ? "el-att-row--absent" : ""}`}>
                        <div className="el-att-roll mono">
                          {a.rollNumber ? `#${a.rollNumber}` : "—"}
                        </div>
                        <div className="el-att-name">{a.name}</div>
                        <div className="el-att-btns">
                          <button
                            className={`btn btn--sm ${a.status === "attended" ? "btn--go" : "btn--ghost"}`}
                            onClick={() => handleAttendanceEdit(e.id, a.recordId, "attended")}
                          >P</button>
                          <button
                            className={`btn btn--sm ${a.status === "missed" ? "btn--primary" : "btn--ghost"}`}
                            onClick={() => handleAttendanceEdit(e.id, a.recordId, "missed")}
                          >A</button>
                        </div>
                      </div>
                    ))}
                    {e.attendance.length === 0 && (
                      <p className="text-ghost">No attendance records yet.</p>
                    )}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ExtraLectureForm({ sectionId, members, subjects, onSaved, onError }) {
  const { isPersonal } = useAuth();
  const [f, setF] = useState({ date: todayISO(), startTime: "", subjectId: "", batchNumber: "", online: false, reason: "", notify: !isPersonal });
  const [later, setLater] = useState(false);
  const [attendance, setAttendance] = useState({});
  const [saving, setSaving] = useState(false);
  const set = (p) => setF((prev) => ({ ...prev, ...p }));
  const future = f.date > todayISO(), marking = !later && !future;

  const people = members.filter((m) => !f.batchNumber || m.batchNumber === Number(f.batchNumber)).sort((a, b) =>
    (a.rollNumber ?? Infinity) - (b.rollNumber ?? Infinity) || a.name.localeCompare(b.name));
  const marked = people.filter((m) => attendance[m.userId]).length;
  const markAll = (status) => setAttendance(Object.fromEntries(people.map((m) => [m.userId, status])));

  const mine = isPersonal && people[0] ? attendance[people[0].userId] : null;

  async function handleSubmit(e) {
    e.preventDefault();
    if (isPersonal && marking && !mine) { onError("Say whether you were there, or tick Mark attendance later."); return; }
    onError(null); setSaving(true);
    try {
      const res = await createExtraLecture(sectionId, {
        ...f, reason: f.reason.trim() || undefined, batchNumber: f.batchNumber ? Number(f.batchNumber) : undefined,
        ...(marking ? { attendance: people.map((m) => ({ userId: m.userId, status: attendance[m.userId] || "missed" })) } : {}),
      });
      onSaved({ ...res.extraLecture, subject: subjects.find((s) => s.id === f.subjectId) });
    } catch (err) { onError(err.message); setSaving(false); }
  }

  return (
    <form className="surface el-form" onSubmit={handleSubmit}>
      <h2>Add an extra lecture</h2>
      <div className="el-form__top">
        <div className="field"><label htmlFor="el-sub">Subject</label><select id="el-sub" value={f.subjectId} onChange={(e) => set({ subjectId: e.target.value })} required><option value="">Choose a subject</option>{subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
        <div className="field"><label htmlFor="el-date">Date</label><input id="el-date" type="date" value={f.date} onChange={(e) => set({ date: e.target.value })} required /></div>
        <div className="field"><label htmlFor="el-time">Starts at</label><input id="el-time" type="time" value={f.startTime} onChange={(e) => set({ startTime: e.target.value })} /></div>
        {!isPersonal && <div className="field"><label htmlFor="el-batch">Who is it for?</label><select id="el-batch" value={f.batchNumber} onChange={(e) => set({ batchNumber: e.target.value })}><option value="">Whole class</option>{[1, 2, 3, 4].map((b) => <option key={b} value={b}>Batch {b}</option>)}</select></div>}
        <div className="field"><label htmlFor="el-why">Note (optional)</label><input id="el-why" value={f.reason} maxLength={200} onChange={(e) => set({ reason: e.target.value })} placeholder="Meeting link or room" /></div>
      </div>
      <div className="el-form__checks">
        <label className="check"><input type="checkbox" checked={f.online} onChange={(e) => set({ online: e.target.checked })} />It's online</label>
        {!isPersonal && <label className="check"><input type="checkbox" checked={f.notify} onChange={(e) => set({ notify: e.target.checked })} />Post it on the notice board too</label>}
        {!future && <label className="check"><input type="checkbox" checked={later} onChange={(e) => setLater(e.target.checked)} />Mark attendance later</label>}
      </div>
      {marking && isPersonal ? (
        <fieldset className="kinds">{[["attended", "I was there"], ["missed", "I missed it"]].map(([v, l]) => <label key={v} className={mine === v ? "is-on" : ""}><input type="radio" name="el-me" checked={mine === v} onChange={() => markAll(v)} />{l}</label>)}</fieldset>
      ) : !marking ? <p className="hint">{isPersonal ? "It appears on Today that day. It counts once you mark it." : "It appears on everyone's Today page that day. It counts once it's marked, by you here or by each student."}</p> : (
        <div className="el-attendance">
          <div className="el-attendance__header">
            <div className="hint">{marked} of {people.length} marked. Anyone left blank is saved as absent.</div>
            <div style={{ display: "flex", gap: 8 }}><button type="button" className="btn btn--sm btn--go" onClick={() => markAll("attended")}>All present</button><button type="button" className="btn btn--sm btn--primary" onClick={() => markAll("missed")}>All absent</button></div>
          </div>
          <QuickMark key={f.batchNumber} id="extra" members={people} marks={attendance} onMarks={(m) => setAttendance((p) => ({ ...p, ...m }))} />
          <div className="el-attendance__grid">
            {people.map((m) => {
              const val = attendance[m.userId] || "", pick = (status) => setAttendance((p) => ({ ...p, [m.userId]: status }));
              return (
                <div key={m.userId} className={`el-member ${val === "attended" ? "el-member--present" : val === "missed" ? "el-member--absent" : ""}`}>
                  <div className="el-member__roll mono">{m.rollNumber ? `#${m.rollNumber}` : "—"}</div><div className="el-member__name">{m.name}</div>
                  <div className="el-member__btns">
                    <button type="button" aria-label={`${m.name} present`} className={`btn btn--sm ${val === "attended" ? "btn--go" : "btn--ghost"}`} onClick={() => pick("attended")}>P</button>
                    <button type="button" aria-label={`${m.name} absent`} className={`btn btn--sm ${val === "missed" ? "btn--primary" : "btn--ghost"}`} onClick={() => pick("missed")}>A</button>
                  </div>
                </div>);
            })}
          </div>
        </div>
      )}
      <button className="btn btn--primary" style={{ justifySelf: "start", alignSelf: "flex-start" }} disabled={saving || !f.subjectId}>{saving ? "Saving…" : marking ? "Save lecture and attendance" : "Add lecture"}</button>
    </form>
  );
}
