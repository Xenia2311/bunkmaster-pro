/**
 * Turn the text of a question paper into individual questions with marks.
 * Exam papers have no standard layout, so this reads common Indian university
 * patterns (Q1 / 1. / (a) / i) with [8], (8 marks), 8M or a marks column) and
 * leaves correction to the student for anything unusual.
 */
const ROMAN = "(?:i{1,3}|iv|vi{0,3}|ix|x)";
const MAIN = /^\s*(?:q(?:uestion|ue|n)?\s*[.\-:]?\s*(?:no\.?\s*)?(\d{1,2})|(\d{1,2})(?=\s*[.):]))\s*[.):\-]*\s*/i;
const SUB = /^\s*(?:\(?([a-h])\s*[).]|\(([a-h])\)|([A-H])\s*\))\s+/;
const SUBROMAN = new RegExp(`^\\s*(?:\\(?(${ROMAN})\\s*[).])\\s+`, "i");
const BRACKET_MARKS = /[\[(]\s*(\d{1,2}(?:\.5)?(?:\s*\+\s*\d{1,2})*)\s*(?:m|marks?)?\s*[\])]\s*\.?\s*$/i;
const WORD_MARKS = /(?:^|\s)[-–]?\s*(\d{1,2})\s*(?:m|marks?)\s*\.?\s*$/i;
const GRID_MARKS = /[\[(]?\s*(\d{1,2})\s*[x×*]\s*(\d{1,2})\s*(?:=\s*\d{1,3})?\s*(?:m|marks?)?\s*[\])]?\s*$/i;
const COLUMN_MARKS = /(?:\s{3,})(\d{1,2})(?:\s+(?:co|bl|l|po|k)\s*-?\s*\d.*)?\s*$/i;
const OUTCOME_TAIL = /\s+(?:\(?\[?(?:co|bl|po|kl)\s*-?\s*\d+[\])]?\)?\s*[,/]?\s*)+$/i;
const INSTRUCTION = /^(attempt|answer|solve|do|write)\s+(any|all|the following|following|either)\b/i;
const NOISE = /^(time|duration|max(imum)?\.?\s*marks|total\s*marks|marks|roll\s*no|enrol|seat\s*no|semester|sem\b|branch|course|subject|paper\s*code|date|instructions?|note|n\.?b|page\s*\d|p\.?t\.?o|\*+|-+\s*$|_+\s*$|best of luck|all the best|section\s*[-–:]?\s*[a-d]\b|part\s*[-–:]?\s*[a-d]\b|unit\s*[-–:]?\s*[ivx\d]+\s*$|module\s*[-–:]?\s*[ivx\d]+\s*$)/i;

const sum = (s) => s.split("+").reduce((a, b) => a + Number(b), 0);

function takeMarks(line, columnMarks) {
  // Scans often read the closing bracket of "[7]" as 1, l, I or |
  let text = line.replace(OUTCOME_TAIL, "").replace(/\[\s*(\d{1,2}?)\s*[1lI|]\s*$/, "[$1]");
  let m = text.match(BRACKET_MARKS);
  if (m && sum(m[1]) > 0 && sum(m[1]) <= 100) return { text: text.slice(0, m.index).trim(), marks: sum(m[1]) };
  m = text.match(WORD_MARKS);
  if (m && Number(m[1]) > 0) return { text: text.slice(0, m.index).trim(), marks: Number(m[1]) };
  if (columnMarks) {
    m = line.match(COLUMN_MARKS);
    if (m && Number(m[1]) > 0 && Number(m[1]) <= 30) return { text: line.slice(0, m.index).trim(), marks: Number(m[1]) };
  }
  return { text: text.trim(), marks: null };
}

function parsePaper(pages) {
  const lines = pages.flatMap((p) => p.text.split(/\r?\n/)).map((l) => l.replace(/\t/g, "    ").replace(/[ \u00a0]+$/g, "")).filter((l) => l.trim());
  // A bare number at the right edge only means marks when many lines have one
  const columnMarks = lines.filter((l) => COLUMN_MARKS.test(l)).length >= 3;

  const found = [];
  let current = null, main = null, sub = null, inherited = null, started = false, isInstruction = false;
  const push = (label, raw, level) => {
    const { text, marks } = takeMarks(raw, columnMarks);
    current = { label, parts: text ? [text] : [], marks, inherited, level, parent: main };
    found.push(current);
  };

  for (const line of lines) {
    const t = line.trim();
    if (/^[\s\-–(]*or[\s\-–)]*$/i.test(t)) { current = null; continue; }
    let rest = line, m = line.match(MAIN);
    let isMain = !!m;
    if (isMain) {
      const n = Number(m[1] || m[2]);
      // "3. Assume suitable data" in the instructions, or a stray number, is not a question
      if (!m[1] && !started && /assume|figures? to the right|draw neat|use of|calculator|compulsory|suitable data|attempt|answer|marks/i.test(line)) continue;
      if (!m[1] && main !== null && n !== main + 1 && n !== 1 && Math.abs(n - main) > 3) isMain = false;
      if (isMain) {
        main = n; sub = null; started = true; inherited = null; current = null; isInstruction = false;
        rest = line.slice(m[0].length);
      }
    }
    if (!started && !SUB.test(line)) continue;

    const body = rest.trim();
    if (INSTRUCTION.test(body.replace(/^[a-z]\)\s*/i, "")) && body.length < 110) {
      const g = body.match(GRID_MARKS);
      if (g) inherited = Number(g[1]) * Number(g[2]) > 40 ? null : Math.max(1, Number(g[2]));
      current = null; isInstruction = true;
      if (isMain) sub = null;
      continue;
    }
    if (!isMain && NOISE.test(t)) { current = null; continue; }

    const s = rest.match(SUB) || null;
    const r = !s || (sub === "h" && /^\s*\(?i[).]/i.test(rest)) ? rest.match(SUBROMAN) : null;
    if (s) {
      sub = (s[1] || s[2] || s[3]).toLowerCase(); started = true;
      push(`${main ? `Q${main}` : ""}(${sub})`, rest.slice(s[0].length), 1);
    } else if (r) {
      push(`${main ? `Q${main}` : ""}${sub ? `(${sub})` : ""}(${r[1].toLowerCase()})`, rest.slice(r[0].length), 2);
    } else if (isMain) {
      if (body) push(`Q${main}`, rest, 0);
    } else if (current && !isInstruction) {
      const { text, marks } = takeMarks(line, columnMarks);
      if (text) current.parts.push(text);
      if (marks !== null && current.marks === null) current.marks = marks;
    }
    if (s || r || (isMain && body)) isInstruction = false;
  }

  let out = found.map((q) => ({ ...q, text: clean(q.parts.join(" ")) }));
  out = foldOptions(out);
  // "Q2" followed by (a), (b): the stem is only a question itself if it reads like one
  out = out.filter((q, i) => {
    const next = out[i + 1];
    const isStem = q.level === 0 && next && next.level > 0 && next.parent === q.parent;
    if (isStem && q.marks === null && !/\?$/.test(q.text)) {
      if (q.text.length > 25) for (let j = i + 1; j < out.length && out[j].parent === q.parent && out[j].level > 0; j++) {
        if (out[j].text.length < 40) out[j].text = `${q.text.replace(/[:.]$/, "")}: ${out[j].text}`;
      }
      return false;
    }
    return q.text.replace(/[^a-z]/gi, "").length >= 8;
  });
  return out.slice(0, 200).map((q, i) => ({
    position: i, label: q.label || null, text: q.text.slice(0, 2000), marks: q.marks ?? q.inherited ?? null,
  }));
}

/** Multiple-choice options belong to their question */
function foldOptions(list) {
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const q = list[i];
    let j = i + 1;
    while (j < list.length && list[j].level > q.level && list[j].text.split(/\s+/).length <= 7 && list[j].marks === null && list[j].parent === q.parent) j++;
    if (j - i - 1 >= 3 && j - i - 1 <= 5 && q.text.length > 15 && !/following:?$/i.test(q.text)) {
      out.push({ ...q, text: `${q.text} (${list.slice(i + 1, j).map((o) => o.text).join(" / ")})` });
      i = j - 1;
    } else out.push(q);
  }
  return out;
}

const clean = (s) => s.replace(/-\s+(?=[a-z])/g, "").replace(/\s+/g, " ").replace(/^[\s.:)\-|]+/, "").replace(/[\s|]+$/, "").trim();

module.exports = { parsePaper };
