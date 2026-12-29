const { fork } = require("child_process");
const fs = require("fs/promises");
const os = require("os");
const path = require("path");
const prisma = require("../utils/prisma");
const { detectType } = require("./fileType");
const { parsePaper } = require("./parsePaper");
const { toPassages } = require("./passages");

const TIMEOUT_MS = Number(process.env.EXTRACT_TIMEOUT_MS || 8 * 60 * 1000);
const MEMORY_MB = Number(process.env.EXTRACT_MEMORY_MB || 384);

const FIRST_TRY = "Reading";
const SECOND_TRY = "Reading, second try";

function runWorker(file, type) {
  return new Promise((resolve) => {
    const { DATABASE_URL, JWT_SECRET, AI_API_KEY, ...env } = process.env; // the worker never needs secrets
    const child = fork(path.join(__dirname, "extractWorker.js"), [file, type], {
      env, execArgv: [`--max-old-space-size=${MEMORY_MB}`], serialization: "advanced",
    });
    let done = false;
    const finish = (r) => { if (!done) { done = true; clearTimeout(timer); child.kill("SIGKILL"); resolve(r); } };
    const timer = setTimeout(() => finish({ ok: false, error: "Reading this file took too long. Split it into smaller parts." }), TIMEOUT_MS);
    child.on("message", finish);
    child.on("error", () => finish({ ok: false, error: "This file couldn't be read." }));
    child.on("exit", () => finish({ ok: false, error: "This file was too heavy to read. Split it into smaller parts." }));
  });
}

async function processDocument(id) {
  const doc = await prisma.studyDocument.findUnique({ where: { id }, include: { file: true } });
  if (!doc || !doc.file) return;

  // If reading a file took the whole server down (out of memory), don't let it
  // do so forever: after two interrupted tries, give up on that file.
  if (doc.statusNote === SECOND_TRY) return fail(id, "This file is too heavy for the server. Split it, or upload a smaller or typed copy.");
  await prisma.studyDocument.update({ where: { id }, data: { statusNote: doc.statusNote === FIRST_TRY ? SECOND_TRY : FIRST_TRY } });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "bm-"));
  try {
    const buffer = Buffer.from(doc.file.bytes);
    const file = path.join(dir, "upload");
    await fs.writeFile(file, buffer);
    const out = await runWorker(file, await detectType(buffer, doc.fileName));
    if (!out.ok) return await fail(id, out.error);

    // Postgres text can't hold NUL characters, which some PDFs contain
    const pages = out.result.pages.map((p) => ({ ...p, text: p.text.replace(/\u0000/g, "") }));
    const chars = pages.reduce((s, p) => s + p.text.replace(/\s/g, "").length, 0);
    if (chars < 40) return await fail(id, "No readable text found. If this is a photo, retake it flat, in good light.");

    const questions = doc.kind === "pyq" ? parsePaper(pages) : [];
    const passages = doc.kind === "pyq" ? [] : doc.kind === "syllabus"
      ? pages.map((p, i) => ({ page: p.page, position: i, text: p.text })) : toPassages(pages);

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

// One file at a time keeps memory predictable on small servers
const queue = [];
let busy = false;
async function drain() {
  if (busy) return;
  busy = true;
  while (queue.length) {
    const id = queue.shift();
    try { await processDocument(id); } catch (err) {
      console.error("Processing failed for document", id, err);
      await fail(id, "Something went wrong while reading this file. Try uploading it again.").catch(() => {});
    }
  }
  busy = false;
}
function enqueue(id) { queue.push(id); drain(); }

/** After a restart, pick up files that were still being read */
async function resumeProcessing() {
  const docs = await prisma.studyDocument.findMany({ where: { status: "processing" }, select: { id: true }, orderBy: { createdAt: "asc" } });
  docs.forEach((d) => enqueue(d.id));
}
module.exports = { enqueue, resumeProcessing };
