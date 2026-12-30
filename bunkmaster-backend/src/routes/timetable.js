const express = require("express");
const { body, param, validationResult } = require("express-validator");

const prisma = require("../utils/prisma");
const { requireAuth, requireSectionRole } = require("../middleware/auth");

const { loadTimetable, beginTimetable } = require("../utils/timetableOn");
const { dateOnly, today, syncAttendanceForSection } = require("../utils/attendanceSync");

const router = express.Router({ mergeParams: true });

/**
 * GET /sections/:sectionId/timetable
 * Returns the full 5x9 timetable with lecture + lab assignments.
 */
router.get("/", requireAuth, requireSectionRole(null), async (req, res, next) => {
  try {
    // ?date=YYYY-MM-DD gives the timetable that applied that day; without it, the newest
    const { date } = req.query;
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: "The date must be YYYY-MM-DD." });
    const t = await loadTimetable(req.params.sectionId);
    res.json({ timetable: date ? t.full(date) : t.current, from: t.from, pausedFrom: t.pausedFrom, earlier: t.versions.filter((v) => v.slots.some((s) => s.subjectId || s.labSlots.length)).map(({ from, to }) => ({ from, to })) });
  } catch (err) {
    next(err);
  }
});

/**
 * PUT /sections/:sectionId/timetable/:dayOfWeek/:slotIndex
 * CR/SR only: set the lecture subject and/or lab assignments for a slot.
 * body: { subjectId?: string|null, labAssignments?: { batchNumber: number, subjectId: string|null }[] }
 */
router.put(
  "/:dayOfWeek/:slotIndex",
  requireAuth,
  requireSectionRole(["cr", "sr"]),
  [
    param("dayOfWeek").isInt({ min: 0, max: 4 }),
    param("slotIndex").isInt({ min: 0, max: 8 }),
    // When the change starts: earlier days keep the old timetable. Without it, the newest timetable is corrected.
    body("from").optional({ values: "falsy" }).isISO8601().withMessage("The start date must be YYYY-MM-DD."),
    body("subjectId").optional({ nullable: true }).isString(),
    body("labAssignments").optional().isArray(),
    body("labAssignments.*.batchNumber").optional().isInt({ min: 1, max: 4 }),
    body("labAssignments.*.isLabPair").optional().isBoolean(),
    body("labAssignments.*.subjectId").optional({ nullable: true }).isString(),
  ],
  async (req, res, next) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ error: "Validation failed", details: errors.array() });
      }

      const { sectionId, dayOfWeek, slotIndex } = req.params;
      const { subjectId, labAssignments } = req.body;

      const slot = await prisma.timetableSlot.findUnique({
        where: {
          sectionId_dayOfWeek_slotIndex: {
            sectionId,
            dayOfWeek: Number(dayOfWeek),
            slotIndex: Number(slotIndex),
          },
        },
      });

      if (!slot) {
        return res.status(404).json({ error: "Timetable slot not found" });
      }

      if (slot.isBreak) {
        return res.status(400).json({ error: "Cannot assign a subject to a break slot" });
      }

      // Validate referenced subjects belong to this section
      const subjectIdsToCheck = new Set();
      if (subjectId) subjectIdsToCheck.add(subjectId);
      if (labAssignments) {
        labAssignments.forEach((la) => {
          if (la.subjectId) subjectIdsToCheck.add(la.subjectId);
        });
      }
      if (subjectIdsToCheck.size > 0) {
        const count = await prisma.subject.count({
          where: { id: { in: [...subjectIdsToCheck] }, sectionId },
        });
        if (count !== subjectIdsToCheck.size) {
          return res.status(400).json({ error: "One or more subjectIds are invalid for this section" });
        }
      }

      let from = req.body.from ? dateOnly(req.body.from) : null;
      const { timetableFrom } = await prisma.section.findUnique({ where: { id: sectionId }, select: { timetableFrom: true } });
      if (from && timetableFrom && from < timetableFrom) from = timetableFrom; // one box can't rewrite an earlier timetable
      const updated = await prisma.$transaction(async (tx) => {
        if (from) await beginTimetable(tx, sectionId, from);
        const updatedSlot = await tx.timetableSlot.update({
          where: { id: slot.id },
          // A different subject means the old teacher and room no longer apply
          data: { ...(subjectId !== undefined ? { subjectId, ...(subjectId !== slot.subjectId ? { teacher: null, room: null } : {}) } : {}) },
        });

        if (labAssignments) {
          const before = new Map((await tx.timetableLabSlot.findMany({ where: { timetableSlotId: slot.id } })).map((l) => [l.batchNumber, l.subjectId]));
          for (const la of labAssignments) {
            await tx.timetableLabSlot.upsert({
             where: { timetableSlotId_batchNumber: { timetableSlotId: slot.id, batchNumber: la.batchNumber } },
             update: {
             ...(la.subjectId !== undefined ? { subjectId: la.subjectId, ...(la.subjectId !== before.get(la.batchNumber) ? { teacher: null, room: null } : {}) } : {}),
             ...(la.isLabPair !== undefined ? { isLabPair: la.isLabPair } : {}),
             },
             create: {
             timetableSlotId: slot.id,
             batchNumber:     la.batchNumber,
             subjectId:       la.subjectId ?? null,
             isLabPair:       la.isLabPair ?? false,
             },
            });
          }
        }

        return tx.timetableSlot.findUnique({
          where: { id: slot.id },
          include: {
            subject: { select: { id: true, name: true } },
            labSlots: { include: { subject: { select: { id: true, name: true } } } },
          },
        });
      });

      res.json({ slot: updated });
    } catch (err) {
      next(err);
    }
  }
);

/** After slots change: rebuild unmarked classes from the day the change applies */
async function resync(sectionId, from) {
  const s = await prisma.section.findUnique({ where: { id: sectionId }, select: { semesterStartDate: true } });
  const since = from || s.semesterStartDate || today();
  await syncAttendanceForSection(sectionId, since > today() ? today() : since, today(), { pruneFrom: since });
}

/** POST /timetable/resync { from }: once, after a batch of slot changes */
router.post("/resync", requireAuth, requireSectionRole(["cr", "sr"]), [body("from").optional({ values: "falsy" }).isISO8601()], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ error: "The start date must be YYYY-MM-DD." });
    const s = await prisma.section.findUnique({ where: { id: req.params.sectionId }, select: { timetableFrom: true } });
    await resync(req.params.sectionId, s.timetableFrom);
    res.json({ success: true });
  } catch (err) { next(err); }
});

/** POST /timetable/pause { from }: from that day only what a rep adds by hand happens */
router.post("/pause", requireAuth, requireSectionRole(["cr", "sr"]), [body("from").isISO8601().withMessage("Choose the first day without the timetable.")], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });
    const { sectionId } = req.params, from = dateOnly(req.body.from);
    const s = await prisma.section.findUnique({ where: { id: sectionId }, select: { timetableFrom: true, semesterStartDate: true, pausedFrom: true } });
    const first = s.timetableFrom || s.semesterStartDate;
    if (first && from < first) return res.status(400).json({ error: `Choose a day from ${first.toISOString().slice(0, 10)}, when this timetable starts.` });
    if (Math.abs(from - today()) > 200 * 86400000) return res.status(400).json({ error: "That date is too far away. Check the year." });
    const earlier = s.pausedFrom && s.pausedFrom < from ? s.pausedFrom : from;
    await prisma.section.update({ where: { id: sectionId }, data: { pausedFrom: from } });
    await resync(sectionId, earlier);
    res.json({ pausedFrom: req.body.from.slice(0, 10) });
  } catch (err) { next(err); }
});

/** POST /timetable/resume { from }: follow it again from that day */
router.post("/resume", requireAuth, requireSectionRole(["cr", "sr"]), [body("from").isISO8601().withMessage("Choose the day it starts again.")], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });
    const { sectionId } = req.params, s = await prisma.section.findUnique({ where: { id: sectionId }, select: { pausedFrom: true, timetableFrom: true } }), from = dateOnly(req.body.from);
    if (!s.pausedFrom) return res.status(409).json({ error: "The class is already following the timetable." });
    if (from <= s.pausedFrom) await prisma.section.update({ where: { id: sectionId }, data: { pausedFrom: null } });
    else await prisma.$transaction((tx) => beginTimetable(tx, sectionId, from));
    await resync(sectionId, from < s.pausedFrom ? s.pausedFrom : from);
    res.json({ success: true });
  } catch (err) { next(err); }
});

module.exports = router;
module.exports.resync = resync;
