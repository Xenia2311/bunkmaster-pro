/** What a new timetable changes. Teacher names are left out, since they're often spelled differently. */
const place = (c) => `${c.day}|${c.slotIndex}|${c.batch || 0}`;
const plain = (s) => (s || "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** The saved timetable as a flat list of classes */
export function classesOf(slots) {
  const out = [], second = new Set();
  for (const s of [...slots].sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.slotIndex - b.slotIndex)) {
    if (s.subject) out.push({ day: s.dayOfWeek, slotIndex: s.slotIndex, hours: 1, batch: null, subjectId: s.subject.id, name: s.subject.name, room: s.room });
    for (const l of s.labSlots || []) {
      const at = `${s.dayOfWeek}|${s.slotIndex}|${l.batchNumber}`;
      if (!l.subject || second.has(at)) continue;
      if (l.isLabPair) second.add(`${s.dayOfWeek}|${s.slotIndex + 1}|${l.batchNumber}`);
      out.push({ day: s.dayOfWeek, slotIndex: s.slotIndex, hours: l.isLabPair ? 2 : 1, batch: l.batchNumber, subjectId: l.subject.id, name: l.subject.name, room: l.room });
    }
  }
  return out;
}

/** next: [{ id, day, slotIndex, hours, batch, subjectId, room }] → { notes: Map(id → text), gone: [saved classes] } */
export function compareTimetable(saved, next) {
  const before = new Map(saved.map((c) => [place(c), c])), notes = new Map(), kept = new Set();
  // A two-hour lecture is saved as two single hours
  const parts = next.flatMap((c) => (c.batch || c.hours === 1 ? [c] : [{ ...c, hours: 1 }, { ...c, hours: 1, slotIndex: c.slotIndex + 1 }]));
  for (const c of parts) {
    const old = before.get(place(c));
    if (old) kept.add(old);
    const note = !old ? "New" : !c.subjectId || old.subjectId !== c.subjectId ? `Was ${old.name}` : old.hours !== c.hours ? `Was ${old.hours} ${old.hours === 1 ? "hour" : "hours"}` : c.room && plain(old.room) !== plain(c.room) ? (old.room ? `Was in ${old.room}` : "Room added") : null;
    if (note && !notes.has(c.id)) notes.set(c.id, note);
  }
  return { notes, gone: saved.filter((c) => !kept.has(c)) };
}
