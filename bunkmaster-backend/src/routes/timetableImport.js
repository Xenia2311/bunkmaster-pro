/**
 * Upload a photo or PDF of the timetable, check what was read, then save it.
 * Nothing changes until a class rep confirms.
 */
const express = require("express");
const crypto = require("crypto");
const multer = require("multer");
const { body, validationResult } = require("express-validator");
const prisma = require("../utils/prisma");
const { requireAuth, requireSectionRole } = require("../middleware/auth");
const { uploads } = require("../middleware/limits");
const { detectType } = require("../prep/fileType");
const { readTimetableUpload } = require("../prep/processor");
const { nameScore } = require("../prep/split");
const { dateOnly, today } = require("../utils/attendanceSync");
const { beginTimetable } = require("../utils/timetableOn");
const { resync } = require("./timetable");

const router = express.Router({ mergeParams: true });
router.use(requireAuth, requireSectionRole(["cr", "sr"]));
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 1 } });

// Reading takes from seconds to a couple of minutes, so the page asks again until it's done
const jobs = new Map();
const HOUR = 3600000;

router.post("/", uploads, (req, res, next) => upload.single("file")(req, res, (e) => (e ? res.status(e.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({ error: e.code === "LIMIT_FILE_SIZE" ? "That file is over 15 MB. Take a smaller photo or crop it." : "Choose one file." }) : next())), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: "Choose a photo or PDF of your timetable." });
    const type = await detectType(req.file.buffer, req.file.originalname);
    if (!["image", "pdf"].includes(type)) return res.status(415).json({ error: "Upload the timetable as a photo (JPG, PNG) or a PDF." });
    for (const [k, j] of jobs) if (Date.now() - j.at > HOUR || j.key === `${req.user.id}|${req.params.sectionId}`) jobs.delete(k);
    const id = crypto.randomUUID(), job = { at: Date.now(), key: `${req.user.id}|${req.params.sectionId}`, status: "reading" };
    jobs.set(id, job);
    res.status(202).json({ id });
    const out = await readTimetableUpload(req.file.buffer, type);
    const good = out.ok ? out.result.tables.filter((t) => t.ok) : [];
    if (!good.length) Object.assign(job, { status: "failed", error: out.ok ? out.result.tables[0]?.reason : out.error });
    else Object.assign(job, { status: "ready", tables: good });
  } catch (err) { if (!res.headersSent) next(err); else console.error("Timetable upload:", err); }
});

router.get("/:jobId", async (req, res, next) => {
  try {
    const job = jobs.get(req.params.jobId);
    if (!job || job.key !== `${req.user.id}|${req.params.sectionId}`) return res.status(404).json({ error: "That upload is gone, probably because the server restarted. Upload the timetable again." });
    if (job.status !== "ready") return res.json({ status: job.status, error: job.error });
    // Point each short name at a subject the class already has, where there is one
    const have = await prisma.subject.findMany({ where: { sectionId: req.params.sectionId } });
    const lab = (n) => /\b(lab|laboratory|practical)\b/i.test(n);
    const find = (s, wantLab) => {
      const pool = have.filter((h) => lab(h.name) === wantLab), full = `${s.name || s.short}${wantLab ? " Lab" : ""}`;
      return pool.find((h) => h.shortName && h.shortName.toUpperCase() === `${s.short}${wantLab ? " LAB" : ""}`.toUpperCase())
        || pool.map((h) => ({ h, n: Math.max(nameScore(full, h.name), nameScore(`${s.short}${wantLab ? " Lab" : ""}`, h.name)) })).filter((x) => x.n >= 0.8).sort((a, b) => b.n - a.n)[0]?.h || null;
    };
    res.json({ status: "ready", tables: job.tables.map((t) => ({ ...t, subjects: t.subjects.flatMap((s) => [
      ...(s.used ? [{ key: s.short, short: s.short, lab: false, name: s.name || s.short, teacher: s.teacher || s.teacherInitials || "", teacherInitials: s.teacherInitials, subjectId: find(s, false)?.id || null, unsure: !s.name }] : []),
      ...(s.usedLab ? [{ key: `${s.short}|lab`, short: `${s.short} Lab`, lab: true, name: `${s.name || s.short} Lab`, teacher: "", teacherInitials: null, subjectId: find(s, true)?.id || null, unsure: !s.name }] : []),
    ]) })) });
  } catch (err) { next(err); }
});

/**
 * POST /apply
 * body: { subjects: [{ key, subjectId?, name, shortName, teacher, teacherInitials }],
 *         entries: [{ day, slotIndex, hours, batch: null|1-4, key, teacher, room, lab }] }
 * Replaces the whole weekly timetable. Attendance already marked is kept.
 */
router.post("/apply", [
  body("from").optional({ values: "falsy" }).isISO8601().withMessage("Choose the day this timetable starts."),
  body("subjects").isArray({ min: 1, max: 60 }).withMessage("There are no subjects to save."),
  body("subjects.*.key").isString().isLength({ min: 1, max: 60 }),
  body("subjects.*.subjectId").optional({ nullable: true }).isString(),
  body("subjects.*.name").isString().trim().isLength({ min: 2, max: 100 }).withMessage("Every subject needs a name of 2 to 100 characters."),
  ...["shortName", "teacher", "teacherInitials"].map((k) => body(`subjects.*.${k}`).optional({ nullable: true }).isString().trim().isLength({ max: 100 })),
  body("entries").isArray({ min: 1, max: 300 }).withMessage("There are no classes to save."),
  body("entries.*.day").isInt({ min: 0, max: 4 }).toInt(),
  body("entries.*.slotIndex").isInt({ min: 0, max: 8 }).toInt(),
  body("entries.*.hours").isInt({ min: 1, max: 2 }).toInt(),
  body("entries.*.batch").optional({ nullable: true }).isInt({ min: 1, max: 4 }).toInt(),
  body("entries.*.key").isString(),
  body("entries.*.lab").optional().isBoolean().toBoolean(),
  ...["teacher", "room"].map((k) => body(`entries.*.${k}`).optional({ nullable: true }).isString().trim().isLength({ max: 100 })),
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg === "Invalid value" ? "Something in the list isn't filled in properly." : errors.array()[0].msg });
    const { sectionId } = req.params, { subjects, entries } = req.body;
    const keys = new Set(subjects.map((s) => s.key));
    if (entries.some((e) => !keys.has(e.key))) return res.status(400).json({ error: "Choose a subject for every class." });
    const TIME = ["08:30", "09:30", "10:30", "11:30", "break", "13:15", "14:15", "15:15", "16:15"], DAY = ["Mon", "Tue", "Wed", "Thu", "Fri"];
    // Two things at once for the same people can't be right
    const lecture = new Map(), labs = new Map();
    for (const e of entries) {
      const hours = e.hours === 2 && e.slotIndex < 8 ? 2 : 1;
      for (let h = 0; h < hours; h++) if (e.slotIndex + h === 4) return res.status(400).json({ error: `${DAY[e.day]} ${TIME[e.slotIndex]}: a class can't run through the break.` });
      if (e.lab || e.batch) {
        for (const b of e.batch ? [e.batch] : [1, 2, 3, 4]) for (let h = 0; h < hours; h++) {
          const k = `${e.day}-${e.slotIndex + h}-${b}`;
          if (labs.has(k)) return res.status(400).json({ error: `${DAY[e.day]} ${TIME[e.slotIndex + h]}: batch ${b} has two labs at once. Remove one.` });
          labs.set(k, { ...e, pair: hours === 2 && h === 0 });
        }
      } else for (let h = 0; h < hours; h++) {
        const k = `${e.day}-${e.slotIndex + h}`;
        if (lecture.has(k)) return res.status(400).json({ error: `${DAY[e.day]} ${TIME[e.slotIndex + h]}: there are two lectures at once. Remove one.` });
        lecture.set(k, e);
      }
    }
    const have = await prisma.subject.findMany({ where: { sectionId } }), byId = new Map(have.map((s) => [s.id, s])), byName = new Map(have.map((s) => [s.name.toLowerCase(), s]));
    if (subjects.some((s) => s.subjectId && !byId.has(s.subjectId))) return res.status(400).json({ error: "One of those subjects was deleted. Reload and try again." });

    const result = await prisma.$transaction(async (tx) => {
      const from = await beginTimetable(tx, sectionId, req.body.from ? dateOnly(req.body.from) : today());
      const ids = new Map(); let added = 0;
      for (const s of subjects) {
        if (!entries.some((e) => e.key === s.key)) continue;
        const extra = { shortName: s.shortName || null, teacher: s.teacher || null, teacherInitials: s.teacherInitials || null };
        const old = s.subjectId ? byId.get(s.subjectId) : byName.get(s.name.toLowerCase());
        if (old) { await tx.subject.update({ where: { id: old.id }, data: Object.fromEntries(Object.entries(extra).filter(([, v]) => v)) }); ids.set(s.key, old.id); } else {
          const made = await tx.subject.create({ data: { sectionId, name: s.name, createdById: req.user.id, ...extra } });
          byName.set(s.name.toLowerCase(), made); ids.set(s.key, made.id); added++;
        }
      }
      const main = new Map(subjects.map((s) => [s.key, s.teacher || null]));
      const slots = await tx.timetableSlot.findMany({ where: { sectionId, isBreak: false } });
      await tx.timetableLabSlot.deleteMany({ where: { timetableSlot: { sectionId } } });
      const labRows = [];
      for (const slot of slots) {
        const e = lecture.get(`${slot.dayOfWeek}-${slot.slotIndex}`);
        await tx.timetableSlot.update({ where: { id: slot.id }, data: { subjectId: e ? ids.get(e.key) : null, teacher: e?.teacher && e.teacher !== main.get(e.key) ? e.teacher : null, room: e?.room || null } });
        for (let b = 1; b <= 4; b++) { const l = labs.get(`${slot.dayOfWeek}-${slot.slotIndex}-${b}`); if (l) labRows.push({ timetableSlotId: slot.id, batchNumber: b, subjectId: ids.get(l.key), isLabPair: l.pair, teacher: l.teacher || null, room: l.room || null }); }
      }
      if (labRows.length) await tx.timetableLabSlot.createMany({ data: labRows });
      return { from, added, lectures: lecture.size, labs: entries.filter((e) => e.lab || e.batch).length };
    }, { timeout: 60000, maxWait: 15000 });
    await resync(sectionId, result.from);
    res.json(result);
  } catch (err) { next(err); }
});
module.exports = router;
