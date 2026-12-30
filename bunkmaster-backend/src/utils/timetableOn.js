/**
 * Which timetable applied on which day.
 *
 * TimetableSlot holds the newest timetable, valid from Section.timetableFrom (empty =
 * since the semester began). Earlier ones are kept as TimetableVersion rows with the
 * dates they were followed, so a new timetable never rewrites the past. From
 * Section.pausedFrom the class isn't following a timetable at all.
 */
const prisma = require("./prisma");
const DAY = 86400000;
const keyOf = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const dayBefore = (d) => new Date(new Date(d).getTime() - DAY);

const LABS = ["batchNumber", "subjectId", "isLabPair", "teacher", "room"];
const plain = (s) => ({ id: s.id, dayOfWeek: s.dayOfWeek, slotIndex: s.slotIndex, isBreak: s.isBreak, subjectId: s.subjectId, teacher: s.teacher, room: s.room, labSlots: s.labSlots.map((l) => Object.fromEntries(LABS.map((k) => [k, l[k]]))) });
const isEmpty = (slots) => slots.every((s) => !s.subjectId && !s.labSlots.some((l) => l.subjectId));

/** @returns {{ on(date): slots, current, from, pausedFrom, versions }} slots are in timetable order, breaks left out of `on` */
async function loadTimetable(sectionId, db = prisma) {
  const [section, slots, versions, subjects] = await Promise.all([
    db.section.findUnique({ where: { id: sectionId }, select: { timetableFrom: true, pausedFrom: true } }),
    db.timetableSlot.findMany({ where: { sectionId }, include: { labSlots: { orderBy: { batchNumber: "asc" } } }, orderBy: [{ dayOfWeek: "asc" }, { slotIndex: "asc" }] }),
    db.timetableVersion.findMany({ where: { sectionId }, orderBy: { to: "asc" } }),
    db.subject.findMany({ where: { sectionId }, select: { id: true, name: true, shortName: true, teacher: true } }),
  ]);
  const byId = new Map(subjects.map((s) => [s.id, s])), all = slots.map(plain), shapeOf = new Map(all.map((s) => [s.id, s]));
  // A subject deleted since then is simply gone from the older timetable
  const known = (s) => ({ ...s, subjectId: byId.has(s.subjectId) ? s.subjectId : null, subject: byId.get(s.subjectId) || null, labSlots: s.labSlots.filter((l) => byId.has(l.subjectId)).map((l) => ({ ...l, subject: byId.get(l.subjectId) })) });
  const current = all.map(known);
  const older = versions.map((v) => {
    const saved = new Map(v.slots.map((s) => [s.id, s]));
    return { from: keyOf(v.from), to: keyOf(v.to), slots: all.map((s) => known(saved.has(s.id) ? { ...shapeOf.get(s.id), ...saved.get(s.id) } : { ...s, subjectId: null, teacher: null, room: null, labSlots: [] })) };
  });
  const from = keyOf(section?.timetableFrom), pausedFrom = keyOf(section?.pausedFrom);
  const blank = all.map((s) => ({ ...s, subjectId: null, subject: null, teacher: null, room: null, labSlots: [] }));
  const pick = (date) => {
    const day = typeof date === "string" ? date.slice(0, 10) : keyOf(date);
    if (from && day < from) return older.find((v) => day <= v.to && (!v.from || day >= v.from))?.slots || blank;
    return pausedFrom && day >= pausedFrom ? blank : current;
  };
  return { on: (date) => pick(date).filter((s) => !s.isBreak), full: pick, current, from, pausedFrom, versions: older };
}

const save = (tx, sectionId, from, to, slots) => tx.timetableVersion.create({ data: { sectionId, from, to, slots } });

/**
 * Call inside a transaction before changing slots: the timetable as it is now stays in
 * force until the day before `from`. Null means "since the semester began".
 */
async function beginTimetable(tx, sectionId, from) {
  const section = await tx.section.findUnique({ where: { id: sectionId }, select: { timetableFrom: true, pausedFrom: true, semesterStartDate: true } });
  const slots = (await tx.timetableSlot.findMany({ where: { sectionId }, include: { labSlots: true } })).map(plain).filter((s) => s.subjectId || s.labSlots.some((l) => l.subjectId));
  const has = await tx.timetableVersion.count({ where: { sectionId } });
  if (from && section.semesterStartDate && from <= section.semesterStartDate) from = null;
  if (!slots.length && !has && !section.pausedFrom) from = null; // the first timetable
  let { timetableFrom: since, pausedFrom: paused } = section;
  if (paused && (!from || from <= paused)) paused = null;

  if (!from) { await tx.timetableVersion.deleteMany({ where: { sectionId } }); since = null; } else if (paused) {
    if (!since || since < paused) await save(tx, sectionId, since, dayBefore(paused), slots);
    await save(tx, sectionId, paused, dayBefore(from), []);
    since = from; paused = null;
  } else if (!since || from > since) { await save(tx, sectionId, since, dayBefore(from), slots); since = from; } else if (from < since) {
    await tx.timetableVersion.deleteMany({ where: { sectionId, from: { gte: from } } });
    await tx.timetableVersion.updateMany({ where: { sectionId, to: { gte: from } }, data: { to: dayBefore(from) } });
    since = from;
  }
  await tx.section.update({ where: { id: sectionId }, data: { timetableFrom: since, pausedFrom: paused } });
  return since;
}
module.exports = { loadTimetable, beginTimetable, isEmpty, keyOf };
