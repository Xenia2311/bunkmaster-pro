/** One day's classes with teacher, room and whether they're cancelled. Used by "Something changed?" and the assistant. */
const prisma = require("./prisma");
const { loadTimetable } = require("./timetableOn");

async function dayClasses(sectionId, date) {
  const dow = date.getUTCDay() - 1;
  if (dow < 0 || dow > 4) return [];
  const [timetable, cancellations, moved] = await Promise.all([
    loadTimetable(sectionId),
    prisma.cancellation.findMany({ where: { sectionId, date } }),
    prisma.roomChange.findMany({ where: { sectionId, date } }),
  ]);
  const roomNow = (slotId, subjectId, batch) => moved.find((m) => m.timetableSlotId === slotId && m.subjectId === subjectId && m.batchNumber === (batch || 0))?.room || null;
  const slots = timetable.on(date).filter((s) => s.dayOfWeek === dow);
  const off = (slotId, subjectId, batch) => cancellations.some((c) => c.timetableSlotId === slotId && c.subjectId === subjectId && (!c.batchNumber || c.batchNumber === batch));
  const out = [], continued = new Set();
  for (const s of slots) {
    if (s.subject) out.push({ timetableSlotId: s.id, slotIndex: s.slotIndex, subjectId: s.subjectId, subject: s.subject.name, batchNumber: null, hours: 1, teacher: s.teacher || s.subject.teacher || null, room: s.room, roomNow: roomNow(s.id, s.subjectId), cancelled: off(s.id, s.subjectId, null) });
    for (const l of s.labSlots) {
      if (!l.subject || continued.has(`${s.slotIndex}-${l.batchNumber}`)) continue;
      if (l.isLabPair) continued.add(`${s.slotIndex + 1}-${l.batchNumber}`);
      out.push({ timetableSlotId: s.id, slotIndex: s.slotIndex, subjectId: l.subjectId, subject: l.subject.name, batchNumber: l.batchNumber, hours: l.isLabPair ? 2 : 1, teacher: l.teacher || l.subject.teacher || null, room: l.room, roomNow: roomNow(s.id, l.subjectId, l.batchNumber), cancelled: off(s.id, l.subjectId, l.batchNumber) });
    }
  }
  return out;
}
module.exports = { dayClasses };
