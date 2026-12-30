import { useCallback, useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { getTimetable, updateTimetableSlot } from "../api/timetable";
import { listSubjects } from "../api/subjects";
import { resyncTimetable } from "../api/everyday";
import { DAY_NAMES, TIME_SLOTS, formatFriendlyDate, todayISO } from "../utils/dates";
import PausedBar from "../components/PausedBar";
import { Title } from "../components/motion";
import "../styles/page.css";
import "./Timetable.css";
import "../components/Everyday.css";

export default function Timetable() {
  const { activeSectionId, activeMembership, isClassAdmin: isAdmin, isPast } = useAuth();
  const [about, setAbout]       = useState({ from: null, pausedFrom: null, earlier: [] });
  const [viewing, setViewing]   = useState(""); // the last day of an older timetable, to look at it
  const [startsNew, setStartsNew] = useState(null); // asked every time: guessing wrong would change past days
  const [startDate, setStartDate] = useState(todayISO());
  const [notice, setNotice]     = useState(null);
  const isClassAdmin = isAdmin && !viewing;
  const semesterStart = activeMembership?.section?.semesterStartDate ? String(activeMembership.section.semesterStartDate).slice(0, 10) : null;
  const [slots, setSlots]       = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [loading, setLoading]   = useState(true);
  const [saving, setSaving]     = useState(false);
  const [error, setError]       = useState(null);
  const [saved, setSaved]       = useState(false);
  const [labView, setLabView]   = useState(false);
  const [pending, setPending]   = useState({});
  const { state } = useLocation();
  const myBatch = activeMembership?.batchNumber || 1;

  const load = useCallback(async () => {
    if (!activeSectionId) return;
    setLoading(true); setError(null);
    try {
      const [tt, subs] = await Promise.all([
        getTimetable(activeSectionId, viewing || undefined),
        listSubjects(activeSectionId),
      ]);
      setSlots(tt.timetable); setAbout({ from: tt.from, pausedFrom: tt.pausedFrom, earlier: tt.earlier || [] });
      setSubjects(subs.subjects);
      setPending({});
    } catch (err) { setError(err.message); }
    finally { setLoading(false); }
  }, [activeSectionId, viewing]);

  useEffect(() => { load(); }, [load]);

  // The very first timetable covers the whole semester; later ones start on a day
  const first = !about.earlier.length && !about.from && !slots.some((s) => s.subject || s.labSlots?.some((l) => l.subject));

  function getSlot(dayOfWeek, slotIndex) {
    return slots.find((s) => s.dayOfWeek === dayOfWeek && s.slotIndex === slotIndex);
  }

  // ── Pending change helpers ──
  function setPendingKey(key, value) {
    setPending((p) => ({ ...p, [key]: value }));
  }

  function getLectureValue(dayOfWeek, slotIndex) {
    const key = `${dayOfWeek}-${slotIndex}-lecture`;
    return key in pending ? pending[key] : (getSlot(dayOfWeek, slotIndex)?.subject?.id || "");
  }

  function getLabValue(dayOfWeek, slotIndex, batchNumber) {
    const key = `${dayOfWeek}-${slotIndex}-lab-B${batchNumber}`;
    if (key in pending) return pending[key];
    return getSlot(dayOfWeek, slotIndex)?.labSlots?.find((l) => l.batchNumber === batchNumber)?.subject?.id || "";
  }

  function getLabPairValue(dayOfWeek, slotIndex, batchNumber) {
    const key = `${dayOfWeek}-${slotIndex}-labpair-B${batchNumber}`;
    if (key in pending) return pending[key];
    return getSlot(dayOfWeek, slotIndex)?.labSlots?.find((l) => l.batchNumber === batchNumber)?.isLabPair || false;
  }

  /**
   * When CR sets "2-hour lab" on slot X for batch B:
   * - slot X: isLabPair = true (the START slot)
   * - slot X+1: auto-assigned the same subject, isLabPair = false (the CONTINUATION)
   *             and locked in the UI
   * When CR unchecks it:
   * - slot X: isLabPair = false
   * - slot X+1: lab subject cleared for that batch
   */
  function handleLabPairToggle(dayOfWeek, slotIndex, batchNumber, enable) {
    const labSubjectId = getLabValue(dayOfWeek, slotIndex, batchNumber);
    setPending((p) => {
      const next = { ...p };
      // Mark first slot as pair start
      next[`${dayOfWeek}-${slotIndex}-labpair-B${batchNumber}`] = enable;
      // Auto-set or clear the next slot
      const nextSlotIndex = slotIndex + 1;
      if (enable && labSubjectId) {
        next[`${dayOfWeek}-${nextSlotIndex}-lab-B${batchNumber}`]      = labSubjectId;
        next[`${dayOfWeek}-${nextSlotIndex}-labpair-B${batchNumber}`]  = false; // continuation, not start
      } else {
        // clear next slot's lab for this batch
        next[`${dayOfWeek}-${nextSlotIndex}-lab-B${batchNumber}`]     = "";
        next[`${dayOfWeek}-${nextSlotIndex}-labpair-B${batchNumber}`] = false;
      }
      return next;
    });
  }

  /**
   * Check if this slot is the CONTINUATION of a paired lab
   * (i.e. the previous slot has isLabPair=true for this batch).
   */
  function isContinuationSlot(dayOfWeek, slotIndex, batchNumber) {
    if (slotIndex === 0) return false;
    return getLabPairValue(dayOfWeek, slotIndex - 1, batchNumber);
  }

  // ── Save all pending ──
  async function handleSaveAll() {
    if (!Object.keys(pending).length) return;
    if (!first && startsNew === null) { setError("First choose whether the timetable changed or you're fixing a mistake."); return; }
    setSaving(true); setError(null);
    try {
      const slotChanges = {};
      for (const [key, value] of Object.entries(pending)) {
        const parts      = key.split("-");
        const dayOfWeek  = Number(parts[0]);
        const slotIndex  = Number(parts[1]);
        const slotKey    = `${dayOfWeek}-${slotIndex}`;
        if (!slotChanges[slotKey]) slotChanges[slotKey] = { dayOfWeek, slotIndex, labs: {} };

        if (parts[2] === "lecture") {
          slotChanges[slotKey].subjectId = value || null;
        } else if (parts[2] === "lab") {
          const bn = Number(parts[3].replace("B", ""));
          if (!slotChanges[slotKey].labs[bn]) slotChanges[slotKey].labs[bn] = {};
          slotChanges[slotKey].labs[bn].subjectId = value || null;
        } else if (parts[2] === "labpair") {
          const bn = Number(parts[3].replace("B", ""));
          if (!slotChanges[slotKey].labs[bn]) slotChanges[slotKey].labs[bn] = {};
          slotChanges[slotKey].labs[bn].isLabPair = value;
        }
      }

      for (const change of Object.values(slotChanges)) {
        const body = first ? (semesterStart ? { from: semesterStart } : {}) : startsNew ? { from: startDate } : {};
        if ("subjectId" in change) body.subjectId = change.subjectId;
        if (Object.keys(change.labs).length > 0) {
          body.labAssignments = Object.entries(change.labs).map(([bn, lab]) => ({
            batchNumber: Number(bn),
            ...(lab.subjectId !== undefined ? { subjectId: lab.subjectId } : {}),
            ...(lab.isLabPair !== undefined ? { isLabPair: lab.isLabPair } : {}),
          }));
        }
        await updateTimetableSlot(activeSectionId, change.dayOfWeek, change.slotIndex, body);
      }

      await resyncTimetable(activeSectionId);
      setStartsNew(null);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const hasPending = Object.keys(pending).length > 0;
  const pendingCount = new Set(
    Object.keys(pending).map((k) => k.split("-").slice(0,2).join("-"))
  ).size;

  return (
    <div className="app-shell">
      <div className="timetable-topbar">
        <div>
          <div className="eyebrow">Weekly schedule</div>
          <Title mark="arrow" color="blue">Timetable</Title>
          <p>
            {isClassAdmin
              ? "Upload your college's timetable, or fill it in here and press Save once."
              : `Batch ${myBatch} view. Toggle to see all batches.`}
          </p>
        </div>
        <div className="timetable-topbar__right">
          <label className="timetable__toggle">
            <input type="checkbox" checked={labView} onChange={(e) => setLabView(e.target.checked)} />
            All batches
          </label>
          {isClassAdmin && (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <Link className="btn btn--ghost btn--sm" to="/timetable/upload">Upload timetable</Link>
              {hasPending && (
                <button className="btn btn--ghost btn--sm" onClick={() => setPending({})}>
                  Discard
                </button>
              )}
              <button
                className={`btn btn--sm ${saved ? "btn--go" : "btn--primary"}`}
                onClick={handleSaveAll}
                disabled={saving || !hasPending}
              >
                {saving ? "Saving…" : saved ? "✓ Saved!" : hasPending ? `Save (${pendingCount} slot${pendingCount > 1 ? "s" : ""})` : "Save"}
              </button>
            </div>
          )}
        </div>
      </div>

      {error && <div className="error-banner">{error}</div>}
      {notice && <div className="success-banner" role="status">{notice}</div>}
      {about.pausedFrom && !viewing && !isPast && <PausedBar sectionId={activeSectionId} from={about.pausedFrom} canEdit={isAdmin} onError={setError} onResumed={(m) => { setNotice(m); load(); }} />}
      {(about.earlier.length > 0 || about.from) && (
        <div className="starts">
          <label htmlFor="which-tt">Timetable</label>
          <select id="which-tt" className="input" value={viewing} disabled={hasPending} onChange={(e) => setViewing(e.target.value)}>
            <option value="">{about.from ? `Newest, from ${formatFriendlyDate(about.from)}` : "Newest"}</option>
            {[...about.earlier].reverse().map((v) => <option key={v.to} value={v.to}>{v.from ? `${formatFriendlyDate(v.from)} to ` : "Until "}{formatFriendlyDate(v.to)}</option>)}
          </select>
          {viewing && <span className="hint">An older timetable. Attendance from those days still follows it.</span>}
        </div>
      )}
      {state?.saved && !hasPending && <div className="success-banner" role="status">{state.saved}</div>}

      {hasPending && (
        <div className="timetable-unsaved-banner">
          {pendingCount} {pendingCount > 1 ? "boxes" : "box"} changed. Press Save when you're done.
        </div>
      )}
      {hasPending && !first && (
        <div className="surface starts" role="group" aria-label="When does this change start?">
          <label className="check"><input type="radio" name="starts" checked={startsNew === true} onChange={() => setStartsNew(true)} />The timetable changed, from</label>
          <input className="input" type="date" aria-label="First day of the change" value={startDate} min={about.from || semesterStart || undefined} disabled={!startsNew} onChange={(e) => e.target.value && setStartDate(e.target.value)} />
          <label className="check"><input type="radio" name="starts" checked={startsNew === false} onChange={() => setStartsNew(false)} />I'm fixing a mistake, it was always like this</label>
        </div>
      )}

      {loading ? <p className="text-ghost">Loading timetable…</p> : (
        <>
          <div className="timetable-scroll">
            <div className="timetable-grid">
              <div className="timetable-grid__corner" />
              {TIME_SLOTS.map((t, idx) => (
                <div key={idx} className="timetable-grid__time eyebrow">{t}</div>
              ))}

              {DAY_NAMES.map((day, dayOfWeek) => (
                <TimetableRow
                  key={day}
                  day={day}
                  dayOfWeek={dayOfWeek}
                  subjects={subjects}
                  isClassAdmin={isClassAdmin}
                  labView={labView}
                  myBatch={myBatch}
                  getSlot={getSlot}
                  getLectureValue={getLectureValue}
                  getLabValue={getLabValue}
                  getLabPairValue={getLabPairValue}
                  isContinuationSlot={isContinuationSlot}
                  onLectureChange={(si, v) => setPendingKey(`${dayOfWeek}-${si}-lecture`, v)}
                  onLabChange={(si, bn, v) => setPendingKey(`${dayOfWeek}-${si}-lab-B${bn}`, v)}
                  onLabPairToggle={(si, bn, v) => handleLabPairToggle(dayOfWeek, si, bn, v)}
                />
              ))}
            </div>
          </div>

          {isClassAdmin && (
            <div className="timetable-legend">
              <span className="timetable-legend__item">
                <span className="timetable-legend__dot timetable-legend__dot--pair" />
                2h lab = assign subject to first slot only, check "2-hour lab". The next slot locks automatically.
              </span>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function TimetableRow({
  day, dayOfWeek, subjects, isClassAdmin, labView, myBatch,
  getSlot, getLectureValue, getLabValue, getLabPairValue, isContinuationSlot,
  onLectureChange, onLabChange, onLabPairToggle,
}) {
  return (
    <>
      <div className="timetable-grid__day eyebrow">{day}</div>
      {TIME_SLOTS.map((_, slotIndex) => {
        // Determine if any batch makes this a continuation slot
        const isAnyContinuation = isClassAdmin
          ? [1,2,3,4].some((bn) => isContinuationSlot(dayOfWeek, slotIndex, bn))
          : isContinuationSlot(dayOfWeek, slotIndex, myBatch);

        const slot = { dayOfWeek, slotIndex };
        const isBreak = TIME_SLOTS[slotIndex] === "BREAK";

        if (isBreak) {
          return (
            <div key={slotIndex} className="timetable-grid__cell timetable-grid__cell--break">☕</div>
          );
        }

        const lectureVal = getLectureValue(dayOfWeek, slotIndex);
        // Teacher and room, as long as the subject shown is the saved one
        const saved = getSlot(dayOfWeek, slotIndex);
        const who = (s, id) => (s?.subject && s.subject.id === id ? [s.teacher || s.subject.teacher, s.room].filter(Boolean).join(", ") : "");
        const labWho = (bn, id) => who(saved?.labSlots?.find((l) => l.batchNumber === bn), id);

        return (
          <div key={slotIndex} className={`timetable-grid__cell ${isAnyContinuation && !labView ? "timetable-grid__cell--continuation" : ""}`}>
            {/* Lecture */}
            {isClassAdmin ? (
              <select
                value={lectureVal}
                onChange={(e) => onLectureChange(slotIndex, e.target.value)}
                className="timetable-grid__select"
              >
                <option value="">— Lecture —</option>
                {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            ) : (
              <div className="timetable-grid__lecture">
                {subjects.find((s) => s.id === lectureVal)?.name || "—"}
              </div>
            )}

            {who(saved, lectureVal) && <div className="timetable-grid__who">{who(saved, lectureVal)}</div>}

            {/* Labs */}
            {labView ? (
              <div className="timetable-grid__labs">
                {[1,2,3,4].map((bn) => {
                  const labVal     = getLabValue(dayOfWeek, slotIndex, bn);
                  const isPairStart = getLabPairValue(dayOfWeek, slotIndex, bn);
                  const isCont     = isContinuationSlot(dayOfWeek, slotIndex, bn);

                  if (isCont) {
                    return (
                      <div key={bn} className="timetable-grid__lab-continuation">
                        B{bn} ↑ lab continues
                      </div>
                    );
                  }

                  return (
                    <div key={bn} className="timetable-grid__lab-block">
                      {isClassAdmin ? (
                        <>
                          <select
                            value={labVal}
                            onChange={(e) => onLabChange(slotIndex, bn, e.target.value)}
                            className="timetable-grid__select timetable-grid__select--lab"
                          >
                            <option value="">B{bn}: —</option>
                            {subjects.map((s) => (
                              <option key={s.id} value={s.id}>B{bn}: {s.name}</option>
                            ))}
                          </select>
                          {labVal && slotIndex < 8 && TIME_SLOTS[slotIndex + 1] !== "BREAK" && (
                            <label className="timetable-grid__pair-label" title="2-hour lab: next slot locks automatically">
                              <input
                                type="checkbox"
                                checked={isPairStart}
                                onChange={(e) => onLabPairToggle(slotIndex, bn, e.target.checked)}
                              />
                              <span>2h lab</span>
                            </label>
                          )}
                          {labWho(bn, labVal) && <div className="timetable-grid__who">{labWho(bn, labVal)}</div>}
                        </>
                      ) : (
                        <div className={`timetable-grid__lab-readonly ${bn === myBatch ? "timetable-grid__lab-readonly--mine" : ""}`}>
                          B{bn}: {subjects.find((s) => s.id === labVal)?.name || "—"}
                          {isPairStart && <span className="timetable-grid__pair-badge">2h</span>}
                          {labWho(bn, labVal) && <div className="timetable-grid__who">{labWho(bn, labVal)}</div>}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="timetable-grid__labs">
                {(() => {
                  const labVal      = getLabValue(dayOfWeek, slotIndex, myBatch);
                  const isPairStart = getLabPairValue(dayOfWeek, slotIndex, myBatch);
                  const isCont      = isContinuationSlot(dayOfWeek, slotIndex, myBatch);
                  if (isCont) return <div className="timetable-grid__lab-continuation">↑ lab continues</div>;
                  return (
                    <div className="timetable-grid__lab-readonly timetable-grid__lab-readonly--mine">
                      {subjects.find((s) => s.id === labVal)?.name || "—"}
                      {isPairStart && <span className="timetable-grid__pair-badge">2h</span>}
                      {labWho(myBatch, labVal) && <div className="timetable-grid__who">{labWho(myBatch, labVal)}</div>}
                    </div>
                  );
                })()}
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}
