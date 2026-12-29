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
const { parseSyllabus } = require("../prep/passages");
const ai = require("../prep/guide");

const router = express.Router({ mergeParams: true });
const MAX_MB = Number(process.env.MAX_UPLOAD_MB || 25);
const CLASS_QUOTA_MB = Number(process.env.CLASS_STORAGE_MB || 200);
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
  if (!req.file) return res.status(400).json({ error: "Choose a file to upload." });
  const { sectionId } = req.params;
  const { subjectId, kind } = req.body;
  const subject = await prisma.subject.findFirst({ where: { id: subjectId, sectionId } });
  if (!subject) return res.status(400).json({ error: "That subject isn't in this class." });
  if (kind === "pyq" && !req.body.examYear) return res.status(400).json({ error: "Add the year of the paper. Newer papers count for more." });

  const bytes = req.file.buffer;
  const type = await detectType(bytes, req.file.originalname);
  if (!type) return res.status(415).json({ error: "Upload a PDF, Word (.docx), PowerPoint (.pptx), text file or photo (JPG, PNG)." });

  const visibility = req.body.visibility || "section";
  const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
  const twin = await prisma.studyDocument.findFirst({ where: { ...visible(req), subjectId, sha256, status: { not: "failed" } } });
  if (twin) return res.status(409).json({ error: `This file is already here as "${twin.title}".` });

  const used = await prisma.studyDocument.aggregate({ where: { sectionId }, _sum: { sizeBytes: true } });
  if ((used._sum.sizeBytes || 0) + bytes.length > CLASS_QUOTA_MB * 1024 * 1024) {
    return res.status(413).json({ error: `Your class has used its ${CLASS_QUOTA_MB} MB of storage. Delete some files first.` });
  }

  const doc = await prisma.studyDocument.create({
    data: {
      sectionId, subjectId, uploadedById: req.user.id, kind, visibility,
      title: req.body.title || req.file.originalname.replace(/\.[^.]+$/, "").slice(0, 120),
      examYear: kind === "pyq" ? req.body.examYear : null, examType: kind === "pyq" ? req.body.examType || null : null,
      fileName: req.file.originalname.slice(0, 200), mimeType: mimeFor(type, bytes), sizeBytes: bytes.length, sha256,
      file: { create: { bytes } },
    },
    include,
  });
  enqueue(doc.id);
  res.status(201).json({ document: shape(req, doc) });
}));

router.get("/documents/:documentId/file", wrap(async (req, res) => {
  const doc = await findDoc(req, res); if (!doc) return;
  const file = await prisma.studyDocumentFile.findUnique({ where: { documentId: doc.id } });
  if (!file) return res.status(404).json({ error: "The original file is missing." });
  res.set({
    "Content-Type": doc.mimeType, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store",
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(doc.fileName)}`,
  });
  res.end(Buffer.from(file.bytes));
}));

router.patch("/documents/:documentId", [
  body("title").optional().trim().isLength({ min: 1, max: 120 }).withMessage("The title can't be empty."),
  body("examYear").optional().isInt({ min: 1990, max: 2100 }).withMessage("Enter a year like 2024.").toInt(),
  body("visibility").optional().isIn(["section", "private"]),
], wrap(async (req, res) => {
  if (invalid(req, res)) return;
  const doc = await findDoc(req, res); if (!doc) return;
  if (!mayEdit(req, doc)) return res.status(403).json({ error: "Only the uploader or a class rep can change this." });
  const { title, examYear, visibility } = req.body;
  if (visibility && doc.uploadedById !== req.user.id) return res.status(403).json({ error: "Only the uploader can change who sees this." });
  const updated = await prisma.studyDocument.update({
    where: { id: doc.id },
    data: { ...(title && { title }), ...(examYear && doc.kind === "pyq" && { examYear }), ...(visibility && { visibility }) }, include,
  });
  res.json({ document: shape(req, updated) });
}));

router.delete("/documents/:documentId", wrap(async (req, res) => {
  const doc = await findDoc(req, res); if (!doc) return;
  if (!mayEdit(req, doc)) return res.status(403).json({ error: "Only the uploader or a class rep can delete this." });
  await prisma.studyDocument.delete({ where: { id: doc.id } });
  res.json({ success: true });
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

// ── Analysis ───────────────────────────────────────────────────
async function loadAnalysis(req, { subjectId, subject, examType, sharedOnly = false }) {
  const where = {
    ...(sharedOnly ? { sectionId: req.params.sectionId, visibility: "section" } : visible(req)),
    subjectId, status: "ready",
  };
  const [papers, sources, syllabusDocs, prepared] = await Promise.all([
    prisma.studyDocument.findMany({ where: { ...where, kind: "pyq", ...(examType ? { examType } : {}) }, include: { questions: { orderBy: { position: "asc" } } } }),
    prisma.studyDocument.findMany({ where: { ...where, kind: { in: ["notes", "book"] } }, select: { id: true, title: true, kind: true } }),
    prisma.studyDocument.findMany({ where: { ...where, kind: "syllabus" }, include: { passages: { orderBy: { position: "asc" } } }, orderBy: { createdAt: "desc" }, take: 1 }),
    prisma.preparedQuestion.findMany({ where: { userId: req.user.id, question: { document: { subjectId } } }, select: { questionId: true } }),
  ]);
  const byId = new Map(sources.map((s) => [s.id, s]));
  const passages = (await prisma.studyPassage.findMany({ where: { documentId: { in: [...byId.keys()] } }, take: 12000 }))
    .map((p) => ({ ...p, title: byId.get(p.documentId).title, kind: byId.get(p.documentId).kind }));
  const syllabus = syllabusDocs.length ? parseSyllabus(syllabusDocs[0].passages.map((p) => p.text).join("\n")) : [];
  return {
    analysis: analyse({ subject, papers, passages, syllabus, prepared: new Set(prepared.map((p) => p.questionId)) }),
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

/** Tick topics off: { questionIds, prepared } */
router.put("/prepared", [body("questionIds").isArray({ min: 1, max: 200 }), body("questionIds.*").isString(), body("prepared").isBoolean().toBoolean()], wrap(async (req, res) => {
  if (invalid(req, res)) return;
  const questions = await prisma.paperQuestion.findMany({ where: { id: { in: req.body.questionIds }, document: visible(req) }, select: { id: true } });
  const ids = questions.map((q) => q.id);
  if (req.body.prepared) {
    await prisma.preparedQuestion.createMany({ data: ids.map((questionId) => ({ userId: req.user.id, questionId })), skipDuplicates: true });
  } else await prisma.preparedQuestion.deleteMany({ where: { userId: req.user.id, questionId: { in: ids } } });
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
