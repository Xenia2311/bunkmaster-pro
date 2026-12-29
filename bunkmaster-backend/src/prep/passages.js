/** Split document text into searchable passages of roughly a paragraph. */
function toPassages(pages, { max = 900, min = 60, limit = 6000 } = {}) {
  const out = [];
  for (const { page, text } of pages) {
    let buf = "";
    const flush = () => {
      const t = buf.replace(/\s+/g, " ").trim();
      if (t.length >= min) out.push({ page, position: out.length, text: t });
      buf = "";
    };
    for (const line of text.split(/\r?\n/)) {
      const l = line.trim();
      if (!l) { if (buf.length > max / 2) flush(); continue; }
      if (buf.length + l.length > max) flush();
      for (let i = 0; i < l.length; i += max) { buf += `${l.slice(i, i + max)} `; if (buf.length > max) flush(); }
    }
    flush();
    if (out.length >= limit) break;
  }
  return out.slice(0, limit);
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
      .split(/[,;•\n]|\.\s|\s[-–]\s|:\s/).map((t) => t.replace(/\s+/g, " ").trim().replace(/\.$/, "")).filter((t) => t.length > 3 && t.length < 90);
    const kind = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
    return { name: `${kind} ${m[2].toUpperCase()}`, title: rest.length ? first.trim().replace(/[:.]$/, "").slice(0, 80) : "", topics, text: body };
  }).filter((u) => u.text.trim().length > 10).slice(0, 15);
}
module.exports = { toPassages, parseSyllabus };
