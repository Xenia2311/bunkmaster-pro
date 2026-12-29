const express = require("express");
const bcrypt = require("bcryptjs");
const { body, validationResult } = require("express-validator");
const prisma = require("../utils/prisma");
const { requireAuth } = require("../middleware/auth");
const { signToken } = require("../utils/jwt");
const { loginPerAddress } = require("../middleware/limits");

const router = express.Router();
const SALT_ROUNDS = 10;

/**
 * POST /auth/change-password
 * body: { currentPassword, newPassword }
 */
router.post(
  "/change-password",
  loginPerAddress,
  requireAuth,
  [
    body("currentPassword").notEmpty().withMessage("Current password is required"),
    body("newPassword").isLength({ min: 8 }).withMessage("New password must be at least 8 characters"),
  ],
  async (req, res, next) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ error: "Validation failed", details: errors.array() });
      }

      const { currentPassword, newPassword } = req.body;

      const user = await prisma.user.findUnique({ where: { id: req.user.id } });
      const match = await bcrypt.compare(currentPassword, user.passwordHash);
      if (!match) {
        return res.status(400).json({ error: "Current password is incorrect" });
      }

      if (currentPassword === newPassword) {
        return res.status(400).json({ error: "Choose a password you haven't used here." });
      }

      const passwordHash = await bcrypt.hash(newPassword, SALT_ROUNDS);
      await prisma.user.update({ where: { id: user.id }, data: { passwordHash, mustChangePassword: false, passwordChangedAt: new Date() } });

      // Other devices are signed out; this one continues with a fresh token
      res.json({ success: true, message: "Password updated successfully", token: signToken(user.id) });
    } catch (err) {
      next(err);
    }
  }
);

module.exports = router;
