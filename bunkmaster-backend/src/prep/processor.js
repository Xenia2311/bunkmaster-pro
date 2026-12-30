const { fork } = require("child_process");
const fs = require("fs/promises");
const os = require("os");
const path = require("path");
const prisma = require("../utils/prisma");
const { detectType } = require("./fileType");
const { parsePaper } = require("./parsePaper");
const { mendWords } = require("./mendWords");
const { tidySyllabus } = require("./syllabusTable");
const { toPassages } = require("./passages");
const { saveTo } = require("./store");
const { splitPapers, splitSyllabus, classify, groupPages } = require("./split");

const TIMEOUT_MS = Number(process.env.EXTRACT_TIMEOUT_MS || 8 * 60 * 1000);
const MEMORY_MB = Number(process.env.EXTRACT_MEMORY_MB || 256);

// The uploaded copy would otherwise linger in the server's memory while the
// reader needs it, and both share 512 MB on small hosts.
require("v8").setFlagsFromString("--expose_gc");
const freeMemory = require("vm").runInNewContext("gc");

const FIRST_TRY = "Reading";
const SECOND_TRY = "Reading, second try";

/**
 * Read a file. Scanned PDFs are done a few pages at a time by two processes in
 * turn (one draws the pages, one reads them), so memory never adds up.
 */
async function runWorker(file, type, options = {}) {
  const dir = path.dirname(file), texts = new Map(), skip = new Set(options.skip || []);
  let lowest = 100;
  for (;;) {
    const step = await runStep(file, type, dir, { ...options, skip: [...skip] });
    if (!step.ok) return step;
    const { waiting = [], more, read, ...result } = step.result;
    if (waiting.length) {
      await fs.writeFile(path.join(dir, "waiting.json"), JSON.stringify({ waiting, read, total: result.pages.length }));
      const seen = await runStep(file, "scans", dir, options);
      if (!seen.ok) return seen;
      for (const p of seen.result.pages) { texts.set(p.page, p); skip.add(p.page); }
      lowest = Math.min(lowest, seen.result.confidence);
    }
    if (more) continue;
    return { ok: true, result: { ...result, pages: result.pages.map((p) => texts.get(p.page) || p), usedOcr: result.usedOcr || texts.size > 0, confidence: Math.min(lowest, result.confidence ?? 100) } };
  }
}

function runStep(file, type, dir, { onPage, skip = [], maxOcr, readAll, headers } = {}) {
  return new Promise((resolve) => {
    const { DATABASE_URL, JWT_SECRET, AI_API_KEY, ...env } = process.env; // the worker never needs secrets
    freeMemory();
    const child = fork(path.join(__dirname, "extractWorker.js"), [file, type], {
      env: { MALLOC_ARENA_MAX: "2", MALLOC_TRIM_THRESHOLD_: "131072", ...env, SCAN_DIR: dir, SKIP_PAGES: skip.join(","), ...(readAll ? { READ_ALL_SCANS: "1" } : {}), ...(headers ? { READ_HEADERS: "1" } : {}), ...(maxOcr ? { MAX_OCR_PAGES: String(maxOcr) } : {}) }, execArgv: [`--max-old-space-size=${MEMORY_MB}`], serialization: "advanced",
    });
    let done = false;
    const finish = (r) => { if (!done) { done = true; clearTimeout(timer); child.kill("SIGKILL"); resolve(r); } };
    // The clock restarts with every page, so long scans are fine on slow servers
    let timer;
    const wait = () => { clearTimeout(timer); timer = setTimeout(() => finish({ ok: false, error: "Reading this file took too long. Split it into smaller parts." }), TIMEOUT_MS); };
    wait();
    let saving = Promise.resolve(), answered = false;
    child.on("message", (m) => {
      if (m.progress) { wait(); if (onPage) saving = saving.then(() => onPage(m.progress)).catch(() => {}); return; }
      answered = true; // it exits right after this, while the last page may still be saving
      saving.then(() => finish(m));
    });
    child.on("error", () => finish({ ok: false, error: "This file couldn't be read." }));
    child.on("exit", () => answered || finish({ ok: false, error: "This file was too heavy to read. Split it into smaller parts." }));
  });
}

async function processDocument(id) {
  const doc = await prisma.studyDocument.findUnique({ where: { id } });
  if (!doc) return;

  // If reading a file took the whole server down (out of memory), don't let it
  // do so forever: after two interrupted tries, give up on that file.
  if (doc.statusNote === SECOND_TRY) return fail(id, "This file is too heavy for the server. Split it, or upload a smaller or typed copy.");
  await prisma.studyDocument.update({ where: { id }, data: { statusNote: doc.statusNote === FIRST_TRY ? SECOND_TRY : FIRST_TRY } });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "bm-"));
  try {
    const file = path.join(dir, "upload"), type = await saveTo({ documentId: id }, file, doc.fileName);
    const out = await runWorker(file, type, { readAll: doc.kind === "pyq" });
    if (!out.ok) return await fail(id, out.error);

    // Postgres text can't hold NUL characters, which some PDFs contain
    const pages = out.result.pages.map((p) => ({ ...p, text: p.text.replace(/\u0000/g, "") }));
    const chars = pages.reduce((s, p) => s + p.text.replace(/\s/g, "").length, 0);
    if (chars < 40) return await fail(id, "No readable text found. If this is a photo, retake it flat, in good light.");

    const questions = doc.kind === "pyq" ? parsePaper(pages) : [];
    const passages = doc.kind === "pyq" ? [] : doc.kind === "syllabus"
      ? tidySyllabus(pages).map((p, i) => ({ page: p.page, position: i, text: p.text })) : toPassages(pages);

    const notes = [];
    if (doc.kind === "pyq" && !questions.length) notes.push("No questions were recognised. Open this paper and add them by hand.");
    if (out.result.usedOcr && out.result.confidence < 75) notes.push("This scan was hard to read. Check the text before relying on it.");
    if (out.result.skipped) notes.push(`${out.result.skipped} scanned page(s) beyond the limit were not read.`);

    await prisma.$transaction([
      prisma.paperQuestion.deleteMany({ where: { documentId: id } }),
      prisma.studyPassage.deleteMany({ where: { documentId: id } }),
      prisma.paperQuestion.createMany({ data: questions.map((q) => ({ ...q, documentId: id })) }),
      prisma.studyPassage.createMany({ data: passages.map((p) => ({ ...p, documentId: id })) }),
      prisma.studyDocument.update({
        where: { id },
        data: { status: "ready", statusNote: notes.join(" ") || null, pageCount: pages.length, usedOcr: !!out.result.usedOcr },
      }),
    ]);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

const fail = (id, statusNote) => prisma.studyDocument.updateMany({ where: { id }, data: { status: "failed", statusNote } });

const TOO_HEAVY = "The server kept running out of memory on this file. Split it into smaller parts.";

const JOB = { id: true, sectionId: true, uploadedById: true, kind: true, examType: true, fileName: true, status: true, attempts: true, pages: true };
/** Read a file that covers several subjects and suggest how to split it */
async function processCombined(id) {
  const job = await prisma.combinedFile.findUnique({ where: { id }, select: JOB });
  if (!job || job.status !== "processing") return;
  if (job.attempts >= 3) return failCombined(id, TOO_HEAVY);
  await prisma.combinedFile.update({ where: { id }, data: { attempts: { increment: 1 } }, select: { id: true } });

  const done = new Map((job.pages || []).map((p) => [p.page, p]));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "bm-"));
  try {
    const file = path.join(dir, "upload"), type = await saveTo({ combinedId: id }, file, job.fileName);
    const out = await runWorker(file, type, {
      readAll: true, headers: job.kind === "pyq", skip: [...done.keys()], maxOcr: Number(process.env.MAX_OCR_PAGES_COMBINED || 120),
      // Slow scanned pages are saved one by one; a restart carries on from there
      onPage: async ({ page, text, head, read, total }) => {
        if (page) done.set(page, { page, text: text.replace(/\u0000/g, ""), head: (head || "").replace(/\u0000/g, ""), ocr: true });
        await prisma.combinedFile.updateMany({ where: { id }, data: { pagesRead: read, pagesTotal: total, ...(page ? { pages: [...done.values()], attempts: 0 } : {}) } });
      },
    });
    if (!out.ok) return await failCombined(id, out.error);
    const pages = out.result.pages.map((p) => (done.has(p.page) ? done.get(p.page) : { page: p.page, text: p.text.replace(/\u0000/g, "") }));
    const parts = await suggestParts(job, pages);
    if (!parts.length) {
      return await failCombined(id, job.kind === "pyq" ? "No question papers were recognised in this file. Upload the papers one by one instead." : "No subjects were recognised in this file. Upload the syllabus for each subject instead.");
    }
    const skipped = out.result.skipped ? `${out.result.skipped} scanned page(s) beyond the limit were not read.` : null;
    await prisma.combinedFile.update({ where: { id }, data: { status: "review", parts, pages: [], statusNote: skipped, pagesRead: pages.length, pagesTotal: pages.length }, select: { id: true } });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
const failCombined = (id, statusNote) => prisma.combinedFile.updateMany({ where: { id }, data: { status: "failed", statusNote, pages: [] } });

async function suggestParts(job, pages) {
  const subjects = await prisma.subject.findMany({ where: { sectionId: job.sectionId }, select: { id: true, name: true }, orderBy: { createdAt: "asc" } });
  // What each subject's shared files (and the uploader's own) already talk about
  const profiles = [];
  for (const s of subjects) {
    const seen = { subjectId: s.id, OR: [{ visibility: "section" }, { uploadedById: job.uploadedById }] };
    const [syllabus, notes, questions] = await Promise.all([
      prisma.studyPassage.findMany({ where: { document: { ...seen, kind: "syllabus" } }, take: 10, select: { text: true } }),
      prisma.studyPassage.findMany({ where: { document: { ...seen, kind: { in: ["notes", "book"] } } }, take: 60, select: { text: true } }),
      prisma.paperQuestion.findMany({ where: { document: seen }, take: 80, select: { text: true } }),
    ]);
    profiles.push({ ...s, text: [...syllabus, ...notes, ...questions].map((x) => x.text).join(" ").slice(0, 40000) });
  }
  const found = job.kind === "pyq" ? splitPapers(mendWords(pages, profiles.map((p) => p.text).join(" ")), subjects) : splitSyllabus(pages, subjects);
  return found.map((p, i) => {
    const c = classify(p, profiles);
    return {
      id: `p${i + 1}`, title: p.title, code: p.code, subjectId: c.subjectId, sure: c.sure, reason: c.reason, guessId: c.guessId || null,
      pageFrom: p.lines[0].page, pageTo: p.lines[p.lines.length - 1].page,
      examYear: p.examYear || null, examType: p.examType || job.examType || null,
      count: job.kind === "pyq" ? p.questions.length : p.units,
      preview: (job.kind === "pyq" ? p.questions.slice(0, 3).map((q) => q.text) : p.lines.slice(1, 5).map((l) => l.text)).map((t) => t.slice(0, 160)),
      ...(job.kind === "pyq" ? { questions: p.questions } : { text: groupPages(p.lines) }),
    };
  });
}

// One file at a time keeps memory predictable on small servers
const queue = [];
let busy = false;
async function drain() {
  if (busy) return;
  busy = true;
  while (queue.length) {
    const { id, combined, task } = queue.shift();
    if (task) { await task().catch((e) => console.error("Timetable:", e)); continue; }
    try { await (combined ? processCombined(id) : processDocument(id)); } catch (err) {
      console.error("Processing failed for document", id, err);
      await (combined ? failCombined : fail)(id, "Something went wrong while reading this file. Try uploading it again.").catch(() => {});
    }
  }
  busy = false;
}
function enqueue(id, combined = false) { queue.push({ id, combined }); drain(); }

/** A timetable: not stored, just read. Waits its turn behind files being read. */
function readTimetableUpload(buffer, inner) {
  return new Promise((resolve) => {
    queue.push({ task: async () => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), "bm-"));
      try {
        const file = path.join(dir, "upload");
        await fs.writeFile(file, buffer);
        resolve(await runStep(file, `timetable:${inner}`, dir));
      } catch (e) { console.error("Timetable:", e); resolve({ ok: false, error: "This timetable couldn't be read. Try again." }); }
      finally { await fs.rm(dir, { recursive: true, force: true }); }
    } });
    drain();
  });
}

/** After a restart, pick up files that were still being read */
async function resumeProcessing() {
  const docs = await prisma.studyDocument.findMany({ where: { status: "processing" }, select: { id: true }, orderBy: { createdAt: "asc" } });
  docs.forEach((d) => enqueue(d.id));
  const combined = await prisma.combinedFile.findMany({ where: { status: "processing" }, select: { id: true }, orderBy: { createdAt: "asc" } });
  combined.forEach((d) => enqueue(d.id, true));
}
module.exports = { runWorker, readTimetableUpload, enqueue, resumeProcessing };
