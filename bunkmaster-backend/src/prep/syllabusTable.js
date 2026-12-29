/**
 * Many colleges print the syllabus as a table:
 *   Module | Sr. | Topic and Details | No. of hours | Weightage in %
 *   I        1     AI Search: Depth First Search, …      10     25
 * Drop page headers that repeat on most pages, and turn the table rows into
 * plain "Unit I: AI Search" headings that the rest of the app understands.
 */
const ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
const KEEP = /\b(unit|module|chapter)\s*[-–:.]?\s*([ivx]+|\d+)\b|\b(text|reference)\s*books?\b|\breferences?\b|outcomes?|topics?\s*(and|&)\s*details/i;
const NUMBERS = /^\s*\d{1,3}\s*%?(?:\s+\d{1,3}\s*%?)*\s*$/;
const TAIL = /(?:\s+\d{1,3}\s*%?){2}\s*$|\s{2,}\d{1,3}\s*%?\s*$/;
const TABLE_START = /topics?\s*(?:and|&)\s*(?:details|contents?)/i;
const TABLE_END = /^\s*(?:total\b|(?:text|reference|recommended)\s*books?\b|references?\s*[:\-–]?\s*$|\d{2,3}\s+100\s*%?\s*$)/i;

function withoutRunningHeaders(pages) {
  if (pages.length < 4) return pages;
  const key = (l) => l.toLowerCase().replace(/\d+/g, "").replace(/\s+/g, " ").trim();
  const seen = new Map();
  for (const p of pages) for (const k of new Set(p.text.split(/\r?\n/).map(key))) seen.set(k, (seen.get(k) || 0) + 1);
  return pages.map((p) => ({ ...p, text: p.text.split(/\r?\n/).filter((l) => KEEP.test(l) || !key(l) || seen.get(key(l)) <= pages.length / 2).join("\n") }));
}

/** "Mining Data Streams: The Stream Data Model" → ["Mining Data Streams", "The Stream Data Model"] */
function titleAndRest(s) {
  if (s === s.toUpperCase()) return [s.replace(/\s+/g, " ").trim(), ""];
  const caps = s.match(/^((?:[A-Z][A-Z,&]+\s+)+[A-Z][A-Z,&]{2,})\s+(?=[A-Z][a-z])(.*)$/);
  const m = caps || s.match(/^(.{5,80}?)\s*(?::|[-–](?=\s|$|[A-Z]))\s*(.*)$/) || s.match(/^(.{5,80}?),\s*(.*)$/);
  return m ? [m[1].replace(/\s+/g, " ").trim(), m[2].trim()] : [s.replace(/\s+/g, " ").trim(), ""];
}

function readTables(pages) {
  let open = false, next = 1, waiting = false;
  return pages.map((p) => {
    const out = [];
    const heading = (text) => {
      const [title, rest] = titleAndRest(text);
      out.push(`Unit ${ROMAN[next]}: ${title}`); if (rest) out.push(rest);
      next++; waiting = false;
    };
    for (const line of p.text.split(/\r?\n/)) {
      if (TABLE_START.test(line)) { open = true; next = 1; waiting = false; continue; }
      if (!open) { out.push(line); continue; }
      if (TABLE_END.test(line)) { open = false; if (!NUMBERS.test(line) && !/^\s*total/i.test(line)) out.push(line); continue; }
      if (NUMBERS.test(line)) continue;
      const m = line.match(/^\s*([IVX]{1,4})(?:\s+(\d{1,2}))?(?:\s+(.*))?$/);
      if (m && next < ROMAN.length && m[1] === ROMAN[next]) {
        const text = (m[3] || "").replace(/^\d{1,3}\s*%?(?:\s+\d{1,3}\s*%?)*\s*$/, "").replace(TAIL, "").trim();
        // The numeral can sit on the second line of its row: "1  DRONE TECHNOLOGY  10 25%" / "I  Terminology"
        const above = (out[out.length - 1] || "").match(/^\s*(\d{1,2})\s{2,}(\S.*)$/);
        if (!m[2] && above && Number(above[1]) === next) { out.pop(); heading(above[2].replace(TAIL, "").trim()); if (text) out.push(text); continue; }
        if (text) heading(text); else waiting = true;
        continue;
      }
      if (waiting && line.trim()) { heading(line.replace(TAIL, "").trim()); continue; }
      const row = line.match(/^\s*(\d{1,2})\s{2,}(\S.*)$/);
      out.push(row && Number(row[1]) === next ? line : line.replace(/\s{2,}\d{1,3}\s*%?(?:\s+\d{1,3}\s*%?)?\s*$/, ""));
    }
    return { ...p, text: out.join("\n") };
  });
}
const tidySyllabus = (pages) => readTables(withoutRunningHeaders(pages));
module.exports = { tidySyllabus };
