/**
 * Runs in its own process: reads one uploaded file and sends back its text.
 * A huge or broken file can then never freeze or crash the main server.
 * Usage: node extractWorker.js <path> <type>
 */
const fs = require("fs");
const path = require("path");

const MAX_PAGES = Number(process.env.MAX_PAGES || 1200);
const MAX_OCR_PAGES = Number(process.env.MAX_OCR_PAGES || 25);
const MAX_UNZIPPED = 300 * 1024 * 1024;

const SKIP = new Set((process.env.SKIP_PAGES || "").split(",").filter(Boolean).map(Number)); // already read before a restart
const progress = (p) => process.send({ progress: p });

class UserError extends Error {}

/** Rebuild visual lines from positioned text, so right-hand marks stay with their question */
function itemsToLines(items) {
  const rows = [];
  for (const it of items) {
    if (!it.str || !it.str.trim()) continue;
    const x = it.transform[4], y = it.transform[5];
    const h = Math.abs(it.transform[3]) || it.height || 10;
    let row = rows.find((r) => Math.abs(r.y - y) < Math.max(2, Math.min(h, r.h) * 0.45));
    if (!row) rows.push((row = { y, h, parts: [] }));
    row.parts.push({ x, end: x + it.width, str: it.str, h });
  }
  rows.sort((a, b) => b.y - a.y);
  return rows.map((r) => {
    r.parts.sort((a, b) => a.x - b.x);
    let line = "", end = null;
    for (const p of r.parts) {
      if (end !== null) line += p.x - end > p.h * 1.5 ? "   " : p.x - end > p.h * 0.12 ? " " : "";
      line += p.str; end = p.end;
    }
    return line.replace(/\s+$/, "");
  });
}

let ocrWorker = null;
async function ocr(image) {
  if (!ocrWorker) {
    const { createWorker } = require("tesseract.js");
    const data = path.dirname(require.resolve("@tesseract.js-data/eng/package.json"));
    ocrWorker = await createWorker("eng", 1, { langPath: path.join(data, "4.0.0_best_int"), gzip: true, cacheMethod: "none" });
    await ocrWorker.setParameters({ preserve_interword_spaces: "1", tessedit_pageseg_mode: "6" });
  }
  const { data } = await ocrWorker.recognize(image);
  return { text: data.text, confidence: data.confidence };
}

async function readPdf(buffer) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const { createCanvas } = require("@napi-rs/canvas");
  const root = path.dirname(require.resolve("pdfjs-dist/package.json"));
  let doc;
  try {
    doc = await pdfjs.getDocument({
      data: new Uint8Array(buffer), verbosity: 0, isEvalSupported: false, useSystemFonts: false,
      standardFontDataUrl: path.join(root, "standard_fonts") + "/", cMapUrl: path.join(root, "cmaps") + "/", cMapPacked: true,
    }).promise;
  } catch (e) {
    if (e?.name === "PasswordException") throw new UserError("This PDF is locked with a password. Remove the password and upload it again.");
    throw new UserError("This PDF could not be opened. It may be damaged; try exporting it again.");
  }
  if (doc.numPages > MAX_PAGES) throw new UserError(`This PDF has ${doc.numPages} pages. The limit is ${MAX_PAGES}; split it into parts.`);

  const pages = [], scanned = [];
  let lowest = 100, skipped = 0;
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const text = itemsToLines((await page.getTextContent()).items).join("\n");
    pages.push({ page: n, text });
    if (text.replace(/\s/g, "").length < 25) scanned.push(n);
    page.cleanup();
  }
  let read = doc.numPages - scanned.length;
  progress({ read, total: doc.numPages });
  for (const n of scanned) {
    if (SKIP.has(n)) { pages[n - 1].ocr = true; read++; continue; }
    // A mostly-digital book with a few picture pages doesn't need OCR for those
    if (!process.env.READ_ALL_SCANS && scanned.length < doc.numPages * 0.3 && doc.numPages > 8) break;
    if (n > scanned[Math.min(scanned.length, MAX_OCR_PAGES) - 1]) { skipped++; continue; }
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(3, 2200 / Math.max(base.width, base.height)) });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    const r = await ocr(canvas.toBuffer("image/png"));
    pages[n - 1].text = r.text; pages[n - 1].ocr = true;
    progress({ page: n, text: r.text, read: ++read, total: doc.numPages });
    if (r.text.trim()) lowest = Math.min(lowest, r.confidence);
    page.cleanup();
  }
  return { pages, usedOcr: pages.some((p) => p.ocr), confidence: lowest, skipped };
}

async function openZip(buffer) {
  const zip = await require("jszip").loadAsync(buffer);
  let total = 0;
  zip.forEach((_, f) => { total += f._data?.uncompressedSize || 0; });
  if (total > MAX_UNZIPPED) throw new UserError("This file is too large once unpacked.");
  return zip;
}

const decode = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

async function extract(file, type) {
  const buffer = fs.readFileSync(file);
  if (type === "pdf") return readPdf(buffer);
  if (type === "text") return { pages: [{ page: 1, text: buffer.toString("utf8") }] };
  if (type === "docx") {
    await openZip(buffer);
    const { value } = await require("mammoth").extractRawText({ buffer });
    return { pages: [{ page: 1, text: value }] };
  }
  if (type === "pptx") {
    const zip = await openZip(buffer);
    const slides = Object.keys(zip.files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f))
      .sort((a, b) => a.match(/\d+/)[0] - b.match(/\d+/)[0]);
    const pages = [];
    for (const [i, name] of slides.entries()) {
      const xml = await zip.file(name).async("string");
      const text = xml.split("</a:p>").map((p) => decode([...p.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => m[1]).join(""))).filter(Boolean).join("\n");
      pages.push({ page: i + 1, text });
    }
    return { pages };
  }
  if (type === "image") {
    const { loadImage, createCanvas } = require("@napi-rs/canvas");
    const img = await loadImage(buffer);
    // Phone photos are huge, screenshots tiny: bring both to a size OCR reads well
    const scale = Math.min(3, 2400 / Math.max(img.width, img.height));
    const canvas = createCanvas(Math.round(img.width * scale), Math.round(img.height * scale));
    canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
    const r = await ocr(canvas.toBuffer("image/png"));
    return { pages: [{ page: 1, text: r.text, ocr: true }], usedOcr: true, confidence: r.confidence };
  }
  throw new UserError("This file type isn't supported.");
}

extract(process.argv[2], process.argv[3])
  .then((result) => ({ ok: true, result }))
  .catch((e) => {
    if (!(e instanceof UserError)) console.error("extract:", e?.stack || e);
    return { ok: false, error: e instanceof UserError ? e.message : "This file couldn't be read. Try a different copy or format." };
  })
  .then(async (msg) => {
    if (ocrWorker) await ocrWorker.terminate();
    process.send(msg, () => process.exit(0));
  });
