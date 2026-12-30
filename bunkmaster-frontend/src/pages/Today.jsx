import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { getDayAttendance, markAttendance, bulkMarkAttendance, getClassDay, getMembers } from "../api/attendance";
import { getTimetable } from "../api/timetable";
import { listCancellations } from "../api/cancellations";
import { listHolidays } from "../api/holidays";
import { todayISO, formatFriendlyDate, shiftDate, timetableDayOfWeek, TIME_SLOTS } from "../utils/dates";
import { flagMark, listFlags } from "../api/everyday";
import AskBar from "../components/AskBar";
import Dots from "../components/Dots";
import DayChange from "../components/DayChange";
import DayLectures from "../components/DayLectures";
import PausedBar from "../components/PausedBar";
import QuickMark from "../components/QuickMark";
import FlagList from "../components/FlagList";
import { Pen, Title } from "../components/motion";
import "../styles/page.css";
import "./Today.css";
import "../components/Everyday.css";

const STATUS_META = {
  attended:         { label: "Attended",  cls: "today__badge--go"     },
  missed:           { label: "Missed",    cls: "today__badge--signal"  },
  cancelled:        { label: "Cancelled", cls: "today__badge--caution" },
  not_yet_occurred: { label: "Upcoming",  cls: "today__badge--ghost"   },
};

function surname(name) {
  const parts = name.trim().split(/\s+/);
  return parts[parts.length - 1].toLowerCase();
}

function sortMembers(members) {
  return [...members].sort((a, b) => {
    if (a.rollNumber !== null && b.rollNumber !== null) return a.rollNumber - b.rollNumber;
    if (a.rollNumber !== null) return -1;
    if (b.rollNumber !== null) return 1;
    return surname(a.name).localeCompare(surname(b.name));
  });
}

export default function Today() {
  const { activeSectionId, activeMembership, isClassAdmin, isPast, isPersonal } = useAuth();
  // A finished semester opens on its last day
  const ended = isPast && activeMembership.section.semesterEndDate ? String(activeMembership.section.semesterEndDate).slice(0, 10) : null;
  const today = ended && ended < todayISO() ? ended : todayISO();

  const [date, setDate]       = useState(today);
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState(null);
  const [updatingId, setUpdatingId] = useState(null);

  const [changing, setChanging] = useState(false);
  const [adding, setAdding]   = useState(false);
  const [pausedFrom, setPausedFrom] = useState(null);
  const [extras, setExtras]   = useState([]);
  const [notice, setNotice]   = useState(null);
  const [flags, setFlags]     = useState([]);
  const [flagging, setFlagging] = useState(null); // { id, note }
  const [round, setRound]     = useState(0); // reloads the CR view after a change

  // CR mode
  const [crMode, setCrMode]       = useState(false);
  const [members, setMembers]     = useState([]);
  const [timetable, setTimetable] = useState([]);
  const [cancelled, setCancelled] = useState([]);
  const [isHoliday, setIsHoliday] = useState(false);
  const [holidayName, setHolidayName] = useState("");
  // bulkState key: "userId-slotId-subjectId"
  const [bulkState, setBulkState] = useState({});
  const [saving, setSaving]       = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);

  const load = useCallback(async () => {
    if (!activeSectionId) return;
    setLoading(true); setError(null);
    try {
      const data = await getDayAttendance(activeSectionId, date);
      setRecords(data.records);
    } catch (err) { setError(err.message); }
    finally { setLoading(false); }
  }, [activeSectionId, date]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!isClassAdmin || !activeSectionId) { setFlags([]); return; }
    listFlags(activeSectionId).then((r) => setFlags(r.flags)).catch(() => {});
  }, [isClassAdmin, activeSectionId]);

  useEffect(() => {
    if (!activeSectionId || isPast) return;
    getTimetable(activeSectionId).then((t) => setPausedFrom(t.pausedFrom || null)).catch(() => {});
  }, [activeSectionId, isPast, round]);
  const paused = pausedFrom && date >= pausedFrom;

  async function sendFlag(e, r) {
    e.preventDefault();
    setError(null);
    try {
      const res = await flagMark(activeSectionId, r.id, flagging.note.trim());
      setRecords((prev) => prev.map((x) => (x.id === r.id ? { ...x, flag: res.flag } : x)));
      setFlagging(null);
    } catch (err) { setError(err.message); }
  }
  function changed(message) {
    setChanging(false); setAdding(false); setNotice(message); setTimeout(() => setNotice(null), 6000);
    load(); setRound((n) => n + 1);
  }

  // Load CR data: timetable + cancellations + holiday check
  useEffect(() => {
    if (!crMode || !activeSectionId) return undefined;
    let stale = false;
    Promise.all([
      getMembers(activeSectionId, { full: false }),
      getTimetable(activeSectionId, date),
      listCancellations(activeSectionId, { from: date, to: date }),
      listHolidays(activeSectionId, { from: date, to: date }),
      getClassDay(activeSectionId, date),
    ]).then(([m, tt, c, h, day]) => {
      if (stale) return;
      // Start from what is already saved, so reopening a day shows it
      setBulkState(Object.fromEntries(day.records.map((r) => [`${r.userId}-${r.extraLectureId || r.timetableSlotId}-${r.subjectId}`, r.status])));
      setExtras(day.extras || []);
      setMembers(sortMembers(m.members));
      setTimetable(tt.timetable);
      setCancelled(c.cancellations || []);
      const holiday = (h.holidays || []).find((hol) =>
        String(hol.date).slice(0, 10) === date
      );
      setIsHoliday(!!holiday);
      setHolidayName(holiday?.name || "");
    }).catch((err) => { if (!stale) setError(err.message); });
    return () => { stale = true; };
  }, [crMode, activeSectionId, date, round]);

  const dayOfWeek = timetableDayOfWeek(date);

  // A lab can be cancelled for one batch while the others still have it
  const isOff = (slotId, subjectId, batch = null) =>
    cancelled.some((c) => c.timetableSlot?.id === slotId && c.subject?.id === subjectId && (!c.batchNumber || c.batchNumber === batch));

  /**
   * Build effective slots for CR attendance.
   * Returns array of:
   *   { type: "lecture", slot, subject, slotMembers }
   *   { type: "lab", slot, subject, batchNumber, slotMembers, isLabPair }
   *
   * Rules:
   * - Skip holidays
   * - Skip break slots
   * - Skip cancelled slot+subject pairs
   * - Skip lab continuation slots (2h pair second slot)
   * - Labs show only students of that batch
   */
  function buildEffectiveSlots() {
    const added = extras.map((x) => ({ type: "extra", slot: { id: x.id }, subject: x.subject, batchNumber: x.batchNumber, extra: x, slotMembers: x.batchNumber ? members.filter((m) => m.batchNumber === x.batchNumber) : members }));
    if (isHoliday || dayOfWeek === null) return added;

    const daySlots = timetable
      .filter((s) => s.dayOfWeek === dayOfWeek && !s.isBreak)
      .sort((a, b) => a.slotIndex - b.slotIndex);

    const result = [];
    const continuationKeys = new Set(); // "slotIndex-batchNumber"

    for (const slot of daySlots) {
      // Lecture
      if (slot.subject) {
        if (!isOff(slot.id, slot.subject.id)) {
          result.push({
            type:        "lecture",
            slot,
            subject:     slot.subject,
            slotMembers: members,
          });
        }
      }

      // Labs — one entry per batch that has a subject assigned
      if (slot.labSlots && slot.labSlots.length > 0) {
        for (const labSlot of slot.labSlots.sort((a, b) => a.batchNumber - b.batchNumber)) {
          if (!labSlot.subject) continue;

          const contKey = `${slot.slotIndex}-${labSlot.batchNumber}`;
          if (continuationKeys.has(contKey)) continue; // skip continuation

          if (isOff(slot.id, labSlot.subject.id, labSlot.batchNumber)) {
            if (labSlot.isLabPair) continuationKeys.add(`${slot.slotIndex + 1}-${labSlot.batchNumber}`);
            continue;
          }

          const batchMembers = members.filter((m) => m.batchNumber === labSlot.batchNumber);

          result.push({
            type:        "lab",
            slot,
            subject:     labSlot.subject,
            batchNumber: labSlot.batchNumber,
            slotMembers: batchMembers,
            isLabPair:   labSlot.isLabPair,
          });

          // Mark next slot as continuation for this batch if pair start
          if (labSlot.isLabPair) {
            continuationKeys.add(`${slot.slotIndex + 1}-${labSlot.batchNumber}`);
          }
        }
      }
    }

    const at = (e) => (e.extra ? e.extra.startTime || "99" : TIME_SLOTS[e.slot.slotIndex]);
    return [...result, ...added].sort((a, b) => at(a).localeCompare(at(b)));
  }

  const effectiveSlots = crMode ? buildEffectiveSlots() : [];

  // Slot key includes subjectId to avoid collisions between lecture + lab in same slot
  const slotKey = (userId, slotId, subjectId) => `${userId}-${slotId}-${subjectId}`;

  async function handleMark(recordId, status) {
    setUpdatingId(recordId); setError(null);
    try {
      await markAttendance(activeSectionId, recordId, status);
      setRecords((prev) => prev.map((r) => r.id === recordId ? { ...r, status } : r));
    } catch (err) { setError(err.message); }
    finally { setUpdatingId(null); }
  }

  async function handleBulkSave() {
    setSaving(true); setError(null); setSaveSuccess(false);
    try {
      const entries = [];
      for (const es of effectiveSlots) {
        for (const member of es.slotMembers) {
          const key    = slotKey(member.userId, es.slot.id, es.subject.id);
          const status = bulkState[key];
          if (status) {
            entries.push({
              userId:          member.userId,
              subjectId:       es.subject.id,
              ...(es.extra ? { extraLectureId: es.extra.id } : { timetableSlotId: es.slot.id }),
              status,
            });
          }
        }
      }
      if (!entries.length) { setSaving(false); return; }
      await bulkMarkAttendance(activeSectionId, { date, entries });
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 3000);
      load();
    } catch (err) { setError(err.message); }
    finally { setSaving(false); }
  }

  function markAllForSlot(es, status) {
    const updates = {};
    for (const m of es.slotMembers) {
      updates[slotKey(m.userId, es.slot.id, es.subject.id)] = status;
    }
    setBulkState((prev) => ({ ...prev, ...updates }));
  }

  function copyFromPreviousSlot(idx) {
    if (idx <= 0) return;
    const prevEs = effectiveSlots[idx - 1];
    const currEs = effectiveSlots[idx];
    const updates = {};
    for (const m of currEs.slotMembers) {
      const prevVal = bulkState[slotKey(m.userId, prevEs.slot.id, prevEs.subject.id)];
      if (prevVal) updates[slotKey(m.userId, currEs.slot.id, currEs.subject.id)] = prevVal;
    }
    setBulkState((prev) => ({ ...prev, ...updates }));
  }

  function handleShift(n) {
    const newDate = shiftDate(date, n);
    if (newDate > today) return;
    setDate(newDate);
    setBulkState({});
    setSaveSuccess(false);
    setIsHoliday(false);
    setHolidayName("");
  }

  const isToday = date === today;
  const cancelledCount = cancelled.filter((c) => !c.isSecondHour).length;

  return (
    <div className="app-shell">
      <div className="today-header">
        <div>
          <div className="eyebrow">Daily check-in</div>
          <Title key={date} className="today-header__date">{formatFriendlyDate(date)}</Title>
          {isHoliday && crMode && (
            <div className="today-holiday-banner">🏖️ {holidayName} — Holiday</div>
          )}
        </div>
        <div className="today-header__controls">
          <button className="btn btn--ghost btn--sm" onClick={() => handleShift(-1)}>Previous</button>
          {!isToday && (
            <button className="btn btn--ghost btn--sm"
              onClick={() => { setDate(today); setBulkState({}); }}>
              Today
            </button>
          )}
          <button
            className="btn btn--ghost btn--sm"
            onClick={() => handleShift(1)}
            disabled={isToday}
            style={{ opacity: isToday ? 0.35 : 1, cursor: isToday ? "not-allowed" : "pointer" }}
          >Next</button>
          <input type="date" className="input today-jump" aria-label="Go to a date" value={date} max={today}
            onChange={(e) => { if (e.target.value && e.target.value <= today) { setDate(e.target.value); setBulkState({}); setSaveSuccess(false); setIsHoliday(false); setHolidayName(""); } }} />
          {isClassAdmin && !changing && !adding && <><button className={`btn btn--sm ${paused ? "btn--primary" : "btn--ghost"}`} onClick={() => setAdding(true)}>Add lectures</button><button className="btn btn--ghost btn--sm" onClick={() => setChanging(true)}>Something changed?</button></>}
          {isClassAdmin && !isPersonal && (
            <button
              className={`btn btn--sm ${crMode ? "btn--caution" : "btn--primary"}`}
              onClick={() => { setCrMode((v) => !v); setBulkState({}); setSaveSuccess(false); }}
            >
              {crMode ? "Student view" : "Take attendance (CR)"}
            </button>
          )}
        </div>
      </div>

      {error       && <div className="error-banner">{error}</div>}
      {saveSuccess && <div className="success-banner">Attendance saved.</div>}

      {notice      && <div className="success-banner" role="status">{notice}</div>}
      {pausedFrom && !isPast && <PausedBar sectionId={activeSectionId} from={pausedFrom} canEdit={isClassAdmin} onError={setError} onResumed={changed} />}
      {adding && <DayLectures sectionId={activeSectionId} startDate={date} onDone={changed} onClose={() => setAdding(false)} />}
      {changing && <DayChange sectionId={activeSectionId} startDate={date} onDone={changed} onClose={() => setChanging(false)} />}
      {!crMode && !changing && !adding && <AskBar />}
      {isClassAdmin && <FlagList sectionId={activeSectionId} flags={flags} onError={setError} onSettled={(id) => { setFlags((p) => p.filter((f) => f.id !== id)); load(); setRound((n) => n + 1); }} />}

      {/* ── Student self-check-in ── */}
      {!crMode && (
        loading ? <p className="text-ghost">Loading schedule…</p> :
        records.length === 0 ? (
          <section className="dots-box night">
            <Dots words={["no class", "enjoy"]} />
            <h2>Nothing to mark</h2>
            <p>{paused ? (isClassAdmin ? "You're not following the timetable. Add the lectures that happen today." : "Your class rep hasn't added any lectures for this day.") : "It's a weekend, a holiday, or nothing is on the timetable for this day."}</p>
            {paused && isClassAdmin && !adding && <div className="row"><button className="btn btn--primary" onClick={() => { setAdding(true); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Add lectures</button></div>}
          </section>
        ) : (
          <div className="today-list">
            {records.map((r) => {
              const meta = STATUS_META[r.status] || STATUS_META.not_yet_occurred;
              const isReadOnly = isPast || !isClassAdmin && (r.status === "cancelled" || r.markedByCR);
              return (
                <div key={r.id} className={`today-row lift today-row--${r.status}`}>
                  <div className="today-row__left">
                    <div className="today-row__subject">{r.subject.name}
                      {r.status === "attended" && <Pen mark="tick" color="green" width={7} />}
                      {r.status === "missed" && <Pen mark="cross" color="red" width={7} />}</div>
                    <div className="today-row__meta">
                      <b>{r.slotIndex !== null ? TIME_SLOTS[r.slotIndex] : r.extra?.startTime || "Extra lecture"}</b>
                      {[r.extra?.startTime && "extra lecture", r.extra?.online && "online", r.teacher, r.room && !r.roomNow && `usually ${r.room}`, r.extra?.reason].filter(Boolean).map((x) => `, ${x}`)}
                      {r.roomNow && <span className="room-now">{r.roomNow}{r.room && <s>{r.room}</s>}</span>}
                      {r.markedByCR && !isPersonal && <span className="today__cr-badge">CR</span>}
                    </div>
                  </div>
                  <div className="today-row__right">
                    {isReadOnly && !isPast && r.markedByCR && ["attended", "missed"].includes(r.status) && (
                      r.flag?.status === "open" ? <span className="text-caution">Sent to your CR</span>
                        : r.flag?.status === "accepted" ? <span className="text-go">Corrected by your CR</span>
                          : r.flag?.status === "declined" ? <span className="text-ghost">Checked, your CR kept it</span>
                            : <button className="btn btn--link" onClick={() => setFlagging(flagging?.id === r.id ? null : { id: r.id, note: "" })}>This is wrong</button>
                    )}
                    {isReadOnly || r.status === "cancelled" ? (
                      <span className={`today__badge ${meta.cls}`}>{isPast && r.status === "not_yet_occurred" ? "Not marked" : meta.label}</span>
                    ) : (
                      <div className="today-row__btns">
                        <button
                          className={`btn btn--sm ${r.status === "attended" ? "btn--go" : "btn--ghost"}`}
                          onClick={() => handleMark(r.id, "attended")}
                          disabled={updatingId === r.id}
                        >Attended</button>
                        <button
                          className={`btn btn--sm ${r.status === "missed" ? "btn--primary" : "btn--ghost"}`}
                          onClick={() => handleMark(r.id, "missed")}
                          disabled={updatingId === r.id}
                        >Missed</button>
                      </div>
                    )}
                  </div>
                  {flagging?.id === r.id && (
                    <form className="today-row__flag" onSubmit={(e) => sendFlag(e, r)}>
                      <input className="input" autoFocus maxLength={300} aria-label="What happened?" placeholder="What happened? (optional)" value={flagging.note} onChange={(e) => setFlagging({ id: r.id, note: e.target.value })} />
                      <button className="btn btn--primary btn--sm">Tell my CR</button>
                    </form>
                  )}
                </div>
              );
            })}
          </div>
        )
      )}

      {/* ── CR bulk attendance ── */}
      {crMode && (
        <div className="cr-attendance">
          {isHoliday && !effectiveSlots.length ? (
            <div className="surface today-empty">
              <h3>🏖️ Holiday — {holidayName}</h3>
              <p>No classes to mark for this day.</p>
            </div>
          ) : dayOfWeek === null && !effectiveSlots.length ? (
            <div className="surface today-empty"><h3>Weekend</h3><p>The timetable has no classes today. Had an extra one? Press Add lectures.</p></div>
          ) : effectiveSlots.length === 0 ? (
            <div className="surface today-empty">
              <h3>No lectures to mark</h3>
              <p>
                {cancelledCount > 0
                  ? `All ${cancelledCount} slot(s) are cancelled.`
                  : paused ? "You're not following the timetable. Press Add lectures to say what was taught." : "Nothing is scheduled in the timetable for this day."}
              </p>
            </div>
          ) : (
            <>
              <div className="cr-attendance__header">
                <p className="text-ghost" style={{ fontSize: "0.85rem" }}>
                  {effectiveSlots.length} slot(s) to mark. List who was absent and everyone else is marked present.
                  {cancelledCount > 0 && ` ${cancelledCount} cancelled slot(s) hidden.`}
                </p>
                <button
                  className={`btn ${saveSuccess ? "btn--go" : "btn--primary"}`}
                  onClick={handleBulkSave}
                  disabled={saving}
                >
                  {saving ? "Saving…" : saveSuccess ? "✓ Saved!" : "Save attendance"}
                </button>
              </div>

              {effectiveSlots.map((es, idx) => (
                <div key={`${es.slot.id}-${es.subject.id}-${es.batchNumber || "lec"}`}
                  className="surface cr-slot">
                  <div className="cr-slot__header">
                    <div>
                      <div className="cr-slot__subject">
                        {es.subject.name}
                        {es.type === "extra" && es.batchNumber && <span className="cr-slot__batch-badge">Batch {es.batchNumber}</span>}
                        {es.type === "lab" && (
                          <span className="cr-slot__batch-badge">
                            Batch {es.batchNumber}
                            {es.isLabPair && " · 2h lab"}
                          </span>
                        )}
                      </div>
                      <div className="eyebrow">{es.extra ? `${es.extra.startTime || "No time"}, added lecture${es.extra.online ? ", online" : ""}` : TIME_SLOTS[es.slot.slotIndex]}</div>
                    </div>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      {idx > 0 && (
                        <button className="btn btn--sm btn--ghost"
                          onClick={() => copyFromPreviousSlot(idx)}>
                          ↑ Same as previous
                        </button>
                      )}
                      <button className="btn btn--sm btn--go"
                        onClick={() => markAllForSlot(es, "attended")}>All present</button>
                      <button className="btn btn--sm btn--primary"
                        onClick={() => markAllForSlot(es, "missed")}>All absent</button>
                    </div>
                  </div>

                  {es.slotMembers.length === 0 ? (
                    <p className="text-ghost" style={{ fontSize: "0.85rem" }}>
                      No students in Batch {es.batchNumber} yet. Assign them in Admin → Member Batches.
                    </p>
                  ) : (
                    <>
                    <QuickMark key={date} id={`${es.slot.id}-${es.subject.id}-${es.batchNumber || 0}`} members={es.slotMembers}
                      marks={Object.fromEntries(es.slotMembers.map((m) => [m.userId, bulkState[slotKey(m.userId, es.slot.id, es.subject.id)]]))}
                      onMarks={(marks) => setBulkState((p) => ({ ...p, ...Object.fromEntries(Object.entries(marks).map(([u, s]) => [slotKey(u, es.slot.id, es.subject.id), s])) }))} />
                    <div className="cr-slot__members">
                      {es.slotMembers.map((m) => {
                        const key = slotKey(m.userId, es.slot.id, es.subject.id);
                        const val = bulkState[key] || "";
                        return (
                          <div key={m.userId}
                            className={`cr-member ${val === "attended" ? "cr-member--present" : val === "missed" ? "cr-member--absent" : ""}`}>
                            <div className="cr-member__roll mono">
                              {m.rollNumber ? `#${m.rollNumber}` : "—"}
                            </div>
                            <div className="cr-member__name">{m.name}</div>
                            <div className="cr-member__btns">
                              <button
                                className={`btn btn--sm ${val === "attended" ? "btn--go" : "btn--ghost"}`}
                                onClick={() => setBulkState((p) => ({ ...p, [key]: "attended" }))}
                              >P</button>
                              <button
                                className={`btn btn--sm ${val === "missed" ? "btn--primary" : "btn--ghost"}`}
                                onClick={() => setBulkState((p) => ({ ...p, [key]: "missed" }))}
                              >A</button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    </>
                  )}
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
