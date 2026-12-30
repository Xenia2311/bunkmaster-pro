const express = require("express");
const { body, validationResult } = require("express-validator");

const prisma = require("../utils/prisma");
const { requireAuth, requireSectionRole } = require("../middleware/auth");

const router = express.Router({ mergeParams: true });

/** Timetable details that were sent, with empty text stored as nothing */
const details = (b) => Object.fromEntries(["shortName", "teacher", "teacherInitials"].filter((k) => b[k] !== undefined).map((k) => [k, b[k] || null]));

/**
 * GET /sections/:sectionId/subjects
 */
router.get("/", requireAuth, requireSectionRole(null), async (req, res, next) => {
  try {
    const subjects = await prisma.subject.findMany({
      where: { sectionId: req.params.sectionId },
      orderBy: { createdAt: "asc" },
    });
    res.json({ subjects });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /sections/:sectionId/subjects
 * CR/SR only.
 * body: { name, semesterTotal? }
 */
router.post(
  "/",
  requireAuth,
  requireSectionRole(["cr", "sr"]),
  [
    body("name").trim().notEmpty().withMessage("Subject name is required"),
    body("semesterTotal").optional().isInt({ min: 0 }),
    ...["shortName", "teacher", "teacherInitials"].map((k) => body(k).optional({ nullable: true }).isString().trim().isLength({ max: 100 }).withMessage("Keep names under 100 characters.")),
  ],
  async (req, res, next) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ error: "Validation failed", details: errors.array() });
      }

      const { name, semesterTotal } = req.body;

      const subject = await prisma.subject.create({
        data: {
          ...details(req.body),
          sectionId: req.params.sectionId,
          name,
          semesterTotal: semesterTotal ?? null,
          createdById: req.user.id,
        },
      });

      res.status(201).json({ subject });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /sections/:sectionId/subjects/bulk
 * CR/SR only: add a whole list. A subject already here only gets its blanks filled in.
 */
router.post("/bulk", requireAuth, requireSectionRole(["cr", "sr"]), [
  body("subjects").isArray({ min: 1, max: 40 }).withMessage("Add between 1 and 40 subjects."),
  body("subjects.*.name").isString().trim().isLength({ min: 2, max: 100 }).withMessage("Every subject needs a name of 2 to 100 characters."),
  ...["shortName", "teacher", "teacherInitials"].map((k) => body(`subjects.*.${k}`).optional({ nullable: true }).isString().trim().isLength({ max: 100 })),
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });
    const { sectionId } = req.params;
    const have = new Map((await prisma.subject.findMany({ where: { sectionId } })).map((s) => [s.name.toLowerCase(), s]));
    let added = 0, updated = 0;
    const work = [], taken = new Set();
    for (const s of req.body.subjects) {
      const key = s.name.toLowerCase(), old = have.get(key), d = details(s);
      if (taken.has(key)) continue;
      taken.add(key);
      if (!old) { added++; work.push(prisma.subject.create({ data: { sectionId, name: s.name, createdById: req.user.id, ...d } })); continue; }
      const blanks = Object.fromEntries(Object.entries(d).filter(([k, v]) => v && !old[k]));
      if (Object.keys(blanks).length) { updated++; work.push(prisma.subject.update({ where: { id: old.id }, data: blanks })); }
    }
    await prisma.$transaction(work);
    res.status(201).json({ added, updated, subjects: await prisma.subject.findMany({ where: { sectionId }, orderBy: { createdAt: "asc" } }) });
  } catch (err) { next(err); }
});

/**
 * PATCH /sections/:sectionId/subjects/:subjectId
 * CR/SR only: rename or update semesterTotal.
 * body: { name?, semesterTotal? }
 */
router.patch(
  "/:subjectId",
  requireAuth,
  requireSectionRole(["cr", "sr"]),
  [
    body("name").optional().trim().notEmpty(),
    body("semesterTotal").optional({ nullable: true }).isInt({ min: 0 }),
    ...["shortName", "teacher", "teacherInitials"].map((k) => body(k).optional({ nullable: true }).isString().trim().isLength({ max: 100 }).withMessage("Keep names under 100 characters.")),
  ],
  async (req, res, next) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ error: "Validation failed", details: errors.array() });
      }

      const { name, semesterTotal } = req.body;

      const subject = await prisma.subject.findFirst({
        where: { id: req.params.subjectId, sectionId: req.params.sectionId },
      });
      if (!subject) {
        return res.status(404).json({ error: "Subject not found in this section" });
      }

      const updated = await prisma.subject.update({
        where: { id: subject.id },
        data: {
          ...(name !== undefined ? { name } : {}),
          ...(semesterTotal !== undefined ? { semesterTotal } : {}),
          ...details(req.body),
        },
      });

      res.json({ subject: updated });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * DELETE /sections/:sectionId/subjects/:subjectId
 * CR/SR only.
 */
router.delete(
  "/:subjectId",
  requireAuth,
  requireSectionRole(["cr", "sr"]),
  async (req, res, next) => {
    try {
      const subject = await prisma.subject.findFirst({
        where: { id: req.params.subjectId, sectionId: req.params.sectionId },
      });
      if (!subject) {
        return res.status(404).json({ error: "Subject not found in this section" });
      }

      await prisma.$transaction([
        prisma.cancellation.deleteMany({ where: { subjectId: subject.id } }),
        prisma.timetableLabSlot.updateMany({ where: { subjectId: subject.id }, data: { subjectId: null, isLabPair: false } }),
        prisma.timetableSlot.updateMany({ where: { subjectId: subject.id }, data: { subjectId: null } }),
        prisma.subject.delete({ where: { id: subject.id } }),
      ]);

      res.json({ success: true });
    } catch (err) {
      next(err);
    }
  }
);

module.exports = router;
