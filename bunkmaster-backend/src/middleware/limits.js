const rateLimit = require("express-rate-limit");

const off = () => process.env.RATE_LIMIT_DISABLED === "1";
const message = (text) => ({ error: text });

// A whole college can share one IP address, so the strict limit is per
// account + address, with a looser one per address.
const loginPerAccount = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 10, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => `${req.ip}|${String(req.body?.email || "").toLowerCase().slice(0, 200)}`,
  skip: off, message: message("Too many attempts for this account. Wait 15 minutes and try again."),
});
const loginPerAddress = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 300, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false,
  skip: off, message: message("Too many attempts from this network. Wait 15 minutes and try again."),
});
const uploads = rateLimit({
  windowMs: 60 * 60 * 1000, limit: 40, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || req.ip,
  skip: off, message: message("Upload limit reached. Try again in an hour."),
});
const joins = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 15, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || req.ip,
  skip: off, message: message("Too many wrong join codes. Wait 15 minutes and try again."),
});
const resets = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false,
  skip: off, message: message("Too many attempts from this network. Wait 15 minutes and try again."),
});
module.exports = { loginPerAccount, loginPerAddress, uploads, joins, resets };
