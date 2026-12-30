/**
 * "Something changed today": no college, a teacher is away, or classes are off from
 * a certain time. The day's classes come with their teachers, so the app (and later
 * the chatbot) can say exactly what is about to be cancelled before it happens.
 */
const express = require("express");
const { body, param, validationResult } = require("express-validator");
const prisma = require("../utils/prisma");
const { requireAuth, requireSectionRole } = require("../middleware/auth");
const { dateOnly, syncAttendanceForSection } = require("../utils/attendanceSync");

const router = express.Router({ mergeParams: true });

async function dayClasses(sectionId, date) {
  const dow = date.getUTCDay() - 1;
  if (dow < 0 || dow > 4) return [];
  const [slots, cancellations] = await Promise.all([
    prisma.timetableSlot.findMany({ where: { sectionId, dayOfWeek: dow, isBreak: false }, include: { subject: true, labSlots: { include: { subject: true }, orderBy: { batchNumber: "asc" } } }, orderBy: { slotIndex: "asc" } }),
    prisma.cancellation.findMany({ where: { sectionId, date } }),
  ]);
  const off = (slotId, subjectId, batch) => cancellations.some((c) => c.timetableSlotId === slotId && c.subjectId === subjectId && (!c.batchNumber || c.batchNumber === batch));
  const out = [], continued = new Set();
  for (const s of slots) {
    if (s.subject) out.push({ timetableSlotId: s.id, slotIndex: s.slotIndex, subjectId: s.subjectId, subject: s.subject.name, batchNumber: null, hours: 1, teacher: s.teacher || s.subject.teacher || null, room: s.room, cancelled: off(s.id, s.subjectId, null) });
    for (const l of s.labSlots) {
      if (!l.subject || continued.has(`${s.slotIndex}-${l.batchNumber}`)) continue;
      if (l.isLabPair) continued.add(`${s.slotIndex + 1}-${l.batchNumber}`);
      out.push({ timetableSlotId: s.id, slotIndex: s.slotIndex, subjectId: l.subjectId, subject: l.subject.name, batchNumber: l.batchNumber, hours: l.isLabPair ? 2 : 1, teacher: l.teacher || l.subject.teacher || null, room: l.room, cancelled: off(s.id, l.subjectId, l.batchNumber) });
    }
  }
  return out;
}
const marksOn = (sectionId, date) => ({ date, subject: { sectionId }, timetableSlotId: { not: null }, status: { in: ["attended", "missed"] } });

/** GET /day-changes/:date */
router.get("/:date", requireAuth, requireSectionRole(["cr", "sr"]), [param("date").isISO8601()], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ error: "The date must be YYYY-MM-DD." });
    const { sectionId } = req.params, date = dateOnly(req.params.date);
    const [classes, holiday, marked] = await Promise.all([
      dayClasses(sectionId, date),
      prisma.holidayCalendar.findUnique({ where: { sectionId_date: { sectionId, date } } }),
      prisma.attendanceRecord.count({ where: marksOn(sectionId, date) }),
    ]);
    res.json({ classes, holiday, marked });
  } catch (err) { next(err); }
});

/**
 * POST /day-changes
 * body: { date, wholeDay: true } or { date, classes: [{ timetableSlotId, subjectId, batchNumber }] }
 *       plus reason?, notify?
 */
router.post("/", requireAuth, requireSectionRole(["cr", "sr"]), [
  body("date").isISO8601().withMessage("The date must be YYYY-MM-DD."),
  body("wholeDay").optional().isBoolean().toBoolean(),
  body("classes").optional().isArray({ min: 1, max: 60 }).withMessage("Choose at least one class."),
  body("reason").optional({ values: "falsy" }).trim().isLength({ max: 120 }).withMessage("Keep the reason under 120 characters."),
  body("notify").optional().isBoolean().toBoolean(),
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });
    const { sectionId } = req.params, { wholeDay, classes, reason, notify } = req.body, date = dateOnly(req.body.date);
    if (!wholeDay && !classes) return res.status(400).json({ error: "Choose at least one class." });
    const label = date.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
    const notice = (title, type) => (notify ? [prisma.announcement.create({ data: { sectionId, title: title.slice(0, 200), body: reason || null, type, date, createdById: req.user.id } })] : []);

    if (wholeDay) {
      const name = reason || "No college";
      // Marks made before the news came in don't count: the classes never happened
      const [, wiped] = await prisma.$transaction([
        prisma.holidayCalendar.upsert({ where: { sectionId_date: { sectionId, date } }, update: { name, type: "college" }, create: { sectionId, date, name, type: "college" } }),
        prisma.attendanceRecord.deleteMany({ where: marksOn(sectionId, date) }),
        ...notice(`No college on ${label}`, "holiday"),
      ]);
      await syncAttendanceForSection(sectionId, date, date);
      return res.status(201).json({ wholeDay: true, marksRemoved: wiped.count });
    }

    const known = await dayClasses(sectionId, date);
    const same = (a, b) => a.timetableSlotId === b.timetableSlotId && a.subjectId === b.subjectId && (a.batchNumber ?? null) === (b.batchNumber ?? null);
    const chosen = classes.map((c) => known.find((k) => same(k, c)));
    if (chosen.some((c) => !c)) return res.status(400).json({ error: "The timetable changed. Reload and choose again." });
    const fresh = [...new Set(chosen)].filter((c) => !c.cancelled);
    const batches = new Map();
    for (const m of await prisma.sectionMembership.findMany({ where: { sectionId }, select: { userId: true, batchNumber: true } })) batches.set(m.batchNumber, [...(batches.get(m.batchNumber) || []), m.userId]);
    await prisma.$transaction([
      ...fresh.map((c) => prisma.cancellation.create({ data: { sectionId, date, timetableSlotId: c.timetableSlotId, subjectId: c.subjectId, batchNumber: c.batchNumber, reason: reason || null, createdById: req.user.id } })),
      ...fresh.map((c) => prisma.attendanceRecord.updateMany({
        where: { date, timetableSlotId: c.timetableSlotId, subjectId: c.subjectId, ...(c.batchNumber ? { userId: { in: batches.get(c.batchNumber) || [] } } : {}) },
        data: { status: "cancelled", markedByCR: false },
      })),
      ...(fresh.length ? notice(`Cancelled on ${label}: ${[...new Set(fresh.map((c) => c.subject))].join(", ")}`, "notice") : []),
    ]);
    await syncAttendanceForSection(sectionId, date, date);
    res.status(201).json({ cancelled: fresh.length });
  } catch (err) { next(err); }
});

/** DELETE /day-changes/:date: college is on after all */
router.delete("/:date", requireAuth, requireSectionRole(["cr", "sr"]), [param("date").isISO8601()], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ error: "The date must be YYYY-MM-DD." });
    const { sectionId } = req.params, date = dateOnly(req.params.date);
    const gone = await prisma.holidayCalendar.deleteMany({ where: { sectionId, date } });
    if (!gone.count) return res.status(404).json({ error: "That day isn't marked as off." });
    await syncAttendanceForSection(sectionId, date, date);
    res.json({ success: true });
  } catch (err) { next(err); }
});
module.exports = router;
