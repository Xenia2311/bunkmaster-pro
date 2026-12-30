const express = require("express");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { body, validationResult } = require("express-validator");
const prisma = require("../utils/prisma");
const mail = require("../utils/mail");
const { tempPassword } = require("../utils/tempPassword");
const { resets } = require("../middleware/limits");

const router = express.Router();
const MINUTES = 30, MAX_PER_HOUR = 3;
const hash = (t) => crypto.createHash("sha256").update(t).digest("hex");

/** GET /auth/reset-available: does this server have email set up? */
router.get("/reset-available", (req, res) => res.json({ available: mail.enabled() }));

/**
 * POST /auth/forgot-password { email }
 * Always gives the same answer, so nobody can find out who has an account.
 */
router.post("/forgot-password", resets, [body("email").isEmail().withMessage("Type the email you registered with.").normalizeEmail()], (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });
  if (!mail.enabled()) return res.status(503).json({ error: "Reset emails aren't set up yet. Ask your CR for a one-time password." });
  res.json({ sent: true });
  sendLink(req.body.email).catch((e) => console.error("Reset email failed:", e.message));
});

// Counted in memory too: requests that arrive together would all pass the database check
const sent = new Map();
async function sendLink(email) {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) return;
  const times = (sent.get(user.id) || []).filter((t) => t > Date.now() - 3600000);
  if (times.length >= MAX_PER_HOUR) return;
  if (sent.size > 5000) sent.clear();
  sent.set(user.id, [...times, Date.now()]);
  await prisma.passwordReset.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 86400000) } } });
  const recent = await prisma.passwordReset.count({ where: { userId: user.id, createdAt: { gt: new Date(Date.now() - 3600000) } } });
  if (recent >= MAX_PER_HOUR) return;
  const token = crypto.randomBytes(32).toString("base64url");
  await prisma.passwordReset.create({ data: { userId: user.id, tokenHash: hash(token), expiresAt: new Date(Date.now() + MINUTES * 60000) } });
  // After "#", so the secret never reaches server logs
  await mail.sendMail({
    to: user.email, name: user.name, subject: "Reset your BunkMaster password",
    lines: [`Hi ${user.name.split(" ")[0]},`, `Use this link to choose a new password. It works once, for the next ${MINUTES} minutes.`, "If you didn't ask for this, ignore this email. Your password stays the same."],
    button: { label: "Choose a new password", url: `${mail.appUrl()}/reset-password#${token}` },
  });
}

/** POST /auth/reset-password { token, password } */
router.post("/reset-password", resets, [
  body("token").isString().isLength({ min: 20, max: 100 }).withMessage("This link isn't complete. Open it again from the email."),
  body("password").isLength({ min: 8 }).withMessage("Use at least 8 characters."),
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });
    const row = await prisma.passwordReset.findUnique({ where: { tokenHash: hash(req.body.token) } });
    const passwordHash = await bcrypt.hash(req.body.password, 10);
    const used = row && row.expiresAt > new Date() ? await prisma.passwordReset.deleteMany({ where: { id: row.id } }) : { count: 0 };
    if (used.count !== 1) return res.status(400).json({ error: "This link has expired or was already used. Ask for a new one." });
    await prisma.$transaction([
      prisma.user.update({ where: { id: row.userId }, data: { passwordHash, mustChangePassword: false, passwordChangedAt: new Date() } }),
      prisma.passwordReset.deleteMany({ where: { userId: row.userId } }),
    ]);
    res.json({ success: true });
  } catch (err) { next(err); }
});

/**
 * A class rep hands a one-time password to a classmate who is locked out.
 * Not for other reps, so nobody can take over an account with more rights.
 */
async function giveOneTimePassword(req, res, next) {
  try {
    const { sectionId, userId } = req.params;
    const member = await prisma.sectionMembership.findUnique({ where: { userId_sectionId: { userId, sectionId } }, include: { user: true } });
    if (!member) return res.status(404).json({ error: "Member not found in this class" });
    if (userId === req.user.id) return res.status(400).json({ error: "Change your own password from the Password page." });
    const rep = await prisma.sectionMembership.count({ where: { userId, role: { in: ["cr", "sr"] }, section: { archivedAt: null } } });
    if (rep) return res.status(403).json({ error: "Class reps have to use \"Forgot password\" on the login page." });
    const password = tempPassword();
    await prisma.$transaction([
      prisma.user.update({ where: { id: userId }, data: { passwordHash: await bcrypt.hash(password, 10), mustChangePassword: true, passwordChangedAt: new Date() } }),
      prisma.passwordReset.deleteMany({ where: { userId } }),
    ]);
    if (mail.enabled()) {
      mail.sendMail({ to: member.user.email, name: member.user.name, subject: "Your BunkMaster password was reset", lines: [`Hi ${member.user.name.split(" ")[0]},`, `${req.user.name}, your class rep, reset your password and has a one-time password for you.`, "If you didn't ask for this, use \"Forgot password\" on the login page to take your account back."] })
        .catch((e) => console.error("Reset notice failed:", e.message));
    }
    res.json({ name: member.user.name, temporaryPassword: password });
  } catch (err) { next(err); }
}
module.exports = router;
module.exports.giveOneTimePassword = giveOneTimePassword;
