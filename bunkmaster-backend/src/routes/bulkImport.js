const express = require("express");
const bcrypt = require("bcryptjs");
const { body, validationResult } = require("express-validator");
const prisma = require("../utils/prisma");
const { requireAuth, requireSectionRole, classOnly } = require("../middleware/auth");

const { batchForRoll } = require("../utils/batchRanges");
const { tempPassword } = require("../utils/tempPassword");

const router = express.Router({ mergeParams: true });
const SALT_ROUNDS = 10;

/**
 * POST /sections/:sectionId/bulk-import
 * CR/SR only: pre-register classmates and add them to the section.
 * body: {
 *   members: [{ name, email, rollNumber? }],
 *   batchNumber?: 1-4 (default batch for all, individual batches not yet supported here)
 * }
 * New accounts get a random temporary password, returned once in this response
 * so the class rep can pass it on. It must be changed at first login.
 */
router.post(
  "/",
  requireAuth,
  requireSectionRole(["cr", "sr"]), classOnly,
  [
    body("members").isArray({ min: 1, max: 200 }),
    body("members.*.name").trim().notEmpty(),
    body("members.*.email").isEmail().normalizeEmail(),
    body("members.*.rollNumber").optional({ nullable: true }).isInt({ min: 1 }),
    body("batchNumber").optional().isInt({ min: 1, max: 4 }),
  ],
  async (req, res, next) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ error: "Validation failed", details: errors.array() });
      }

      const { members, batchNumber = 1 } = req.body;
      const sectionId = req.params.sectionId;
      const { batchRanges } = await prisma.section.findUnique({ where: { id: sectionId }, select: { batchRanges: true } });

      const results = { created: [], addedToSection: [], alreadyMember: [], failed: [] };

      for (const entry of members) {
        const email      = entry.email.toLowerCase().trim();
        const name       = entry.name.trim();
        const rollNumber = entry.rollNumber ? Number(entry.rollNumber) : null;

        try {
          let user  = await prisma.user.findUnique({ where: { email } });
          let isNew = false;
          let password = null;

          if (!user) {
            const passwordHash = await bcrypt.hash((password = tempPassword()), SALT_ROUNDS);
            user  = await prisma.user.create({ data: { email, name, passwordHash, mustChangePassword: true } });
            isNew = true;
          }

          const existing = await prisma.sectionMembership.findUnique({
            where: { userId_sectionId: { userId: user.id, sectionId } },
          });

          if (existing) {
            // Update roll number if provided and not already set
            if (rollNumber && !existing.rollNumber) {
              await prisma.sectionMembership.update({
                where: { userId_sectionId: { userId: user.id, sectionId } },
                data: { rollNumber, batchNumber: batchForRoll(batchRanges, rollNumber) ?? existing.batchNumber },
              });
            }
            results.alreadyMember.push({ name, email });
            continue;
          }

          await prisma.sectionMembership.create({
            data: {
              userId:      user.id,
              sectionId,
              role:        "student",
              batchNumber: batchForRoll(batchRanges, rollNumber) ?? Number(batchNumber),
              rollNumber,
            },
          });

          isNew
            ? results.created.push({ name, email, rollNumber, temporaryPassword: password })
            : results.addedToSection.push({ name, email, rollNumber });

        } catch (e) {
          console.error("Import failed for one member:", e.message);
          results.failed.push({ name, email, reason: "Could not be saved. Check the email and try again." });
        }
      }

      res.status(201).json({
        summary: {
          total:          members.length,
          created:        results.created.length,
          addedToSection: results.addedToSection.length,
          alreadyMember:  results.alreadyMember.length,
          failed:         results.failed.length,
        },
        details: results,
      });
    } catch (err) {
      next(err);
    }
  }
);

module.exports = router;
