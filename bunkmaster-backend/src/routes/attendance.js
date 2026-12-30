const express = require("express");
const { body, param, query, validationResult } = require("express-validator");

const prisma = require("../utils/prisma");
const { requireAuth, requireSectionRole, isClassAdmin } = require("../middleware/auth");
const {
  syncAttendanceForSection,
  syncAttendanceToToday,
  dateOnly,
  today,
} = require("../utils/attendanceSync");

const { bunkMath } = require("../utils/bunkMath");

const { loadTimetable } = require("../utils/timetableOn");

const router = express.Router({ mergeParams: true });

// ─── POST /sync ───────────────────────────────────────────────
router.post(
  "/sync",
  requireAuth,
  requireSectionRole(null),
  [body("from").optional().isISO8601(), body("to").optional().isISO8601()],
  async (req, res, next) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) return res.status(400).json({ error: "Validation failed", details: errors.array() });

      const { from, to } = req.body;
      const sectionId = req.params.sectionId;
      let result;
      if (from && to && Math.abs(new Date(to) - new Date(from)) / 86400000 > 366) {
        return res.status(400).json({ error: "Pick a range of at most one year." });
      }

      if (from || to) {
        if (!isClassAdmin(req.membership.role)) {
          return res.status(403).json({ error: "Only CR/SR can specify a custom sync range" });
        }
        const section = await prisma.section.findUnique({ where: { id: sectionId }, select: { semesterStartDate: true } });
        const fromDate = from ? new Date(from) : section?.semesterStartDate;
        const toDate   = to   ? new Date(to)   : today();
        if (!fromDate) return res.status(400).json({ error: "No from date and section has no semesterStartDate" });
        result = await syncAttendanceForSection(sectionId, fromDate, toDate);
      } else {
        result = await syncAttendanceToToday(sectionId, null);
        if (result.skipped === "no_start_date") {
          return res.status(400).json({ error: "Section has no semesterStartDate set." });
        }
      }
      res.json({ synced: result });
    } catch (err) { next(err); }
  }
);

// ─── GET /stats ───────────────────────────────────────────────
router.get(
  "/stats",
  requireAuth,
  requireSectionRole(null),
  [query("target").optional().isFloat({ min: 0, max: 100 })],
  async (req, res, next) => {
    try {
      if (!validationResult(req).isEmpty()) return res.status(400).json({ error: "Target must be between 0 and 100." });
      const sectionId = req.params.sectionId;
      const target    = req.query.target !== undefined ? Number(req.query.target) : req.membership.targetPercent;

      const syncResult = await syncAttendanceToToday(sectionId, null, { userIds: [req.user.id] });

      const subjects = await prisma.subject.findMany({
        where: { sectionId },
        select: { id: true, name: true, semesterTotal: true },
      });

      const records = await prisma.attendanceRecord.findMany({
        where: { userId: req.user.id, subjectId: { in: subjects.map((s) => s.id) } },
        select: { subjectId: true, status: true },
      });

      const stats = subjects.map((subject) => {
        const recs      = records.filter((r) => r.subjectId === subject.id);
        const conducted = recs.filter((r) => r.status === "attended" || r.status === "missed").length;
        const attended  = recs.filter((r) => r.status === "attended").length;
        const percentage = conducted > 0 ? (attended / conducted) * 100 : 0;

        const { prediction, canSkip, mustAttend } = bunkMath(attended, conducted, target);

        let maxPossible = null;
        if (subject.semesterTotal) {
          const remaining = Math.max(subject.semesterTotal - conducted, 0);
          maxPossible = ((attended + remaining) / subject.semesterTotal) * 100;
        }

        return {
          subjectId: subject.id, name: subject.name, attended, conducted,
          percentage: Math.round(percentage * 10) / 10,
          semesterTotal: subject.semesterTotal,
          maxPossiblePercentage: maxPossible !== null ? Math.round(maxPossible * 10) / 10 : null,
          prediction, canSkip, mustAttend,
        };
      });

      res.json({ target, stats, syncInfo: syncResult });
    } catch (err) { next(err); }
  }
);

// ─── GET /report ──────────────────────────────────────────────
router.get(
  "/report",
  requireAuth,
  requireSectionRole(["cr", "sr"]),
  [query("target").optional().isFloat({ min: 0, max: 100 })],
  async (req, res, next) => {
    try {
      if (!validationResult(req).isEmpty()) return res.status(400).json({ error: "Target must be between 0 and 100." });
      const sectionId = req.params.sectionId;
      const target    = req.query.target ? Number(req.query.target) : 75;

      const [memberships, subjects] = await Promise.all([
        prisma.sectionMembership.findMany({
          where:   { sectionId },
          include: { user: { select: { id: true, name: true, email: true } } },
          orderBy: [{ rollNumber: { sort: "asc", nulls: "last" } }, { user: { name: "asc" } }],
        }),
        prisma.subject.findMany({ where: { sectionId }, orderBy: { name: "asc" } }),
      ]);

      const subjectIds = subjects.map((s) => s.id);
      const userIds    = memberships.map((m) => m.userId);

      const records = await prisma.attendanceRecord.findMany({
        where:  { userId: { in: userIds }, subjectId: { in: subjectIds } },
        select: { userId: true, subjectId: true, status: true },
      });

      const recordsByUser = {};
      for (const r of records) {
        if (!recordsByUser[r.userId]) recordsByUser[r.userId] = {};
        if (!recordsByUser[r.userId][r.subjectId]) recordsByUser[r.userId][r.subjectId] = [];
        recordsByUser[r.userId][r.subjectId].push(r.status);
      }

      const rows = memberships.map((m) => {
        const subjectStats = subjects.map((sub) => {
          const statuses  = recordsByUser[m.userId]?.[sub.id] || [];
          const conducted = statuses.filter((s) => s === "attended" || s === "missed").length;
          const attended  = statuses.filter((s) => s === "attended").length;
          const percentage = conducted > 0 ? Math.round((attended / conducted) * 1000) / 10 : null;
          return { subjectId: sub.id, attended, conducted, percentage, atRisk: percentage !== null && percentage < target };
        });

        const totalConducted  = subjectStats.reduce((a, s) => a + s.conducted, 0);
        const totalAttended   = subjectStats.reduce((a, s) => a + s.attended, 0);
        const overallPct      = totalConducted > 0 ? Math.round((totalAttended / totalConducted) * 1000) / 10 : null;

        return {
          userId: m.userId, name: m.user.name, email: m.user.email,
          role: m.role, batchNumber: m.batchNumber, rollNumber: m.rollNumber ?? null,
          overall: { attended: totalAttended, conducted: totalConducted, percentage: overallPct },
          subjects: subjectStats,
        };
      });

      res.json({ target, subjects, rows });
    } catch (err) { next(err); }
  }
);

// ─── GET /members ─────────────────────────────────────────────
// FIX: rollNumber is now always included in response
router.get(
  "/members",
  requireAuth,
  requireSectionRole(null),
  async (req, res, next) => {
    try {
      const sectionId = req.params.sectionId;
      const full = req.query.full === "true" && isClassAdmin(req.membership.role);

      const memberships = await prisma.sectionMembership.findMany({
        where:   { sectionId },
        include: { user: { select: { id: true, name: true, email: true } } },
        orderBy: [{ rollNumber: { sort: "asc", nulls: "last" } }, { user: { name: "asc" } }],
      });

      const baseMembers = memberships.map((m) => ({
        userId:      m.userId,
        name:        m.user.name,
        email:       m.user.email,
        role:        m.role,
        batchNumber: m.batchNumber,
        rollNumber:  m.rollNumber ?? null,   // ← always included
      }));

      if (!full) return res.json({ members: baseMembers });

      // Full: attach overall attendance %
      const subjects   = await prisma.subject.findMany({ where: { sectionId }, select: { id: true } });
      const subjectIds = subjects.map((s) => s.id);
      const userIds    = memberships.map((m) => m.userId);

      const records = await prisma.attendanceRecord.findMany({
        where:  { userId: { in: userIds }, subjectId: { in: subjectIds } },
        select: { userId: true, status: true },
      });

      const statsByUser = {};
      for (const r of records) {
        if (!statsByUser[r.userId]) statsByUser[r.userId] = { attended: 0, conducted: 0 };
        if (r.status === "attended" || r.status === "missed") {
          statsByUser[r.userId].conducted++;
          if (r.status === "attended") statsByUser[r.userId].attended++;
        }
      }

      res.json({
        members: baseMembers.map((m) => {
          const s = statsByUser[m.userId] || { attended: 0, conducted: 0 };
          return {
            ...m,
            overall: {
              attended:   s.attended,
              conducted:  s.conducted,
              percentage: s.conducted > 0 ? Math.round((s.attended / s.conducted) * 1000) / 10 : null,
            },
          };
        }),
      });
    } catch (err) { next(err); }
  }
);

// ─── PATCH /bulk — CR/SR mark attendance for whole class ──────
router.patch(
  "/bulk",
  requireAuth,
  requireSectionRole(["cr", "sr"]),
  [
    body("date").isISO8601(),
    body("entries").isArray({ min: 1 }),
    body("entries.*.userId").isString().notEmpty(),
    body("entries.*.subjectId").isString().notEmpty(),
    // A class is on the timetable or an extra lecture
    body("entries.*.timetableSlotId").optional({ nullable: true }).isString(),
    body("entries.*.extraLectureId").optional({ nullable: true }).isString(),
    body("entries.*.status").isIn(["attended", "missed"]),
  ],
  async (req, res, next) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) return res.status(400).json({ error: "Validation failed", details: errors.array() });

      const { date, entries } = req.body;
      const sectionId  = req.params.sectionId;
      const targetDate = dateOnly(date);

      const memberIds = new Set(
        (await prisma.sectionMembership.findMany({ where: { sectionId }, select: { userId: true } }))
          .map((m) => m.userId)
      );
      const invalid = entries.filter((e) => !memberIds.has(e.userId));
      if (invalid.length > 0) {
        return res.status(400).json({ error: "Some userIds are not members of this section" });
      }

      const [subjects, slots, extras] = await Promise.all([
        prisma.subject.findMany({ where: { sectionId }, select: { id: true } }),
        prisma.timetableSlot.findMany({ where: { sectionId }, select: { id: true } }),
        prisma.extraLecture.findMany({ where: { sectionId, date: targetDate }, select: { id: true, subjectId: true } }),
      ]);
      const extraSubject = new Map(extras.map((e) => [e.id, e.subjectId]));
      const subjectIds = new Set(subjects.map((s) => s.id));
      const slotIds = new Set(slots.map((s) => s.id));
      if (entries.some((e) => !subjectIds.has(e.subjectId) || (e.extraLectureId ? extraSubject.get(e.extraLectureId) !== e.subjectId : !slotIds.has(e.timetableSlotId)))) {
        return res.status(400).json({ error: "Some subjects or slots are not from this class" });
      }

      await syncAttendanceForSection(sectionId, targetDate, targetDate);

      // Use createMany + updateMany for efficiency instead of per-record loop
      // Step 1: find existing records for these entries
      const existing = await prisma.attendanceRecord.findMany({
        where: {
          userId:     { in: [...new Set(entries.map((e) => e.userId))] },
          subjectId:  { in: [...new Set(entries.map((e) => e.subjectId))] },
          date:       targetDate,
        },
        select: { id: true, userId: true, subjectId: true, timetableSlotId: true, extraLectureId: true, status: true },
      });

      const existingMap = new Map(
        existing.map((r) => [`${r.userId}|${r.subjectId}|${r.extraLectureId || r.timetableSlotId}`, r])
      );

      const toCreate = [];
      const toUpdate = { attended: [], missed: [] };

      for (const entry of entries) {
        const key = `${entry.userId}|${entry.subjectId}|${entry.extraLectureId || entry.timetableSlotId}`;
        const rec = existingMap.get(key);

        if (rec) {
          if (rec.status !== "cancelled") {
            toUpdate[entry.status].push(rec.id);
          }
        } else {
          toCreate.push({
            userId:          entry.userId,
            subjectId:       entry.subjectId,
            date:            targetDate,
            timetableSlotId: entry.extraLectureId ? null : entry.timetableSlotId,
            extraLectureId:  entry.extraLectureId || null,
            status:          entry.status,
            markedByCR:      true,
          });
        }
      }

      let updated = 0;
      for (const [status, ids] of Object.entries(toUpdate)) {
        if (!ids.length) continue;
        const r = await prisma.attendanceRecord.updateMany({ where: { id: { in: ids } }, data: { status, markedByCR: true } });
        updated += r.count;
      }

      let created = 0;
      if (toCreate.length > 0) {
        const result = await prisma.attendanceRecord.createMany({ data: toCreate, skipDuplicates: true });
        created = result.count;
      }

      await settleFlags(sectionId, targetDate);
      res.json({ updated, created, total: entries.length });
    } catch (err) { next(err); }
  }
);

// ─── PATCH /by-date/:date — student marks own day ─────────────
router.patch(
  "/by-date/:date",
  requireAuth,
  requireSectionRole(null),
  [param("date").isISO8601(), body("status").isIn(["attended", "missed"]), body("subjectIds").optional().isArray()],
  async (req, res, next) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) return res.status(400).json({ error: "Validation failed", details: errors.array() });

      const targetDate = dateOnly(req.params.date);
      const { status, subjectIds } = req.body;

      const where = {
        userId:     req.user.id,
        date:       targetDate,
        status:     { not: "cancelled" },
        markedByCR: false,  // students cannot override CR marks
        subject:    { sectionId: req.params.sectionId },
      };
      if (subjectIds?.length) where.subjectId = { in: subjectIds };

      const result = await prisma.attendanceRecord.updateMany({ where, data: { status } });
      res.json({ updated: result.count });
    } catch (err) { next(err); }
  }
);

// ─── PATCH /catchup/:userId — CR marks late joiner's past attendance ──
router.patch(
  "/catchup/:userId",
  requireAuth,
  requireSectionRole(["cr", "sr"]),
  [
    body("from").isISO8601().withMessage("from date required"),
    body("to").isISO8601().withMessage("to date required"),
    body("status").isIn(["attended", "missed"]).withMessage("status must be attended or missed"),
  ],
  async (req, res, next) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) return res.status(400).json({ error: "Validation failed", details: errors.array() });

      const { from, to, status } = req.body;
      const { sectionId, userId } = req.params;
      const fromDate = dateOnly(from);
      const toDate   = dateOnly(to);
      if (toDate > today()) return res.status(400).json({ error: "The end date can't be in the future." });
      if ((toDate - fromDate) / 86400000 > 366) return res.status(400).json({ error: "Pick a range of at most one year." });

      // Verify member belongs to section
      const membership = await prisma.sectionMembership.findUnique({
        where: { userId_sectionId: { userId, sectionId } },
      });
      if (!membership) return res.status(404).json({ error: "User is not a member of this section" });

      // Sync the date range first so records exist
      await syncAttendanceForSection(sectionId, fromDate, toDate, { userIds: [userId] });

      // Mark all not_yet_occurred records (don't overwrite already-marked ones)
      const result = await prisma.attendanceRecord.updateMany({
        where: {
          userId,
          subject: { sectionId },
          date:   { gte: fromDate, lte: toDate },
          status: "not_yet_occurred",
        },
        data: { status, markedByCR: true },
      });

      res.json({ updated: result.count, from, to, status });
    } catch (err) { next(err); }
  }
);

/** A flag is answered once the mark behind it has been changed */
async function settleFlags(sectionId, date) {
  const open = await prisma.attendanceFlag.findMany({ where: { status: "open", record: { date, subject: { sectionId } } }, include: { record: { select: { status: true } } } });
  const done = open.filter((f) => f.record.status !== f.markedAs).map((f) => f.id);
  if (done.length) await prisma.attendanceFlag.updateMany({ where: { id: { in: done } }, data: { status: "accepted", resolvedAt: new Date() } });
}

// ─── GET /flags — marks students say are wrong ────────────────
router.get("/flags", requireAuth, requireSectionRole(["cr", "sr"]), async (req, res, next) => {
  try {
    const flags = await prisma.attendanceFlag.findMany({
      where: { status: "open", record: { subject: { sectionId: req.params.sectionId } } }, orderBy: { createdAt: "asc" }, take: 200,
      include: { record: { include: { user: { select: { id: true, name: true } }, subject: { select: { name: true } }, timetableSlot: { select: { slotIndex: true } }, extraLecture: { select: { startTime: true } } } } },
    });
    res.json({ flags: flags.map((f) => ({
      id: f.id, note: f.note, markedAs: f.markedAs, createdAt: f.createdAt, userId: f.record.user.id, student: f.record.user.name, subject: f.record.subject.name,
      date: f.record.date, slotIndex: f.record.timetableSlot?.slotIndex ?? null, startTime: f.record.extraLecture?.startTime ?? null,
    })) });
  } catch (err) { next(err); }
});

// ─── PATCH /flags/:flagId — a rep agrees (mark flips) or not ──
router.patch("/flags/:flagId", requireAuth, requireSectionRole(["cr", "sr"]), [body("accept").isBoolean().toBoolean()], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ error: "Choose whether to change the mark." });
    const flag = await prisma.attendanceFlag.findFirst({ where: { id: req.params.flagId, status: "open", record: { subject: { sectionId: req.params.sectionId } } } });
    if (!flag) return res.status(404).json({ error: "That was already dealt with." });
    const { accept } = req.body;
    await prisma.$transaction([
      ...(accept ? [prisma.attendanceRecord.update({ where: { id: flag.recordId }, data: { status: flag.markedAs === "missed" ? "attended" : "missed", markedByCR: true } })] : []),
      prisma.attendanceFlag.update({ where: { id: flag.id }, data: { status: accept ? "accepted" : "declined", resolvedAt: new Date(), resolvedById: req.user.id } }),
    ]);
    res.json({ success: true });
  } catch (err) { next(err); }
});

// ─── POST /:recordId/flag — student: "this mark is wrong" ─────
router.post("/:recordId/flag", requireAuth, requireSectionRole(null), [body("note").optional({ values: "falsy" }).trim().isLength({ max: 300 }).withMessage("Keep the note under 300 characters.")], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });
    const record = await prisma.attendanceRecord.findFirst({ where: { id: req.params.recordId, userId: req.user.id, subject: { sectionId: req.params.sectionId } } });
    if (!record) return res.status(404).json({ error: "Record not found" });
    if (!record.markedByCR || !["attended", "missed"].includes(record.status)) return res.status(400).json({ error: "You can change this one yourself." });
    const data = { markedAs: record.status, note: req.body.note || null, status: "open", resolvedAt: null, resolvedById: null };
    const flag = await prisma.attendanceFlag.upsert({ where: { recordId: record.id }, update: data, create: { recordId: record.id, ...data } });
    res.status(201).json({ flag: { status: flag.status, note: flag.note } });
  } catch (err) { next(err); }
});

// ─── PATCH /:recordId — student marks single record ───────────
router.patch(
  "/:recordId",
  requireAuth,
  requireSectionRole(null),
  [body("status").isIn(["attended", "missed"])],
  async (req, res, next) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) return res.status(400).json({ error: "Validation failed", details: errors.array() });

      const record = await prisma.attendanceRecord.findUnique({ where: { id: req.params.recordId }, include: { subject: { select: { sectionId: true } } } });
      if (!record || record.userId !== req.user.id || record.subject.sectionId !== req.params.sectionId) return res.status(404).json({ error: "Record not found" });
      if (record.status === "cancelled") return res.status(400).json({ error: "Cannot mark a cancelled lecture" });
      if (record.date > today()) return res.status(400).json({ error: "This class hasn't happened yet." });
      if (record.markedByCR && !isClassAdmin(req.membership.role)) return res.status(403).json({ error: "This record was marked by your CR and cannot be changed" });

      const updated = await prisma.attendanceRecord.update({
        where: { id: record.id },
        data:  { status: req.body.status },
      });
      res.json({ record: updated });
    } catch (err) { next(err); }
  }
);

// ─── GET /class/:date — CR sees what is already marked ────────
router.get(
  "/class/:date",
  requireAuth,
  requireSectionRole(["cr", "sr"]),
  [param("date").isISO8601()],
  async (req, res, next) => {
    try {
      if (!validationResult(req).isEmpty()) return res.status(400).json({ error: "date must be YYYY-MM-DD" });
      const records = await prisma.attendanceRecord.findMany({
        where: {
          date: dateOnly(req.params.date),
          subject: { sectionId: req.params.sectionId },
          status: { in: ["attended", "missed"] },
        },
        select: { userId: true, subjectId: true, timetableSlotId: true, extraLectureId: true, status: true, markedByCR: true },
      });
      const extras = await prisma.extraLecture.findMany({ where: { sectionId: req.params.sectionId, date: dateOnly(req.params.date) }, orderBy: [{ startTime: "asc" }, { createdAt: "asc" }], select: { id: true, startTime: true, online: true, batchNumber: true, reason: true, subject: { select: { id: true, name: true } } } });
      res.json({ records, extras });
    } catch (err) { next(err); }
  }
);

// ─── GET /:date — student's day schedule ─────────────────────
router.get(
  "/:date",
  requireAuth,
  requireSectionRole(null),
  [param("date").isISO8601().withMessage("date must be YYYY-MM-DD")],
  async (req, res, next) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) return res.status(400).json({ error: "Validation failed", details: errors.array() });

      const sectionId  = req.params.sectionId;
      const targetDate = dateOnly(req.params.date);

      await syncAttendanceForSection(sectionId, targetDate, targetDate, { userIds: [req.user.id] });

      const records = await prisma.attendanceRecord.findMany({
        where:   { userId: req.user.id, date: targetDate, subject: { sectionId } },
        include: {
          subject:       { select: { id: true, name: true, teacher: true } },
          timetableSlot: { select: { id: true, dayOfWeek: true, slotIndex: true } },
          extraLecture:  { select: { startTime: true, online: true, reason: true } },
          flag:          { select: { status: true, note: true } },
        },
      });
      const slots = new Map((await loadTimetable(sectionId)).on(req.params.date).map((s) => [s.id, s]));
      const START = ["08:30", "09:30", "10:30", "11:30", "12:30", "13:15", "14:15", "15:15", "16:15"];
      const at = (r) => (r.timetableSlot ? START[r.timetableSlot.slotIndex] : r.extraLecture?.startTime) || "99";
      records.sort((a, b) => at(a).localeCompare(at(b)));
      const moved = await prisma.roomChange.findMany({ where: { sectionId, date: targetDate, batchNumber: { in: [0, req.membership.batchNumber] } } });
      const placeOf = (r) => {
        const t = r.timetableSlot && slots.get(r.timetableSlot.id);
        if (!t) return {};
        const own = t.subjectId === r.subjectId ? t : t.labSlots.find((l) => l.subjectId === r.subjectId && l.batchNumber === req.membership.batchNumber);
        return { teacher: own?.teacher || r.subject.teacher || null, room: own?.room || null, roomNow: moved.find((m) => m.timetableSlotId === t.id && m.subjectId === r.subjectId)?.room || null };
      };

      res.json({
        date: req.params.date,
        records: records.map((r) => ({
          id:         r.id,
          subject:    r.subject,
          slotIndex:  r.timetableSlot?.slotIndex ?? null,
          dayOfWeek:  r.timetableSlot?.dayOfWeek ?? null,
          status:     r.status,
          markedByCR: r.markedByCR,
          extra:      r.extraLecture ? { startTime: r.extraLecture.startTime, online: r.extraLecture.online, reason: r.extraLecture.reason } : null,
          flag:       r.flag,
          ...placeOf(r),
        })),
      });
    } catch (err) { next(err); }
  }
);

module.exports = router;
