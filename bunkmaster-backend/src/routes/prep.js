const crypto = require("crypto");
const express = require("express");
const multer = require("multer");
const { body, query, validationResult } = require("express-validator");

const prisma = require("../utils/prisma");
const { requireAuth, requireSectionRole, isClassAdmin } = require("../middleware/auth");
const { uploads } = require("../middleware/limits");
const { detectType, mimeFor } = require("../prep/fileType");
const { enqueue } = require("../prep/processor");
const { analyse } = require("../prep/analysis");
const { saveBytes, loadBytes, EMPTY } = require("../prep/store");
const { parseSyllabus } = require("../prep/passages");
const { cutPages } = require("../prep/cutPages");
const { plan } = require("../prep/plan");
const { today, dateOnly } = require("../utils/attendanceSync");
const ai = require("../prep/guide");

const router = express.Router({ mergeParams: true });
const MAX_MB = Number(process.env.MAX_UPLOAD_MB || 25);
const CLASS_QUOTA_MB = Number(process.env.CLASS_STORAGE_MB || 200), PERSONAL_QUOTA_MB = Number(process.env.PERSONAL_STORAGE_MB || 40);
const AI_DAILY_LIMIT = Number(process.env.AI_DAILY_LIMIT || 15);
const KINDS = ["pyq", "notes", "book", "syllabus"];
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_MB * 1024 * 1024, files: 1, fields: 10 }, defParamCharset: "utf8" });

const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);
const invalid = (req, res) => {
  const errors = validationResult(req);
  if (errors.isEmpty()) return false;
  res.status(400).json({ error: errors.array()[0].msg, details: errors.array() });
  return true;
};

router.use(requireAuth, requireSectionRole(null));

/** Documents this person may see: shared with the class, or their own */
const visible = (req) => ({ sectionId: req.params.sectionId, OR: [{ visibility: "section" }, { uploadedById: req.user.id }] });
const mayEdit = (req, doc) => doc.uploadedById === req.user.id || (doc.visibility === "section" && isClassAdmin(req.membership.role));

const shape = (req, d) => ({
  id: d.id, subjectId: d.subjectId, kind: d.kind, visibility: d.visibility, title: d.title, examYear: d.examYear, examType: d.examType,
  fileName: d.fileName, mimeType: d.mimeType, sizeBytes: d.sizeBytes, status: d.status, statusNote: d.statusNote, pageCount: d.pageCount, usedOcr: d.usedOcr,
  createdAt: d.createdAt, uploadedBy: d.uploadedBy ? { id: d.uploadedBy.id, name: d.uploadedBy.name } : undefined,
  questionCount: d._count?.questions, canEdit: mayEdit(req, d),
});
const include = { uploadedBy: { select: { id: true, name: true } }, _count: { select: { questions: true } } };

async function findDoc(req, res) {
  const doc = await prisma.studyDocument.findFirst({ where: { id: req.params.documentId, ...visible(req) }, include });
  if (!doc) res.status(404).json({ error: "That file isn't here any more." });
  return doc;
}

// ── Documents ──────────────────────────────────────────────────
router.get("/documents", wrap(async (req, res) => {
  const docs = await prisma.studyDocument.findMany({ where: visible(req), include, orderBy: { createdAt: "desc" } });
  res.json({ documents: docs.map((d) => shape(req, d)), limits: { maxUploadMb: MAX_MB }, aiEnabled: ai.enabled() });
}));

router.post("/documents", uploads, upload.single("file"), [
  body("subjectId").isString().notEmpty().withMessage("Choose a subject."),
  body("kind").isIn(KINDS).withMessage("Choose what kind of file this is."),
  body("visibility").optional().isIn(["section", "private"]),
  body("title").optional({ values: "falsy" }).trim().isLength({ max: 120 }).withMessage("Keep the title under 120 characters."),
  body("examYear").optional({ values: "falsy" }).isInt({ min: 1990, max: 2100 }).withMessage("Enter a year like 2024.").toInt(),
  body("examType").optional({ values: "falsy" }).isIn(["end", "mid", "class"]),
], wrap(async (req, res) => {
  if (invalid(req, res)) return;
  const auto = req.body.subjectId === "auto"; // several subjects in one file
  if (!req.file) return res.status(400).json({ error: "Choose a file to upload." });
  const { sectionId } = req.params;
  const { subjectId, kind } = req.body;
  if (auto && !["pyq", "syllabus"].includes(kind)) return res.status(400).json({ error: "Sorting works for past papers and syllabuses. Choose a subject for notes and books." });
  const subject = auto ? null : await prisma.subject.findFirst({ where: { id: subjectId, sectionId } });
  if (!auto && !subject) return res.status(400).json({ error: "That subject isn't in this class." });
  if (!auto && kind === "pyq" && !req.body.examYear) return res.status(400).json({ error: "Add the year of the paper. Newer papers count for more." });

  const bytes = req.file.buffer;
  const type = await detectType(bytes, req.file.originalname);
  if (!type) return res.status(415).json({ error: "Upload a PDF, Word (.docx), PowerPoint (.pptx), text file or photo (JPG, PNG)." });

  const visibility = req.body.visibility || "section";
  const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
  const twin = auto ? null : await prisma.studyDocument.findFirst({ where: { ...visible(req), subjectId, sha256, status: { not: "failed" } } });
  if (twin) return res.status(409).json({ error: `This file is already here as "${twin.title}".` });

  const [used, waiting] = await Promise.all([
    prisma.studyDocument.aggregate({ where: { sectionId }, _sum: { sizeBytes: true } }),
    prisma.combinedFile.aggregate({ where: { sectionId }, _sum: { sizeBytes: true } }),
  ]);
  const quota = req.membership.section.personal ? PERSONAL_QUOTA_MB : CLASS_QUOTA_MB;
  if ((used._sum.sizeBytes || 0) + (waiting._sum.sizeBytes || 0) + bytes.length > quota * 1024 * 1024) {
    return res.status(413).json({ error: `${req.membership.section.personal ? "You've used your" : "Your class has used its"} ${quota} MB of storage. Delete some files first.` });
  }

  if (auto) {
    const job = await prisma.combinedFile.create({
      data: { sectionId, uploadedById: req.user.id, kind, visibility, examType: req.body.examType || null, fileName: req.file.originalname.slice(0, 200), mimeType: mimeFor(type, bytes), sizeBytes: bytes.length, bytes: EMPTY },
      select: { id: true },
    });
    try { await saveBytes({ combinedId: job.id }, bytes); } catch (e) { await prisma.combinedFile.deleteMany({ where: { id: job.id } }); throw e; }
    enqueue(job.id, true);
    return res.status(201).json({ combined: { id: job.id } });
  }

  const doc = await prisma.studyDocument.create({
    data: {
      sectionId, subjectId, uploadedById: req.user.id, kind, visibility,
      title: req.body.title || req.file.originalname.replace(/\.[^.]+$/, "").slice(0, 120),
      examYear: kind === "pyq" ? req.body.examYear : null, examType: kind === "pyq" ? req.body.examType || null : null,
      fileName: req.file.originalname.slice(0, 200), mimeType: mimeFor(type, bytes), sizeBytes: bytes.length, sha256,
      file: { create: { bytes: EMPTY } },
    },
    include,
  });
  try { await saveBytes({ documentId: doc.id }, bytes); } catch (e) { await prisma.studyDocument.deleteMany({ where: { id: doc.id } }); throw e; }
  enqueue(doc.id);
  res.status(201).json({ document: shape(req, doc) });
}));

router.get("/documents/:documentId/file", wrap(async (req, res) => {
  const doc = await findDoc(req, res); if (!doc) return;
  const file = await loadBytes({ documentId: doc.id });
  if (!file.length) return res.status(404).json({ error: "The original file is missing." });
  res.set({
    "Content-Type": doc.mimeType, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store",
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(doc.fileName)}`,
  });
  res.end(file);
}));

router.patch("/documents/:documentId", [
  body("title").optional().trim().isLength({ min: 1, max: 120 }).withMessage("The title can't be empty."),
  body("examYear").optional().isInt({ min: 1990, max: 2100 }).withMessage("Enter a year like 2024.").toInt(),
  body("visibility").optional().isIn(["section", "private"]),
  body("subjectId").optional().isString(),
], wrap(async (req, res) => {
  if (invalid(req, res)) return;
  const doc = await findDoc(req, res); if (!doc) return;
  if (!mayEdit(req, doc)) return res.status(403).json({ error: "Only the uploader or a class rep can change this." });
  const { title, examYear, visibility, subjectId } = req.body;
  if (subjectId && !(await prisma.subject.findFirst({ where: { id: subjectId, sectionId: req.params.sectionId } }))) return res.status(400).json({ error: "That subject isn't in this class." });
  if (visibility && doc.uploadedById !== req.user.id) return res.status(403).json({ error: "Only the uploader can change who sees this." });
  const updated = await prisma.studyDocument.update({
    where: { id: doc.id },
    data: { ...(title && { title }), ...(subjectId && { subjectId }), ...(examYear && doc.kind === "pyq" && { examYear }), ...(visibility && { visibility }) }, include,
  });
  res.json({ document: shape(req, updated) });
}));

router.delete("/documents/:documentId", wrap(async (req, res) => {
  const doc = await findDoc(req, res); if (!doc) return;
  if (!mayEdit(req, doc)) return res.status(403).json({ error: "Only the uploader or a class rep can delete this." });
  await prisma.studyDocument.delete({ where: { id: doc.id } });
  res.json({ success: true });
}));

// ── Files covering several subjects: suggest, review, save ─────
const jobShape = { id: true, kind: true, visibility: true, fileName: true, status: true, statusNote: true, pagesRead: true, pagesTotal: true, createdAt: true };
const mine = (req) => ({ sectionId: req.params.sectionId, uploadedById: req.user.id });

router.get("/combined", wrap(async (req, res) => {
  res.json({ files: await prisma.combinedFile.findMany({ where: mine(req), select: jobShape, orderBy: { createdAt: "desc" } }) });
}));

router.get("/combined/:fileId", wrap(async (req, res) => {
  const job = await prisma.combinedFile.findFirst({ where: { id: req.params.fileId, ...mine(req) }, select: { ...jobShape, parts: true } });
  if (!job) return res.status(404).json({ error: "That file isn't waiting to be sorted any more." });
  res.json({ file: { ...job, parts: (job.parts || []).map(({ questions, text, ...p }) => p) }, mayAddSubjects: isClassAdmin(req.membership.role) });
}));

router.delete("/combined/:fileId", wrap(async (req, res) => {
  await prisma.combinedFile.deleteMany({ where: { id: req.params.fileId, ...mine(req) } });
  res.json({ success: true });
}));

/** body: { parts: [{ id, subjectId? | newSubject?, examYear?, examType? }] }. Parts left out are not saved. */
router.post("/combined/:fileId/confirm", [
  body("parts").isArray({ min: 1, max: 100 }).withMessage("Choose a subject for at least one part."),
  body("parts.*.id").isString(),
  body("parts.*.subjectId").optional({ nullable: true }).isString(),
  body("parts.*.newSubject").optional({ nullable: true }).trim().isLength({ min: 2, max: 100 }).withMessage("Give the new subject a name."),
  body("parts.*.examYear").optional({ nullable: true }).isInt({ min: 1990, max: 2100 }).withMessage("Enter a year like 2024.").toInt(),
  body("parts.*.examType").optional({ nullable: true }).isIn(["end", "mid", "class"]),
], wrap(async (req, res) => {
  if (invalid(req, res)) return;
  const { sectionId } = req.params;
  const job = await prisma.combinedFile.findFirst({ where: { id: req.params.fileId, status: "review", ...mine(req) }, select: { id: true, kind: true, visibility: true, mimeType: true, parts: true } });
  if (!job) return res.status(404).json({ error: "That file isn't waiting to be sorted any more." });
  const byId = new Map(job.parts.map((p) => [p.id, p]));
  const subjects = await prisma.subject.findMany({ where: { sectionId } });
  const known = new Map(subjects.map((s) => [s.id, s]));

  const chosen = [];
  for (const c of req.body.parts) {
    const part = byId.get(c.id);
    if (!part || (!c.subjectId && !c.newSubject)) return res.status(400).json({ error: "Something in the list changed. Reload and try again." });
    if (c.subjectId && !known.has(c.subjectId)) return res.status(400).json({ error: "One of those subjects isn't in this class." });
    if (c.newSubject && !isClassAdmin(req.membership.role)) return res.status(403).json({ error: "Only a class rep can add new subjects." });
    if (job.kind === "pyq" && !c.examYear) return res.status(400).json({ error: "Add the year of every paper you're saving." });
    chosen.push({ ...part, ...c });
  }

  // One syllabus per subject, even if the file covers it in two places
  const groups = new Map();
  for (const c of chosen) {
    const key = job.kind === "syllabus" ? c.subjectId || `new:${c.newSubject.toLowerCase()}` : c.id;
    groups.set(key, [...(groups.get(key) || []), c]);
  }

  const cut = await cutPages(await loadBytes({ combinedId: job.id }), job.mimeType, [...groups.values()].map((g) => g.map((p) => [p.pageFrom, p.pageTo])));
  const saved = [];
  await prisma.$transaction(async (tx) => {
    const created = new Map(subjects.map((s) => [s.name.toLowerCase(), s.id]));
    let n = 0;
    for (const group of groups.values()) {
      const first = group[0];
      let subjectId = first.subjectId;
      if (!subjectId) {
        const key = first.newSubject.toLowerCase();
        if (!created.has(key)) created.set(key, (await tx.subject.create({ data: { sectionId, name: first.newSubject, createdById: req.user.id } })).id);
        subjectId = created.get(key);
      }
      const name = known.get(subjectId)?.name || first.newSubject;
      const text = group.flatMap((p) => p.text || []).map((p) => p.text).join("\n");
      const file = cut[n++] || { bytes: Buffer.from(job.kind === "pyq" ? first.questions.map((q) => `${q.label || ""} ${q.text}${q.marks ? ` [${q.marks}]` : ""}`.trim()).join("\n") : text), mimeType: "text/plain; charset=utf-8", ext: "txt", pages: 1 };
      const examName = { end: "end sem", mid: "mid sem", class: "class test" }[first.examType] || "paper";
      const title = job.kind === "pyq" ? `${name} ${examName} ${first.examYear}` : `${name} syllabus`;
      const offset = first.pageFrom - 1;
      const doc = await tx.studyDocument.create({
        data: {
          sectionId, subjectId, uploadedById: req.user.id, kind: job.kind, visibility: job.visibility, title: title.slice(0, 120), status: "ready",
          examYear: job.kind === "pyq" ? first.examYear : null, examType: job.kind === "pyq" ? first.examType || null : null,
          fileName: `${title.replace(/[^\p{L}\p{N} ._-]/gu, "").slice(0, 100)}.${file.ext}`, mimeType: file.mimeType, sizeBytes: file.bytes.length, pageCount: file.pages,
          sha256: crypto.createHash("sha256").update(file.bytes).update(first.id).digest("hex"), file: { create: { bytes: EMPTY } },
        },
      });
      await saveBytes({ documentId: doc.id }, file.bytes, tx);
      if (job.kind === "pyq") await tx.paperQuestion.createMany({ data: first.questions.map((q) => ({ ...q, documentId: doc.id })) });
      else await tx.studyPassage.createMany({ data: group.flatMap((p) => p.text).map((p, i) => ({ documentId: doc.id, page: Math.max(1, p.page - offset), position: i, text: p.text })) });
      saved.push({ id: doc.id, subjectId, title });
    }
    await tx.combinedFile.delete({ where: { id: job.id } });
  }, { timeout: 120000, maxWait: 15000 });
  res.status(201).json({ saved });
}));

// ── Questions inside a paper (so mistakes in reading can be fixed) ──
router.get("/documents/:documentId/questions", wrap(async (req, res) => {
  const doc = await findDoc(req, res); if (!doc) return;
  const questions = await prisma.paperQuestion.findMany({ where: { documentId: doc.id }, orderBy: { position: "asc" } });
  res.json({ document: shape(req, doc), questions });
}));

const questionRules = [
  body("text").trim().isLength({ min: 5, max: 2000 }).withMessage("Write the full question."),
  body("marks").optional({ nullable: true }).isFloat({ min: 0.5, max: 100 }).withMessage("Marks must be between 0.5 and 100.").toFloat(),
];
async function editablePaper(req, res) {
  const doc = await findDoc(req, res); if (!doc) return null;
  if (!mayEdit(req, doc)) { res.status(403).json({ error: "Only the uploader or a class rep can edit this paper." }); return null; }
  if (doc.kind !== "pyq") { res.status(400).json({ error: "Only question papers have questions." }); return null; }
  return doc;
}
router.post("/documents/:documentId/questions", questionRules, wrap(async (req, res) => {
  if (invalid(req, res)) return;
  const doc = await editablePaper(req, res); if (!doc) return;
  const last = await prisma.paperQuestion.aggregate({ where: { documentId: doc.id }, _max: { position: true } });
  const question = await prisma.paperQuestion.create({
    data: { documentId: doc.id, position: (last._max.position ?? -1) + 1, text: req.body.text, marks: req.body.marks ?? null },
  });
  res.status(201).json({ question });
}));
router.patch("/documents/:documentId/questions/:questionId", questionRules, wrap(async (req, res) => {
  if (invalid(req, res)) return;
  const doc = await editablePaper(req, res); if (!doc) return;
  const r = await prisma.paperQuestion.updateMany({ where: { id: req.params.questionId, documentId: doc.id }, data: { text: req.body.text, marks: req.body.marks ?? null } });
  if (!r.count) return res.status(404).json({ error: "That question isn't here any more." });
  res.json({ success: true });
}));
router.delete("/documents/:documentId/questions/:questionId", wrap(async (req, res) => {
  const doc = await editablePaper(req, res); if (!doc) return;
  await prisma.paperQuestion.deleteMany({ where: { id: req.params.questionId, documentId: doc.id } });
  res.json({ success: true });
}));

/** The calendar day a moment falls on at the college, as UTC midnight */
const localDay = (d) => dateOnly(new Intl.DateTimeFormat("en-CA", { timeZone: process.env.APP_TIMEZONE || "Asia/Kolkata" }).format(d)).getTime();

// ── Analysis ───────────────────────────────────────────────────
/**
 * Analysing a long book takes seconds, so results are remembered until the
 * files or questions change. What each student has ticked is added afterwards.
 */
const remembered = new Map();
function withProgress(a, prepared, keys) {
  const questionDay = (q) => prepared.get(q.id);
  return {
    ...a,
    topics: a.topics.map((t) => {
      const questions = t.questions.map((q) => ({ ...q, prepared: prepared.has(q.id) }));
      return { ...t, questions, prepared: questions.every((q) => q.prepared), preparedAt: Math.max(0, ...t.questions.map((q) => questionDay(q) || 0)) };
    }),
    otherTopics: a.otherTopics.map((t) => ({ ...t, prepared: keys.has(t.id), preparedAt: keys.get(t.id) || 0 })),
  };
}

async function loadAnalysis(req, { subjectId, subject, examType, sharedOnly = false }) {
  const where = {
    ...(sharedOnly ? { sectionId: req.params.sectionId, visibility: "section" } : visible(req)),
    subjectId, status: "ready",
  };
  const [papers, sources, syllabusDocs, prepared, preparedTopics] = await Promise.all([
    prisma.studyDocument.findMany({ where: { ...where, kind: "pyq", ...(examType ? { examType } : {}) }, include: { questions: { orderBy: { position: "asc" } } } }),
    prisma.studyDocument.findMany({ where: { ...where, kind: { in: ["notes", "book"] } }, select: { id: true, title: true, kind: true } }),
    prisma.studyDocument.findMany({ where: { ...where, kind: "syllabus" }, include: { passages: { orderBy: { position: "asc" } } }, orderBy: { createdAt: "desc" }, take: 1 }),
    prisma.preparedQuestion.findMany({ where: { userId: req.user.id, question: { document: { subjectId } } }, select: { questionId: true, createdAt: true } }),
    prisma.preparedTopic.findMany({ where: { userId: req.user.id, subjectId } }),
  ]);
  const key = crypto.createHash("sha256").update(JSON.stringify([
    subject, papers.map((p) => [p.id, p.title, p.examYear, p.examType, p.questions.map((q) => [q.id, q.text, q.marks])]),
    sources.map((x) => [x.id, x.title]).sort(), syllabusDocs.map((x) => x.id),
  ])).digest("hex");
  let analysis = remembered.get(key);
  if (!analysis) {
    const byId = new Map(sources.map((x) => [x.id, x]));
    const passages = (await prisma.studyPassage.findMany({ where: { documentId: { in: [...byId.keys()] } }, orderBy: [{ documentId: "asc" }, { position: "asc" }], take: 12000 }))
      .map((p) => ({ ...p, title: byId.get(p.documentId).title, kind: byId.get(p.documentId).kind }));
    const syllabus = syllabusDocs.length ? parseSyllabus(syllabusDocs[0].passages.map((p) => p.text).join("\n")) : [];
    analysis = analyse({ subject, papers, passages, syllabus });
  }
  remembered.delete(key); remembered.set(key, analysis); // most recently used goes last
  if (remembered.size > 40) remembered.delete(remembered.keys().next().value);
  return {
    analysis: withProgress(analysis, new Map(prepared.map((p) => [p.questionId, localDay(p.createdAt)])), new Map(preparedTopics.map((p) => [p.topicKey, localDay(p.createdAt)]))),
    sourceCount: sources.length, hasSyllabus: syllabusDocs.length > 0,
  };
}

router.get("/subjects/:subjectId/analysis", [query("examType").optional().isIn(["end", "mid", "class"])], wrap(async (req, res) => {
  if (invalid(req, res)) return;
  const subject = await prisma.subject.findFirst({ where: { id: req.params.subjectId, sectionId: req.params.sectionId } });
  if (!subject) return res.status(404).json({ error: "Subject not found in this class." });
  const { analysis, sourceCount, hasSyllabus } = await loadAnalysis(req, { subjectId: subject.id, subject: subject.name, examType: req.query.examType });
  res.json({ subject: { id: subject.id, name: subject.name }, sourceCount, hasSyllabus, aiEnabled: ai.enabled(), ...analysis });
}));

/** Tick topics off: { questionIds?, subjectId?, topicKeys?, prepared } */
router.put("/prepared", [body("topicKeys").optional().isArray({ max: 200 }), body("topicKeys.*").isString().isLength({ min: 3, max: 200 }), body("subjectId").optional().isString(), body("questionIds").optional().isArray({ max: 200 }), body("questionIds.*").isString(), body("prepared").isBoolean().toBoolean()], wrap(async (req, res) => {
  if (invalid(req, res)) return;
  if (req.body.topicKeys?.length) {
    const subject = await prisma.subject.findFirst({ where: { id: req.body.subjectId || "", sectionId: req.params.sectionId } });
    if (!subject) return res.status(400).json({ error: "That subject isn't in this class." });
    const rows = req.body.topicKeys.map((topicKey) => ({ userId: req.user.id, subjectId: subject.id, topicKey }));
    if (req.body.prepared) await prisma.preparedTopic.createMany({ data: rows, skipDuplicates: true });
    else await prisma.preparedTopic.deleteMany({ where: { userId: req.user.id, subjectId: subject.id, topicKey: { in: req.body.topicKeys } } });
  }
  const questions = await prisma.paperQuestion.findMany({ where: { id: { in: req.body.questionIds || [] }, document: visible(req) }, select: { id: true } });
  const ids = questions.map((q) => q.id);
  if (req.body.prepared) {
    await prisma.preparedQuestion.createMany({ data: ids.map((questionId) => ({ userId: req.user.id, questionId })), skipDuplicates: true });
  } else await prisma.preparedQuestion.deleteMany({ where: { userId: req.user.id, questionId: { in: ids } } });
  res.json({ success: true });
}));

// ── Study plan across every exam ───────────────────────────────
router.get("/plan", wrap(async (req, res) => {
  const { sectionId } = req.params;
  const [settings, dates] = await Promise.all([
    prisma.studySettings.findUnique({ where: { userId_sectionId: { userId: req.user.id, sectionId } } }),
    prisma.examDate.findMany({ where: { userId: req.user.id, subject: { sectionId } }, include: { subject: { select: { id: true, name: true } } }, orderBy: { date: "asc" } }),
  ]);
  const now = today().getTime();
  const exams = [];
  for (const d of dates) {
    if (d.date.getTime() <= now) continue; // the exam is over
    const { analysis } = await loadAnalysis(req, { subjectId: d.subjectId, subject: d.subject.name });
    exams.push({ subjectId: d.subjectId, name: d.subject.name, date: d.date.getTime(), basis: analysis.basis, topics: [...analysis.topics, ...analysis.otherTopics] });
  }
  res.json({ ...plan({ exams, minutesPerDay: settings?.minutesPerDay ?? 120, today: now }), examDates: dates.map((d) => ({ subjectId: d.subjectId, date: d.date.toISOString().slice(0, 10) })) });
}));

router.put("/plan/settings", [body("minutesPerDay").isInt({ min: 30, max: 720 }).withMessage("Choose between 30 minutes and 12 hours a day.").toInt()], wrap(async (req, res) => {
  if (invalid(req, res)) return;
  const key = { userId: req.user.id, sectionId: req.params.sectionId }, { minutesPerDay } = req.body;
  await prisma.studySettings.upsert({ where: { userId_sectionId: key }, update: { minutesPerDay }, create: { ...key, minutesPerDay } });
  res.json({ success: true });
}));

router.put("/plan/exams/:subjectId", [body("date").optional({ nullable: true }).isISO8601().withMessage("Choose a date.")], wrap(async (req, res) => {
  if (invalid(req, res)) return;
  const subject = await prisma.subject.findFirst({ where: { id: req.params.subjectId, sectionId: req.params.sectionId } });
  if (!subject) return res.status(404).json({ error: "Subject not found in this class." });
  const key = { userId: req.user.id, subjectId: subject.id };
  if (!req.body.date) await prisma.examDate.deleteMany({ where: key });
  else {
    const date = dateOnly(req.body.date);
    if (date <= today()) return res.status(400).json({ error: "The exam date has to be in the future." });
    await prisma.examDate.upsert({ where: { userId_subjectId: key }, update: { date }, create: { ...key, date } });
  }
  res.json({ success: true });
}));

/** Optional AI outline for one topic, built only from class-shared files */
router.post("/subjects/:subjectId/guide", [body("topicId").isString()], wrap(async (req, res) => {
  if (invalid(req, res)) return;
  if (!ai.enabled()) return res.status(503).json({ error: "AI outlines aren't set up for this app." });
  const subject = await prisma.subject.findFirst({ where: { id: req.params.subjectId, sectionId: req.params.sectionId } });
  if (!subject) return res.status(404).json({ error: "Subject not found in this class." });
  const { analysis } = await loadAnalysis(req, { subjectId: subject.id, subject: subject.name, sharedOnly: true });
  const topic = analysis.topics.find((t) => t.questions.some((q) => q.id === req.body.topicId));
  if (!topic) return res.status(404).json({ error: "Outlines only work for papers shared with the class." });

  const topicHash = crypto.createHash("sha256")
    .update(JSON.stringify([topic.questions.map((q) => q.text).sort(), topic.readFrom.map((r) => [r.documentId, r.page])])).digest("hex");
  const saved = await prisma.studyGuide.findUnique({ where: { subjectId_topicHash: { subjectId: subject.id, topicHash } } });
  if (saved) return res.json({ guide: saved.content });

  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  if ((await prisma.studyGuide.count({ where: { createdById: req.user.id, createdAt: { gte: since } } })) >= AI_DAILY_LIMIT) {
    return res.status(429).json({ error: `You can make ${AI_DAILY_LIMIT} new outlines a day. Ones already made for your class still open.` });
  }
  const passages = [];
  for (const r of topic.readFrom) {
    const rows = await prisma.studyPassage.findMany({ where: { documentId: r.documentId, page: r.page }, orderBy: { position: "asc" }, take: 3 });
    passages.push({ documentId: r.documentId, title: r.title, page: r.page, text: rows.map((x) => x.text).join(" ").slice(0, 2500) });
  }
  const guide = await ai.writeGuide({ subject: subject.name, topic, passages });
  await prisma.studyGuide.upsert({
    where: { subjectId_topicHash: { subjectId: subject.id, topicHash } }, update: {},
    create: { subjectId: subject.id, topicHash, content: guide, model: process.env.AI_MODEL, createdById: req.user.id },
  });
  res.json({ guide });
}));

module.exports = router;
