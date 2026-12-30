const express = require("express");
const { body, validationResult } = require("express-validator");

const prisma = require("../utils/prisma");
const { requireAuth, requireSectionRole } = require("../middleware/auth");
const { generateJoinCode } = require("../utils/joinCode");
const { sectionDisplayName } = require("../utils/sectionName");
const { joins } = require("../middleware/limits");
const { today, dateOnly } = require("../utils/attendanceSync");
const { batchForRoll } = require("../utils/batchRanges");
const { giveOneTimePassword } = require("./passwordReset");

const router = express.Router();

const VALID_BRANCHES = ["CST", "CS", "IT", "AI", "DS", "ENC", "ECE", "EEE", "ME", "CE", "OTHER"];
const VALID_YEARS    = ["First", "Second", "Third", "Fourth"];

/** Safe section shape for API responses */
function formatSection(s) {
  return {
    id:                s.id,
    branch:            s.branch,
    year:              s.year,
    division:          s.division,
    name:              sectionDisplayName(s),
    joinCode:          s.joinCode,
    institutionName:   s.institutionName,
    semesterStartDate: s.semesterStartDate,
    semester:          s.semester,
    archived:          Boolean(s.archivedAt),
    semesterEndDate:   s.semesterEndDate,
  };
}

/**
 * POST /sections
 * Create a new section. Creator becomes CR.
 * body: { branch, year, division?, institutionName? }
 */
router.post(
  "/",
  requireAuth,
  [
    body("branch").isIn(VALID_BRANCHES).withMessage(`branch must be one of: ${VALID_BRANCHES.join(", ")}`),
    body("year").isIn(VALID_YEARS).withMessage(`year must be one of: ${VALID_YEARS.join(", ")}`),
    body("division").optional({ values: "falsy" }).trim().isLength({ max: 10 }),
    body("institutionName").optional().trim().isLength({ max: 120 }),
  ],
  async (req, res, next) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ error: "Validation failed", details: errors.array() });
      }

      const { branch, year } = req.body;
      const institutionName = req.body.institutionName || null;
      const division = req.body.division ? req.body.division.toUpperCase() : null;

      // One class per college + branch + year + division
      const duplicate = await prisma.section.findFirst({
        where: {
          branch, year, division, archivedAt: null,
          institutionName: institutionName ? { equals: institutionName, mode: "insensitive" } : null,
        },
      });
      if (duplicate) {
        return res.status(409).json({
          error: `A class for ${sectionDisplayName({ branch, year, division })} already exists at this college. Join it with its code, or add a division such as B.`,
        });
      }

      // Generate unique join code
      let joinCode;
      for (let attempt = 0; attempt < 5; attempt++) {
        const candidate = generateJoinCode();
        const exists = await prisma.section.findUnique({ where: { joinCode: candidate } });
        if (!exists) { joinCode = candidate; break; }
      }
      if (!joinCode) {
        return res.status(500).json({ error: "Could not generate a unique join code, please retry" });
      }

      const section = await prisma.$transaction(async (tx) => {
        const newSection = await tx.section.create({
          data: { branch, year, division, institutionName, joinCode },
        });

        await tx.sectionMembership.create({
          data: { userId: req.user.id, sectionId: newSection.id, role: "cr", batchNumber: 1 },
        });

        // Seed empty 5×9 timetable
        const slots = [];
        for (let day = 0; day < 5; day++) {
          for (let slot = 0; slot < 9; slot++) {
            slots.push({ sectionId: newSection.id, dayOfWeek: day, slotIndex: slot, isBreak: slot === 4 });
          }
        }
        await tx.timetableSlot.createMany({ data: slots });

        return newSection;
      });

      res.status(201).json({ section: formatSection(section), role: "cr" });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /sections/join
 * Join via join code.
 * body: { joinCode, batchNumber? }
 */
router.post(
  "/join",
  requireAuth,
  joins,
  [
    body("joinCode").trim().notEmpty().withMessage("Join code is required"),
    body("batchNumber").optional().isInt({ min: 1, max: 4 }),
  ],
  async (req, res, next) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ error: "Validation failed", details: errors.array() });
      }

      const { joinCode, batchNumber } = req.body;

      const section = await prisma.section.findUnique({
        where: { joinCode: joinCode.toUpperCase() },
      });
      if (!section) {
        return res.status(404).json({ error: "No class found with that join code" });
      }

      const existing = await prisma.sectionMembership.findUnique({
        where: { userId_sectionId: { userId: req.user.id, sectionId: section.id } },
      });
      if (existing) {
        return res.status(409).json({ error: "You are already a member of this class" });
      }

      const membership = await prisma.sectionMembership.create({
        data: {
          userId:      req.user.id,
          sectionId:   section.id,
          role:        "student",
          batchNumber: batchNumber || 1,
        },
      });

      res.status(201).json({
        section:     formatSection(section),
        role:        membership.role,
        batchNumber: membership.batchNumber,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /sections/:sectionId
 * Section details + subjects + members.
 */
router.get("/:sectionId", requireAuth, requireSectionRole(null), async (req, res, next) => {
  try {
    const section = await prisma.section.findUnique({
      where: { id: req.params.sectionId },
      include: {
        subjects:    { orderBy: { createdAt: "asc" } },
        memberships: { include: { user: { select: { id: true, name: true, email: true } } } ,
        orderBy: [
       { rollNumber: { sort: "asc", nulls: "last" } },
       { user: { name: "asc" } },
       ],
      },
    },
    });
    if (!section) return res.status(404).json({ error: "Section not found" });

    res.json({
      section: formatSection(section),
      subjects: section.subjects,
      members: section.memberships.map((m) => ({
        userId:      m.userId,
        name:        m.user.name,
        email:       m.user.email,
        role:        m.role,
        batchNumber: m.batchNumber,
        rollNumber:  m.rollNumber ?? null,
      })),
      yourRole:        req.membership.role,
      yourBatchNumber: req.membership.batchNumber,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * PATCH /sections/:sectionId
 * CR/SR only: update institutionName or semesterStartDate.
 * Cannot change branch or year (that would break the uniqueness model).
 */
router.patch(
  "/:sectionId",
  requireAuth,
  requireSectionRole(["cr", "sr"]),
  [
    body("semesterStartDate").optional().isISO8601(),
    body("institutionName").optional().trim(),
  ],
  async (req, res, next) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ error: "Validation failed", details: errors.array() });
      }

      const { semesterStartDate, institutionName } = req.body;

      const updated = await prisma.section.update({
        where: { id: req.params.sectionId },
        data: {
          ...(semesterStartDate !== undefined ? { semesterStartDate: dateOnly(semesterStartDate) } : {}),
          ...(institutionName   !== undefined ? { institutionName }                                : {}),
        },
      });

      res.json({ section: formatSection(updated) });
    } catch (err) {
      next(err);
    }
  }
);

/** True when nobody else in the class has the CR role */
async function isLastRep(sectionId, userId) {
  const others = await prisma.sectionMembership.count({ where: { sectionId, role: "cr", userId: { not: userId } } });
  return others === 0;
}

/**
 * PATCH /sections/:sectionId/me
 * Any member: change your own lab batch or attendance target. Role and roll number stay with the CR.
 */
router.patch(
  "/:sectionId/me",
  requireAuth,
  requireSectionRole(null),
  [
    body("batchNumber").optional().isInt({ min: 1, max: 4 }).withMessage("Batch must be 1 to 4.").toInt(),
    body("targetPercent").optional().isInt({ min: 0, max: 100 }).withMessage("Target must be between 0 and 100.").toInt(),
  ],
  async (req, res, next) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });
      const { batchNumber, targetPercent } = req.body;
      const updated = await prisma.sectionMembership.update({
        where: { id: req.membership.id },
        data: { ...(batchNumber !== undefined ? { batchNumber } : {}), ...(targetPercent !== undefined ? { targetPercent } : {}) },
      });
      res.json({ batchNumber: updated.batchNumber, targetPercent: updated.targetPercent });
    } catch (err) { next(err); }
  }
);

/**
 * POST /sections/:sectionId/members/:userId/reset-password
 * CR/SR: a one-time password for a classmate who is locked out.
 */
router.post("/:sectionId/members/:userId/reset-password", requireAuth, requireSectionRole(["cr", "sr"]), giveOneTimePassword);

/**
 * DELETE /sections/:sectionId/members/:userId
 * Leave a class yourself, or (CR/SR) remove someone. Marked attendance is kept.
 */
router.delete("/:sectionId/members/:userId", requireAuth, requireSectionRole(null), async (req, res, next) => {
  try {
    const { sectionId, userId } = req.params;
    const self = userId === req.user.id;
    if (!self && !["cr", "sr"].includes(req.membership.role)) {
      return res.status(403).json({ error: "Only a CR or SR can remove someone." });
    }
    const target = await prisma.sectionMembership.findUnique({ where: { userId_sectionId: { userId, sectionId } } });
    if (!target) return res.status(404).json({ error: "Member not found in this class" });
    if (target.role === "cr" && (await isLastRep(sectionId, userId))) {
      return res.status(400).json({ error: "This is the only class rep. Make someone else CR first." });
    }
    await prisma.$transaction([
      prisma.attendanceRecord.deleteMany({
        where: { userId, subject: { sectionId }, status: "not_yet_occurred", date: { gte: today() } },
      }),
      prisma.sectionMembership.delete({ where: { id: target.id } }),
    ]);
    res.json({ success: true });
  } catch (err) { next(err); }
});

/**
 * PATCH /sections/:sectionId/members/:userId
 * CR/SR only: update a member's role or batch.
 */
router.patch(
  "/:sectionId/members/:userId",
  requireAuth,
  requireSectionRole(["cr", "sr"]),
  [
    body("role").optional().isIn(["student", "cr", "sr"]),
    body("batchNumber").optional().isInt({ min: 1, max: 4 }),
    body("rollNumber").optional({ nullable: true }).isInt({ min: 1 }),
  ],
  async (req, res, next) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ error: "Validation failed", details: errors.array() });
      }

      const { role, rollNumber } = req.body;
      let { batchNumber } = req.body;
      const { sectionId, userId } = req.params;
      if (rollNumber && batchNumber === undefined) {
        const s = await prisma.section.findUnique({ where: { id: sectionId }, select: { batchRanges: true } });
        batchNumber = batchForRoll(s?.batchRanges, rollNumber);
      }

      const membership = await prisma.sectionMembership.findUnique({
        where: { userId_sectionId: { userId, sectionId } },
      });
      if (!membership) return res.status(404).json({ error: "Member not found in this class" });

      if (role !== undefined && role !== "cr" && membership.role === "cr" && (await isLastRep(sectionId, userId))) {
        return res.status(400).json({ error: "This is the only class rep. Make someone else CR first." });
      }

      const updated = await prisma.sectionMembership.update({
        where: { userId_sectionId: { userId, sectionId } },
        data: {
          ...(role        !== undefined ? { role }        : {}),
          ...(batchNumber !== undefined ? { batchNumber } : {}),
          ...(rollNumber  !== undefined ? { rollNumber }  : {}),
        },
      });

      res.json({ userId: updated.userId, 
                 role: updated.role, 
                 batchNumber: updated.batchNumber, 
                 rollNumber: updated.rollNumber, 
                });
    } catch (err) {
      next(err);
    }
  }
);

module.exports = router;
