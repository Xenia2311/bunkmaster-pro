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
  const { tiltOf, rotated, findCells, withoutLines, snippet, piecesOf } = require("./gridCells");
  const { readTimetable, batchCodes, teacherCodes, edits } = require("./readTimetable");
  const { createCanvas, loadImage } = require("@napi-rs/canvas");
  const WIDTH = Number(process.env.TIMETABLE_WIDTH || 2200);

  let raw = null, above = null;
  const read = async (picture, words) => {
    let raster = fromPicture(picture, WIDTH), page = cleanScan(raster);
    const tilt = words ? 0 : tiltOf(page);
    if (tilt) { page = rotated(page, tilt); raster = rotated(raster, tilt); }
    if (words) raster = null;
    const { cells, mask } = findCells(page);
    if (!words) {
      gc();
      await startOcr();
      const flat = (r) => (r.data.blocks || []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words))).filter((w) => w.text.trim());
      // One pass over the page for headings and anything outside the boxes…
      await ocrWorker.setParameters({ tessedit_pageseg_mode: "11" });
      words = flat(await ocrWorker.recognize(toImage(withoutLines(page, mask)), {}, { text: false, blocks: true })).filter((w) => w.confidence > 20).map((w) => ({ text: w.text.trim(), x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1 }));
      // …then every bit of small print on its own, enlarged from the untouched picture
      const bottom = cells.length ? Math.max(...cells.map((c) => c.y1)) : 0, areas = [...cells];
      if (cells.length > 20 && bottom < page.H - 40) areas.push({ x0: 4, x1: page.W - 4, y0: bottom + 6, y1: page.H - 4, key: true });
      const bits = areas.flatMap((a) => piecesOf(page, mask, a.key ? a : { x0: a.x0 + 2, x1: a.x1 - 1, y0: a.y0 + 1, y1: a.y1 }).map((b) => ({ ...b, area: a })));
      if (cells.length > 20 && bits.length <= 420) {
        const read = [];
        let mode = "";
        for (const b of bits) {
          const h = b.y1 - b.y0, want = h > 70 ? "6" : "7";
          if (want !== mode) { await ocrWorker.setParameters({ tessedit_pageseg_mode: want }); mode = want; }
          const k = Math.max(1, Math.min(5, 34 / h)), r = flat(await ocrWorker.recognize(toImage(snippet(raster, b, b.area, k)), {}, { text: false, blocks: true }));
          b.k = k; b.at = read.length;
          for (const w of r) read.push({ text: w.text.trim(), x0: b.x0 + (w.bbox.x0 - 16) / k - 2, x1: b.x0 + (w.bbox.x1 - 16) / k - 2, y0: h > 70 ? b.y0 + (w.bbox.y0 - 16) / k : b.y0, y1: h > 70 ? b.y0 + (w.bbox.y1 - 16) / k : b.y1 });
        }
        // The right-hand corners hold a batch or a teacher's code: read unclear ones again,
        // allowing only the letters that can be there
        const all = [...words, ...read], cls = all.map((w) => w.text).join(" ").match(/CLASS\s*[:\-]?\s*([A-Z]{1,4}\d)\b/)?.[1], prefix = batchCodes(all.map((w) => w.text)) || cls, codes = teacherCodes(all);
        const letters = (list) => [...new Set(list.join(""))].join(""), swaps = [];
        await ocrWorker.setParameters({ tessedit_pageseg_mode: "7" });
        const tries = [...(prefix ? [[letters([prefix, "1234"]), (t) => (t.length === prefix.length + 1 && /[1-4]$/.test(t) && edits(t.slice(0, -1).toUpperCase(), prefix) <= 1 ? `${prefix}${t.slice(-1)}` : null)]] : []), ...(codes.length ? [[letters(["/", ...codes]), (t) => { const c = codes.find((x) => t.replace(/^\//, "") === x); return c ? `/${c}` : null; }]] : [])];
        if (tries.length) for (const [i, b] of bits.entries()) {
          const a = b.area, wide = a.x1 - a.x0;
          if (a.key || b.x0 < a.x1 - wide * 0.34 || b.x1 - b.x0 > wide * 0.33 || b.x0 < a.x0 + wide * 0.5) continue;
          const mine = read.slice(b.at, bits[i + 1]?.at ?? read.length), text = mine.map((w) => w.text).join("");
          const good = tries.map(([, test]) => test(text)).find(Boolean);
          if (good) { if (good !== text) swaps.push([mine, { text: good, x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1 }]); continue; }
          for (const [allowed, test] of tries) {
            await ocrWorker.setParameters({ tessedit_char_whitelist: allowed });
            const hit = test(flat(await ocrWorker.recognize(toImage(snippet(raster, b, a, b.k)), {}, { text: false, blocks: true })).map((w) => w.text).join("").replace(/\s/g, ""));
            if (hit) { swaps.push([mine, { text: hit, x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1 }]); break; }
          }
        }
        await ocrWorker.setParameters({ tessedit_char_whitelist: "" });
        for (const [old, now] of swaps) { for (const w of old) read.splice(read.indexOf(w), 1); read.push(now); }
        const covered = (w) => { const x = (w.x0 + w.x1) / 2, y = (w.y0 + w.y1) / 2; return areas.some((a) => x > a.x0 && x < a.x1 && y > a.y0 - 3 && y < a.y1 + 3); };
        // Blurry photos sometimes read better in one pass: keep whichever makes more sense
        const closer = [...words.filter((w) => !covered(w)), ...read];
        const worth = (r) => (r.ok ? r.entries.reduce((n, e) => n + (e.sure ? 1 : -0.4) + (e.sure && e.teacher ? 0.25 : 0) + (e.sure && e.room ? 0.25 : 0), 0) + r.subjects.filter((x) => x.name).length * 0.5 : -1);
        if (worth(readTimetable({ boxes: cells, words: closer })) >= worth(readTimetable({ boxes: cells, words }))) words = closer;
      }
    }
    if (process.env.TIMETABLE_DEBUG) fs.writeFileSync(process.env.TIMETABLE_DEBUG, JSON.stringify({ cells, words }));
    raw = { cells, words, H: page.H };
    return readTimetable({ boxes: cells, words });
  };

  if (inner === "image") {
    const picture = await loadImage(buffer), result = await read(picture);
    // Chat apps shrink pictures until the small print is gone
    if (Math.max(picture.width, picture.height) < 1500 && (!result.ok || result.entries.filter((e) => !e.sure).length > result.entries.length / 3)) return { tables: [{ page: 1, ok: false, reason: `This picture is only ${picture.width} by ${picture.height} pixels, so the small print can't be read. Upload the original PDF. If you only have a picture, open the timetable full screen, take a new screenshot and upload that directly, since chat apps shrink pictures.` }] };
    return { tables: [{ page: 1, ...result }] };
  }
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
    // Pieces of one word printed separately ("Arti" "fi" "cial") go back together
    const joined = [];
    for (const i of items) {
      const p = joined[joined.length - 1], h = Math.hypot(i.transform[2], i.transform[3]);
      if (p && Math.abs(p.transform[5] - i.transform[5]) < 1 && Math.abs(p.transform[4] + p.width - i.transform[4]) < h * 0.06 && !/\s$/.test(p.str) && !/^\s/.test(i.str)) { p.width = i.transform[4] + i.width - p.transform[4]; p.str += i.str; } else joined.push({ str: i.str, width: i.width, transform: i.transform });
    }
    const words = items.reduce((a, i) => a + i.str.length, 0) < 40 ? null : joined.flatMap((i) => {
      const [x, y] = viewport.convertToViewportPoint(i.transform[4], i.transform[5]), h = Math.hypot(i.transform[2], i.transform[3]) * viewport.scale, w = (i.width * viewport.scale) / i.str.length;
      return [...i.str.matchAll(/\S+/g)].map((m) => ({ text: m[0], x0: x + m.index * w, x1: x + (m.index + m[0].length) * w, y0: y - h * 0.8, y1: y + h * 0.2 }));
    });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height)), ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise; page.cleanup();
    const heading = itemsToLines(items).slice(0, 5).join("  ").slice(0, 160);
    const result = await read(canvas, words);
    // The list of names can run over to the next page
    if (!result.ok && above && raw.words.length) {
      const down = (b) => ({ ...b, y0: b.y0 + above.raw.H, y1: b.y1 + above.raw.H });
      const both = readTimetable({ boxes: [...above.raw.cells, ...raw.cells.map(down)], words: [...above.raw.words, ...raw.words.map(down)] });
      if (both.ok && both.entries.length === above.table.entries.length) { Object.assign(above.table, both); above.raw = null; above = null; gc(); progress({ read: n, total: doc.numPages }); continue; }
    }
    const table = { page: n, heading, ...result };
    tables.push(table); above = result.ok ? { table, raw } : null;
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
