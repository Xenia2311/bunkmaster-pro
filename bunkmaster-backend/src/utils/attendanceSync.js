const prisma = require("./prisma");

const DAY_MS = 24 * 60 * 60 * 1000;
const APP_TIMEZONE = process.env.APP_TIMEZONE || "Asia/Kolkata";

/** JS weekday (0=Sun) -> timetable day (0=Mon..4=Fri), or null on weekends */
function toTimetableDayOfWeek(jsDay) {
  if (jsDay === 0 || jsDay === 6) return null;
  return jsDay - 1;
}

/** Midnight UTC for the calendar date in `d` (string or Date) */
function dateOnly(d) {
  if (typeof d === "string") {
    const [y, m, day] = d.slice(0, 10).split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, day));
  }
  const copy = new Date(d);
  copy.setUTCHours(0, 0, 0, 0);
  return copy;
}

function toDateKey(d) {
  return dateOnly(d).toISOString().slice(0, 10);
}

/**
 * Today's calendar date where the college is. Using the UTC date would make
 * the app think it is still yesterday until 05:30 in India.
 */
function today() {
  return dateOnly(new Intl.DateTimeFormat("en-CA", { timeZone: APP_TIMEZONE }).format(new Date()));
}

/** Which batches does this subject belong to in this slot? null = whole class. */
function batchesFor(slot, subjectId) {
  if (!slot || slot.subjectId === subjectId) return null;
  const batches = slot.labSlots.filter((l) => l.subjectId === subjectId).map((l) => l.batchNumber);
  return batches.length ? batches : null;
}

/**
 * Make AttendanceRecord rows match the timetable for [from, to].
 *
 * - Weekends and holidays have no classes.
 * - Lectures apply to everyone; labs only to their batch.
 * - A 2-hour lab counts once, on its first hour.
 * - Cancelled classes are "cancelled", including ones moved to another date.
 * - Make-up classes appear on their new date for the students they apply to.
 * - Unmarked rows that no longer match (timetable, batch or holiday changed)
 *   are removed from today onwards, and on holidays. Marked rows are never touched.
 *
 * @param {object} [opts]
 * @param {string[]} [opts.userIds] limit to these members (much faster)
 */
async function syncAttendanceForSection(sectionId, from, to, { userIds } = {}) {
  const fromDate = dateOnly(from);
  const toDate = dateOnly(to);
  if (fromDate > toDate) return { created: 0, scannedDays: 0 };
  // A finished semester stays exactly as it was
  if (await prisma.section.count({ where: { id: sectionId, archivedAt: { not: null } } })) return { created: 0, scannedDays: 0 };

  const range = { gte: fromDate, lte: toDate };
  const [slots, holidays, members, cancellations, extras] = await Promise.all([
    prisma.timetableSlot.findMany({ where: { sectionId, isBreak: false }, include: { labSlots: true } }),
    prisma.holidayCalendar.findMany({ where: { sectionId, date: range } }),
    prisma.sectionMembership.findMany({
      where: { sectionId, ...(userIds ? { userId: { in: userIds } } : {}) },
      select: { userId: true, batchNumber: true },
    }),
    prisma.cancellation.findMany({
      where: { sectionId, OR: [{ date: range }, { status: "rescheduled", rescheduledDate: range }] },
    }),
    prisma.extraLecture.findMany({ where: { sectionId, date: range } }),
  ]);
  if (members.length === 0) return { created: 0, scannedDays: 0 };

  const holidayKeys = new Set(holidays.map((h) => toDateKey(h.date)));
  const slotById = new Map(slots.map((s) => [s.id, s]));
  const slotsByDay = new Map();
  for (const slot of [...slots].sort((a, b) => a.slotIndex - b.slotIndex)) {
    if (!slotsByDay.has(slot.dayOfWeek)) slotsByDay.set(slot.dayOfWeek, []);
    slotsByDay.get(slot.dayOfWeek).push(slot);
  }
  const cancelledKeys = new Set(cancellations.map((c) => `${toDateKey(c.date)}|${c.timetableSlotId}|${c.subjectId}|${c.batchNumber ?? "all"}`));
  const inBatch = (batches) => (batches ? members.filter((m) => batches.includes(m.batchNumber)) : members);

  const expected = new Map(); // key -> row
  const add = (who, subjectId, date, slotId, status) => {
    for (const m of who) {
      const key = `${m.userId}|${subjectId}|${toDateKey(date)}|${slotId}`;
      if (!expected.has(key)) expected.set(key, { userId: m.userId, subjectId, date, status, timetableSlotId: slotId });
    }
  };

  let scannedDays = 0;
  for (let t = fromDate.getTime(); t <= toDate.getTime(); t += DAY_MS) {
    const date = new Date(t);
    const key = toDateKey(date);
    const dow = toTimetableDayOfWeek(date.getUTCDay());
    if (dow === null || holidayKeys.has(key)) continue;
    scannedDays++;

    const continuation = new Set(); // "slotIndex-batch" already covered by a 2-hour lab
    for (const slot of slotsByDay.get(dow) || []) {
      const statusOf = (subjectId, batch = "all") =>
        cancelledKeys.has(`${key}|${slot.id}|${subjectId}|all`) || cancelledKeys.has(`${key}|${slot.id}|${subjectId}|${batch}`) ? "cancelled" : "not_yet_occurred";

      if (slot.subjectId) add(members, slot.subjectId, date, slot.id, statusOf(slot.subjectId));

      for (const lab of slot.labSlots) {
        if (!lab.subjectId || continuation.has(`${slot.slotIndex}-${lab.batchNumber}`)) continue;
        if (lab.isLabPair) continuation.add(`${slot.slotIndex + 1}-${lab.batchNumber}`);
        add(inBatch([lab.batchNumber]), lab.subjectId, date, slot.id, statusOf(lab.subjectId, lab.batchNumber));
      }
    }
  }

  for (const c of cancellations) {
    if (c.status !== "rescheduled" || !c.rescheduledDate || !c.rescheduledTimetableSlotId) continue;
    const date = dateOnly(c.rescheduledDate);
    if (date < fromDate || date > toDate || holidayKeys.has(toDateKey(date))) continue;
    const batches = c.batchNumber ? [c.batchNumber] : batchesFor(slotById.get(c.timetableSlotId), c.subjectId);
    add(inBatch(batches), c.subjectId, date, c.rescheduledTimetableSlotId, "not_yet_occurred");
  }

  // Remove unmarked rows that no longer match the timetable
  const todayDate = today();
  const unmarked = await prisma.attendanceRecord.findMany({
    where: {
      userId: { in: members.map((m) => m.userId) },
      subject: { sectionId },
      status: { in: ["not_yet_occurred", "cancelled"] },
      markedByCR: false,
      timetableSlotId: { not: null },
      OR: [
        ...(toDate >= todayDate ? [{ date: { gte: fromDate > todayDate ? fromDate : todayDate, lte: toDate } }] : []),
        { date: { in: holidays.map((h) => h.date) } },
      ],
    },
    select: { id: true, userId: true, subjectId: true, date: true, timetableSlotId: true, status: true },
  });
  const stale = [];
  const restore = [];
  for (const r of unmarked) {
    const row = expected.get(`${r.userId}|${r.subjectId}|${toDateKey(r.date)}|${r.timetableSlotId}`);
    if (!row) stale.push(r.id);
    else if (r.status === "cancelled" && row.status !== "cancelled") restore.push(r.id);
  }
  if (stale.length) await prisma.attendanceRecord.deleteMany({ where: { id: { in: stale } } });
  if (restore.length) {
    await prisma.attendanceRecord.updateMany({ where: { id: { in: restore } }, data: { status: "not_yet_occurred" } });
  }

  // Extra lectures happen on any day, holidays and Saturdays included
  let created = 0;
  if (extras.length) {
    const rows = extras.flatMap((e) => inBatch(e.batchNumber ? [e.batchNumber] : null)
      .map((m) => ({ userId: m.userId, subjectId: e.subjectId, date: e.date, extraLectureId: e.id, status: "not_yet_occurred" })));
    created += (await prisma.attendanceRecord.createMany({ data: rows, skipDuplicates: true })).count;
    for (const e of extras.filter((x) => x.batchNumber)) {
      const others = members.filter((m) => m.batchNumber !== e.batchNumber).map((m) => m.userId);
      if (others.length) await prisma.attendanceRecord.deleteMany({ where: { extraLectureId: e.id, userId: { in: others }, status: "not_yet_occurred", markedByCR: false } });
    }
  }
  if (expected.size) {
    const result = await prisma.attendanceRecord.createMany({ data: [...expected.values()], skipDuplicates: true });
    created += result.count;
  }

  for (const c of cancellations) {
    if (c.date < fromDate || c.date > toDate) continue;
    await prisma.attendanceRecord.updateMany({
      where: {
        date: c.date, timetableSlotId: c.timetableSlotId, subjectId: c.subjectId,
        markedByCR: false, status: { not: "cancelled" },
        ...(c.batchNumber ? { userId: { in: inBatch([c.batchNumber]).map((m) => m.userId) } } : {}),
      },
      data: { status: "cancelled" },
    });
  }

  return { created, scannedDays };
}

async function syncAttendanceToToday(sectionId, fallbackFrom, opts) {
  const section = await prisma.section.findUnique({ where: { id: sectionId }, select: { semesterStartDate: true } });
  const from = section?.semesterStartDate || fallbackFrom;
  if (!from) return { created: 0, scannedDays: 0, skipped: "no_start_date" };
  return syncAttendanceForSection(sectionId, from, today(), opts);
}

module.exports = {
  syncAttendanceForSection, syncAttendanceToToday, toTimetableDayOfWeek,
  dateOnly, toDateKey, today, batchesFor,
};
