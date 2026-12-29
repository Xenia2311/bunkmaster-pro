/**
 * Give each subject its own file holding just its pages, so what lands in a
 * subject's folder is that subject's paper and not the whole bundle.
 * groups: one entry per file, each a list of [from, to] page ranges.
 * Returns null for a file that can't be cut (Word files, protected PDFs).
 */
async function cutPages(bytes, mimeType, groups) {
  if (mimeType !== "application/pdf") return groups.map(() => null);
  const { PDFDocument } = require("pdf-lib");
  let source;
  try { source = await PDFDocument.load(bytes); } catch { return groups.map(() => null); }
  const out = [];
  for (const ranges of groups) {
    try {
      const wanted = new Set();
      for (const [from, to] of ranges) for (let p = from; p <= to && p <= source.getPageCount(); p++) wanted.add(p - 1);
      const doc = await PDFDocument.create();
      (await doc.copyPages(source, [...wanted].sort((a, b) => a - b))).forEach((p) => doc.addPage(p));
      out.push({ bytes: Buffer.from(await doc.save()), mimeType: "application/pdf", ext: "pdf", pages: wanted.size });
    } catch { out.push(null); }
  }
  return out;
}
module.exports = { cutPages };
