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

const PAGES_PER_RUN = Number(process.env.PAGES_PER_RUN || 2);
const zlib = require("zlib");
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

// Small servers have 512 MB for everything, and pictures live outside the
// JavaScript heap, where they wouldn't be tidied up until far too late.
require("v8").setFlagsFromString("--expose_gc");
const gc = require("vm").runInNewContext("gc");

let ocrWorker = null;
async function startOcr() {
  if (!ocrWorker) {
    const { createWorker } = require("tesseract.js");
    const data = path.dirname(require.resolve("@tesseract.js-data/eng/package.json"));
    ocrWorker = await createWorker("eng", 1, { langPath: path.join(data, "4.0.0_best_int"), gzip: true, cacheMethod: "none", errorHandler: () => {} });
    await ocrWorker.setParameters({ preserve_interword_spaces: "1", tessedit_pageseg_mode: "4" });
  }
}
async function ocr(clean) {
  const { headerWithoutLines, toImage } = require("./cleanScan");
  await startOcr();
  const image = toImage(clean);
  gc();
  const { data } = await ocrWorker.recognize(image, { rotateAuto: true });
  let text = data.text;
  // Question numbers in a ruled column can come out as a separate list; reading straight across keeps them with their text
  const loose = (t) => (t.match(/^\W{0,3}(?:q\W{0,3}\w\W*|\w\W{0,3}[a-h]\)|[a-h¢©]\W{1,2})\s*$/gim) || []).length;
  if (loose(text) >= 4) {
    await ocrWorker.setParameters({ tessedit_pageseg_mode: "6" });
    const across = (await ocrWorker.recognize(image, { rotateAuto: true })).data.text;
    await ocrWorker.setParameters({ tessedit_pageseg_mode: "4" });
    if (loose(across) < loose(text) / 2) text = across;
  }
  let head = "";
  if (process.env.READ_HEADERS) {
    head = (await ocrWorker.recognize(toImage(headerWithoutLines(clean)), { rotateAuto: true })).data.text;
  }
  return { text, head, confidence: data.confidence };
}

async function readPdf(buffer) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const { createCanvas } = require("@napi-rs/canvas");
  const { fromPicture, cleanScan } = require("./cleanScan");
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
  const waiting = [];
  let skipped = 0;
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const text = itemsToLines((await page.getTextContent()).items).join("\n");
    pages.push({ page: n, text });
    if (text.replace(/\s/g, "").length < 25) scanned.push(n);
    page.cleanup();
  }
  let read = doc.numPages - scanned.length;
  progress({ read, total: doc.numPages });
  let more = false;
  for (const n of scanned) {
    if (SKIP.has(n)) { pages[n - 1].ocr = true; read++; continue; }
    // A mostly-digital book with a few picture pages doesn't need OCR for those
    if (!process.env.READ_ALL_SCANS && scanned.length < doc.numPages * 0.3 && doc.numPages > 8) break;
    if (n > scanned[Math.min(scanned.length, MAX_OCR_PAGES) - 1]) { skipped++; continue; }
    if (waiting.length >= PAGES_PER_RUN) { more = true; break; } // a fresh process carries on, with clean memory
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(3, 2200 / Math.max(base.width, base.height)) });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    page.cleanup();
    const { W, H, grey } = cleanScan(fromPicture(canvas));
    // Reading happens in a second process, once this one has let go of the PDF
    fs.writeFileSync(path.join(process.env.SCAN_DIR, `${n}.scan`), zlib.deflateSync(grey, { level: 1 }));
    waiting.push({ page: n, W, H });
    gc();
    progress({ read, total: doc.numPages });
  }
  return { pages, usedOcr: pages.some((p) => p.ocr) || waiting.length > 0, confidence: 100, skipped, waiting, more, read };
}

/** Second step: read the prepared pictures, one page at a time */
async function readScans() {
  let { waiting, read, total } = JSON.parse(fs.readFileSync(path.join(process.env.SCAN_DIR, "waiting.json"), "utf8"));
  const pages = [];
  let lowest = 100;
  for (const { page, W, H } of waiting) {
    const file = path.join(process.env.SCAN_DIR, `${page}.scan`);
    const r = await ocr({ W, H, grey: zlib.inflateSync(fs.readFileSync(file)) });
    fs.unlinkSync(file);
    pages.push({ page, text: r.text, head: r.head, ocr: true });
    progress({ page, text: r.text, head: r.head, read: ++read, total });
    if (r.text.trim()) lowest = Math.min(lowest, r.confidence);
  }
  return { pages, confidence: lowest };
}

/** A timetable needs to know where each word sits, so it is read in its own way */
async function readTimetableFile(buffer, inner) {
  const { fromPicture, cleanScan, toImage } = require("./cleanScan");
  const { tiltOf, rotated, findCells, withoutLines, enlarged } = require("./gridCells");
  const { readTimetable } = require("./readTimetable");
  const { createCanvas, loadImage } = require("@napi-rs/canvas");
  const WIDTH = Number(process.env.TIMETABLE_WIDTH || 2200);

  const read = async (picture, words) => {
    let page = cleanScan(fromPicture(picture, WIDTH));
    const tilt = words ? 0 : tiltOf(page);
    if (tilt) page = rotated(page, tilt);
    const { cells, mask } = findCells(page);
    if (!words) {
      const image = toImage(withoutLines(page, mask));
      gc();
      await startOcr();
      await ocrWorker.setParameters({ tessedit_pageseg_mode: "11" }); // words anywhere on the page
      const { data } = await ocrWorker.recognize(image, {}, { text: false, blocks: true });
      words = (data.blocks || []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words))).filter((w) => w.text.trim() && w.confidence > 20)
        .map((w) => ({ text: w.text.trim(), x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1 }));
      // Lab rows are often squeezed into a sliver each: read those one at a time
      await ocrWorker.setParameters({ tessedit_pageseg_mode: "7" });
      for (const c of cells.filter((x) => x.y1 - x.y0 < 46 && x.y1 - x.y0 >= 14 && x.x1 - x.x0 > 60).slice(0, 90)) {
        const mine = words.filter((w) => { const x = (w.x0 + w.x1) / 2, y = (w.y0 + w.y1) / 2; return x > c.x0 && x < c.x1 && y > c.y0 - 4 && y < c.y1 + 4; });
        if (!mine.length || mine.some((w) => /\d\s*[:.]\s*\d\d/.test(w.text))) continue;
        const k = Math.min(4, 60 / (c.y1 - c.y0)), r = await ocrWorker.recognize(toImage(enlarged(page, c, k)), {}, { text: false, blocks: true });
        const again = (r.data.blocks || []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words))).filter((w) => /[A-Za-z0-9]/.test(w.text))
          .map((w) => ({ text: w.text.trim(), x0: c.x0 + (w.bbox.x0 - 16) / k, x1: c.x0 + (w.bbox.x1 - 16) / k, y0: c.y0 + 2, y1: c.y1 - 2 }));
        if (again.length) words = [...words.filter((w) => !mine.includes(w)), ...again];
      }
    }
    if (process.env.TIMETABLE_DEBUG) fs.writeFileSync(process.env.TIMETABLE_DEBUG, JSON.stringify({ cells, words }));
    return readTimetable({ boxes: cells, words });
  };

  if (inner === "image") return { tables: [{ page: 1, ...(await read(await loadImage(buffer))) }] };
  if (inner !== "pdf") throw new UserError("Upload the timetable as a photo (JPG, PNG) or a PDF.");
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const root = path.dirname(require.resolve("pdfjs-dist/package.json"));
  let doc;
  try {
    doc = await pdfjs.getDocument({ data: new Uint8Array(buffer), verbosity: 0, isEvalSupported: false, useSystemFonts: false, standardFontDataUrl: path.join(root, "standard_fonts") + "/", cMapUrl: path.join(root, "cmaps") + "/", cMapPacked: true }).promise;
  } catch (e) { throw new UserError(e?.name === "PasswordException" ? "This PDF is locked with a password. Remove the password and upload it again." : "This PDF could not be opened. Try exporting it again."); }
  if (doc.numPages > 12) throw new UserError("This PDF has more than 12 pages. Upload only the page with your class's timetable.");
  const tables = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n), base = page.getViewport({ scale: 1 }), viewport = page.getViewport({ scale: WIDTH / base.width });
    const items = (await page.getTextContent()).items.filter((i) => i.str?.trim());
    // Split each run of text into words, sharing its width out by letters
    const words = items.reduce((a, i) => a + i.str.length, 0) < 40 ? null : items.flatMap((i) => {
      const [x, y] = viewport.convertToViewportPoint(i.transform[4], i.transform[5]), h = Math.hypot(i.transform[2], i.transform[3]) * viewport.scale, w = (i.width * viewport.scale) / i.str.length;
      return [...i.str.matchAll(/\S+/g)].map((m) => ({ text: m[0], x0: x + m.index * w, x1: x + (m.index + m[0].length) * w, y0: y - h * 0.8, y1: y + h * 0.2 }));
    });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height)), ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise; page.cleanup();
    const heading = itemsToLines(items).slice(0, 5).join("  ").slice(0, 160);
    tables.push({ page: n, heading, ...(await read(canvas, words)) });
    gc(); progress({ read: n, total: doc.numPages });
  }
  return { tables };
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
  if (type === "scans") return readScans();
  if (type.startsWith("timetable:")) return readTimetableFile(fs.readFileSync(file), type.slice(10));
  if (type === "pdf") return readPdf(fs.readFileSync(file));
  const buffer = fs.readFileSync(file);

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
    const { fromPicture, cleanScan } = require("./cleanScan");
    const { loadImage } = require("@napi-rs/canvas");
    const img = await loadImage(buffer);
    const r = await ocr(cleanScan(fromPicture(img))); // brings huge photos and tiny screenshots to the same size
    return { pages: [{ page: 1, text: r.text, head: r.head, ocr: true }], usedOcr: true, confidence: r.confidence };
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
