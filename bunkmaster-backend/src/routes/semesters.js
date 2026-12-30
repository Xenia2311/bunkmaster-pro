/**
 * Semesters. Starting a new one moves the old subjects, timetable, marks, notices and
 * files into a read-only section of their own. The class keeps its id, join code,
 * members, roll numbers and batches, so nobody has to join again.
 */
const express = require("express");
const crypto = require("crypto");
const { body, validationResult } = require("express-validator");
const prisma = require("../utils/prisma");
const { requireAuth, requireSectionRole } = require("../middleware/auth");
const { dateOnly, today } = require("../utils/attendanceSync");

const router = express.Router({ mergeParams: true });
router.use(requireAuth, requireSectionRole(["cr", "sr"]));

const LONG = { timeout: 120000, maxWait: 15000 };
const YEARS = ["First", "Second", "Third", "Fourth"];
const DAY = 86400000;
const pastOf = (db, liveSectionId) => db.section.findMany({ where: { liveSectionId, archivedAt: { not: null } }, orderBy: { archivedAt: "desc" }, select: { id: true, semester: true, semesterStartDate: true, semesterEndDate: true, archivedAt: true, _count: { select: { subjects: true } } } });
const blankSlots = (sectionId) => Array.from({ length: 45 }, (_, i) => ({ sectionId, dayOfWeek: Math.floor(i / 9), slotIndex: i % 9, isBreak: i % 9 === 4 }));

/** Cancellations point at slots and subjects without a cascade, so they go first */
async function removeSection(tx, id) {
  await tx.cancellation.deleteMany({ where: { sectionId: id } });
  await tx.attendanceRecord.deleteMany({ where: { subject: { sectionId: id } } });
  await tx.section.delete({ where: { id } });
}
/** One change at a time per class: a second press waits here, then sees the result of the first */
const lock = (tx, id) => tx.$queryRaw`SELECT "id" FROM "Section" WHERE "id" = ${id} FOR UPDATE`;
const fail = (status, message) => Object.assign(new Error(message), { status, expose: true });
const answer = (err, res, next) => (err.expose ? res.status(err.status).json({ error: err.message }) : next(err));

/** GET /semesters */
router.get("/", async (req, res, next) => {
  try {
    const { sectionId } = req.params;
    const [section, past, subjects, marks] = await Promise.all([
      prisma.section.findUnique({ where: { id: sectionId }, select: { semester: true, year: true, semesterStartDate: true } }),
      pastOf(prisma, sectionId), prisma.subject.count({ where: { sectionId } }),
      prisma.attendanceRecord.count({ where: { subject: { sectionId }, status: { in: ["attended", "missed"] } } }),
    ]);
    res.json({ current: { ...section, subjects, marks }, past: past.map(({ _count, ...p }) => ({ ...p, subjects: _count.subjects })) });
  } catch (err) { next(err); }
});

/**
 * POST /semesters: start a new one
 * body: { keepOld: boolean, confirm?: "DELETE", oldName?, newName?, startDate, year? }
 */
router.post("/", [
  body("keepOld").isBoolean({ strict: true }).withMessage("Choose whether to keep the old semester."),
  body("oldName").optional({ values: "falsy" }).isString().trim().isLength({ max: 40 }).withMessage("Keep the name under 40 characters."),
  body("newName").optional({ values: "falsy" }).isString().trim().isLength({ max: 40 }).withMessage("Keep the name under 40 characters."),
  body("startDate").isISO8601().withMessage("Choose the first day of the new semester."),
  body("year").optional().isIn(YEARS).withMessage("Choose a year from the list."),
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });
    const { sectionId } = req.params, { keepOld, oldName, newName, year } = req.body, start = dateOnly(req.body.startDate), now = today();
    if (Math.abs(start - now) > 200 * DAY) return res.status(400).json({ error: "That start date is too far away. Check the year." });
    if (keepOld && !oldName) return res.status(400).json({ error: "Name the semester that's ending, so people can find it later." });
    if (!keepOld && req.body.confirm !== "DELETE") return res.status(400).json({ error: "Type DELETE to confirm." });

    const result = await prisma.$transaction(async (tx) => {
      await lock(tx, sectionId);
      const live = await tx.section.findUnique({ where: { id: sectionId } });
      if (!(await tx.subject.count({ where: { sectionId } }))) throw fail(409, "There are no subjects to put away, so it's ready for the new semester.");
      if (live.semesterStartDate && start <= live.semesterStartDate) throw fail(400, "The new semester has to start after the current one did.");
      if (!live.personal && year && year !== live.year && (await tx.section.count({ where: { id: { not: sectionId }, archivedAt: null, personal: false, branch: live.branch, year, division: live.division, institutionName: live.institutionName ? { equals: live.institutionName, mode: "insensitive" } : null } }))) throw fail(409, "Another class already uses that branch, year and division.");

      const dayBefore = new Date(start.getTime() - DAY), end = dayBefore < now ? dayBefore : now;
      const old = await tx.section.create({ data: {
        branch: live.branch, year: live.year, division: live.division, institutionName: live.institutionName, personal: live.personal, title: live.title, batchRanges: live.batchRanges ?? undefined, timetableFrom: live.timetableFrom, pausedFrom: live.pausedFrom,
        semester: oldName || live.semester, semesterStartDate: live.semesterStartDate, semesterEndDate: end, archivedAt: new Date(), liveSectionId: sectionId,
        joinCode: `past-${crypto.randomUUID()}`, // join codes are upper case, so nobody can join this
      } });
      const move = { where: { sectionId }, data: { sectionId: old.id } }, before = { where: { sectionId, date: { lt: start } }, data: { sectionId: old.id } };
      await tx.subject.updateMany(move); await tx.timetableSlot.updateMany(move); await tx.cancellation.updateMany(move);
      await tx.extraLecture.updateMany(move); await tx.timetableVersion.updateMany(move); await tx.roomChange.updateMany(move); await tx.studyDocument.updateMany(move);
      // Holidays and notices for the new semester stay
      await tx.holidayCalendar.updateMany(before); await tx.announcement.updateMany(before);
      await tx.attendanceRecord.deleteMany({ where: { subject: { sectionId: old.id }, status: "not_yet_occurred", date: { gt: end } } });
      await tx.timetableSlot.createMany({ data: blankSlots(sectionId) });
      await tx.section.update({ where: { id: sectionId }, data: { semester: newName || null, semesterStartDate: start, timetableFrom: null, pausedFrom: null, ...(year ? { year } : {}) } });
      if (!keepOld) { await removeSection(tx, old.id); return { deleted: true }; }
      const members = await tx.sectionMembership.findMany({ where: { sectionId } });
      await tx.sectionMembership.createMany({ data: members.map(({ userId, role, batchNumber, rollNumber, targetPercent, joinedAt }) => ({ userId, role, batchNumber, rollNumber, targetPercent, joinedAt, sectionId: old.id })) });
      return { deleted: false, pastId: old.id };
    }, LONG);
    res.status(201).json(result);
  } catch (err) { answer(err, res, next); }
});

/** POST /semesters/:pastId/restore: started by mistake. Only while the new semester has no subjects. */
router.post("/:pastId/restore", async (req, res, next) => {
  try {
    const { sectionId, pastId } = req.params;
    await prisma.$transaction(async (tx) => {
      await lock(tx, sectionId);
      const [latest] = await pastOf(tx, sectionId);
      if (!latest || latest.id !== pastId) throw fail(409, "Only the most recent semester can be brought back.");
      if (await tx.subject.count({ where: { sectionId } })) throw fail(409, "The new semester already has subjects. Delete those first.");
      const old = await tx.section.findUnique({ where: { id: pastId } });
      const back = { where: { sectionId: pastId }, data: { sectionId } };
      await tx.timetableSlot.deleteMany({ where: { sectionId } }); await tx.timetableVersion.deleteMany({ where: { sectionId } });
      await tx.subject.updateMany(back); await tx.timetableSlot.updateMany(back); await tx.cancellation.updateMany(back);
      await tx.extraLecture.updateMany(back); await tx.timetableVersion.updateMany(back); await tx.roomChange.updateMany(back); await tx.studyDocument.updateMany(back); await tx.announcement.updateMany(back);
      const days = (await tx.holidayCalendar.findMany({ where: { sectionId }, select: { date: true } })).map((h) => h.date);
      if (days.length) await tx.holidayCalendar.deleteMany({ where: { sectionId: pastId, date: { in: days } } });
      await tx.holidayCalendar.updateMany(back);
      await tx.section.update({ where: { id: sectionId }, data: { semester: old.semester, semesterStartDate: old.semesterStartDate, timetableFrom: old.timetableFrom, pausedFrom: old.pausedFrom, year: old.year } });
      await tx.section.delete({ where: { id: pastId } });
    }, LONG);
    res.json({ success: true });
  } catch (err) { answer(err, res, next); }
});

/** DELETE /semesters/:pastId { confirm: "DELETE" } */
router.delete("/:pastId", async (req, res, next) => {
  try {
    const { sectionId, pastId } = req.params;
    if (req.body?.confirm !== "DELETE") return res.status(400).json({ error: "Type DELETE to confirm." });
    await prisma.$transaction(async (tx) => {
      await lock(tx, sectionId);
      if (!(await tx.section.count({ where: { id: pastId, liveSectionId: sectionId, archivedAt: { not: null } } }))) throw fail(404, "That semester was already deleted.");
      await removeSection(tx, pastId);
    }, LONG);
    res.json({ success: true });
  } catch (err) { answer(err, res, next); }
});
module.exports = router;
module.exports.removeSection = removeSection;
