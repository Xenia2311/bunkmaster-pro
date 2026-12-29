/** Split document text into searchable passages of roughly a paragraph. */
function toPassages(pages, { max = 900, min = 60, limit = 6000 } = {}) {
  const out = [];
  let heading = null;
  const isHeading = headingFinder(pages);
  for (const { page, text } of pages) {
    let buf = "";
    const flush = () => {
      const t = buf.replace(/\s+/g, " ").trim();
      if (t.length >= min) out.push({ page, position: out.length, heading, text: t });
      buf = "";
    };
    for (const line of text.split(/\r?\n/)) {
      const l = line.trim();
      if (!l) { if (buf.length > max / 2) flush(); continue; }
      if (isHeading(l)) { flush(); heading = l.replace(/^(?:chapter|unit|module)?\s*[\d.]+\s*[:.)-]?\s*/i, "").slice(0, 90) || l.slice(0, 90); }
      if (buf.length + l.length > max) flush();
      for (let i = 0; i < l.length; i += max) { buf += `${l.slice(i, i + max)} `; if (buf.length > max) flush(); }
    }
    flush();
    if (out.length >= limit) break;
  }
  return out.slice(0, limit);
}

/** Short title-like lines, ignoring headers and footers that repeat on many pages */
function headingFinder(pages) {
  const seen = new Map();
  for (const p of pages) for (const l of new Set(p.text.split(/\r?\n/).map((x) => x.trim()))) seen.set(l, (seen.get(l) || 0) + 1);
  const often = Math.max(3, pages.length * 0.2);
  return (l) => l.length >= 4 && l.length <= 70 && l.split(/\s+/).length <= 8 && /^(?:[A-Z]|\d+(?:\.\d+)*[.)]?\s+[A-Z])/.test(l)
    && /[A-Za-z]{4}/.test(l) && !/[.,;:?=|]$/.test(l) && !/[=|{}<>]/.test(l) && !/^page\b/i.test(l) && (seen.get(l) || 0) < often;
}

/** Syllabus -> [{ name: "Unit 1", title, topics: [...] }] */
function parseSyllabus(text) {
  const re = /(?:^|\n)\s*(unit|module|chapter)\s*[-–:.]?\s*([ivx]+|\d+)\b[ \t]*[-–:.)]*[ \t]*/gi;
  const marks = [...text.matchAll(re)];
  return marks.map((m, i) => {
    const body = text.slice(m.index + m[0].length, marks[i + 1]?.index ?? text.length)
      .split(/\n\s*(?:text\s*books?|reference(?:s| books?)?|course outcomes?|list of)\b/i)[0];
    const [first, ...rest] = body.trim().split(/\n/);
    const topics = `${rest.length ? rest.join(" ") : first}`.replace(/\(\s*\d+\s*(?:hrs?|hours?|lectures?)\s*\)/gi, "")
      .split(/[,;•\n]|\.\s|\s[-–]\s|:\s|\s*[-–]\s+(?=[A-Z])|\s[-–](?=[A-Z])/).map((t) => t.replace(/\s+/g, " ").trim().replace(/\.$/, "")).filter((t) => (t.length > 3 || /^[A-Z]{3}$/.test(t)) && t.length < 90);
    const kind = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
    return { name: `${kind} ${m[2].toUpperCase()}`, title: rest.length ? first.trim().replace(/[:.]$/, "").slice(0, 80) : "", topics, text: body };
  }).filter((u) => u.text.trim().length > 10).slice(0, 15);
}
module.exports = { toPassages, parseSyllabus };
