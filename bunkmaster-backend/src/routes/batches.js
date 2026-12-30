const express = require("express");
const { body, validationResult } = require("express-validator");
const prisma = require("../utils/prisma");
const { requireAuth, requireSectionRole } = require("../middleware/auth");
const { batchForRoll } = require("../utils/batchRanges");

const router = express.Router({ mergeParams: true });

router.get("/", requireAuth, requireSectionRole(["cr", "sr"]), async (req, res, next) => {
  try {
    const s = await prisma.section.findUnique({ where: { id: req.params.sectionId }, select: { batchRanges: true } });
    res.json({ ranges: s.batchRanges || [] });
  } catch (err) { next(err); }
});

/**
 * PUT /sections/:sectionId/batches
 * body: { ranges: [{ from, to, batch }] }. Sorts everyone with a roll number, and is
 * remembered for people whose roll number is added later.
 */
router.put("/", requireAuth, requireSectionRole(["cr", "sr"]), [
  body("ranges").isArray({ min: 1, max: 8 }).withMessage("Add at least one range."),
  body("ranges.*.from").isInt({ min: 1, max: 100000 }).withMessage("Roll numbers must be whole numbers.").toInt(),
  body("ranges.*.to").isInt({ min: 1, max: 100000 }).withMessage("Roll numbers must be whole numbers.").toInt(),
  body("ranges.*.batch").isInt({ min: 1, max: 4 }).withMessage("Batches are 1 to 4.").toInt(),
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });
    const ranges = req.body.ranges.map(({ from, to, batch }) => ({ from, to, batch })).sort((a, b) => a.from - b.from);
    if (ranges.some((r) => r.from > r.to)) return res.status(400).json({ error: "Each range must start at the lower roll number." });
    if (ranges.some((r, i) => i && r.from <= ranges[i - 1].to)) return res.status(400).json({ error: "Two ranges overlap. Each roll number can only be in one batch." });

    const { sectionId } = req.params;
    const members = await prisma.sectionMembership.findMany({ where: { sectionId }, include: { user: { select: { name: true } } } });
    const groups = new Map(), left = [];
    for (const m of members) {
      const batch = batchForRoll(ranges, m.rollNumber);
      if (!batch) { left.push({ userId: m.userId, name: m.user.name, rollNumber: m.rollNumber }); continue; }
      if (batch !== m.batchNumber) groups.set(batch, [...(groups.get(batch) || []), m.id]);
    }
    await prisma.$transaction([
      prisma.section.update({ where: { id: sectionId }, data: { batchRanges: ranges }, select: { id: true } }),
      ...[...groups].map(([batchNumber, ids]) => prisma.sectionMembership.updateMany({ where: { id: { in: ids } }, data: { batchNumber } })),
    ]);
    res.json({ ranges, moved: [...groups.values()].reduce((n, g) => n + g.length, 0), notCovered: left });
  } catch (err) { next(err); }
});
module.exports = router;
