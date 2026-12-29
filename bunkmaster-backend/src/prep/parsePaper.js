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

const COUNT = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };
const countOf = (s) => { const m = s.match(/\bany\s*[-–]?\s*(one|two|three|four|five|six|seven|eight|\d)\b/i); return m ? COUNT[m[1].toLowerCase()] || Number(m[1]) : 0; };

/** Marks at the right edge of a scanned line, where brackets are often misread: "02)", "[071", "10 May," */
function scannedMarks(text) {
  const tries = [
    /\s{2,}[\[({|]\s*0?(\d{1,2}?)\s*[\])}1lIJ|][^A-Za-z0-9]{0,8}$/, /\s+0(\d)\s*[\])}]?[^A-Za-z0-9]{0,4}$/, /\s{2,}(\d{1,2})\s*[\])}][^A-Za-z0-9]{0,4}$/,
    /\s{2,}[0O]?(\d{1,2})\s*M[a-z]{1,4}[^A-Za-z0-9]{0,3}$/,
  ];
  for (const re of tries) {
    const m = text.match(re);
    if (m && Number(m[1]) > 0 && Number(m[1]) <= 20) return { text: text.slice(0, m.index).trim(), marks: Number(m[1]) };
  }
  return null;
}

/** Undo the usual scanning slips at the start of a line: "©)" is c), "Qs." is Q5, "—b." is b. */
function mendLine(line) {
  line = line.replace(/(?<![A-Za-z0-9])[1lIT[}|][o0O]T\b/g, "IoT").replace(/\b10oT\b|\b1OT\b|\b10T\b/g, "IoT").replace(/\bii\}/g, "ii)").replace(/^(\s*)c¢(?=\s*\))/, "$1c");
  line = line.replace(/\bWhat\s?[lI1]s\b/g, "What is");
  // Specks in the margin: "TA   c) Explain", "(c >   a) Explain"
  if (!/^\W*(?:q|\(?[a-h]\s*\))/i.test(line) || /^\W*[a-h]\W+\s{2,}[a-h]\)/.test(line)) line = line.replace(/^\s*\S{1,3}(?:\s\S{1,2})?\s{2,}(?=\(?[a-h][).]\s+[A-Z])/, "");
  return line.replace(/^(\s*)[^A-Za-z0-9(¢©]+(?=\S)/, "$1").replace(/^(\s*\(?)[¢©]\s*(?=[).])/, "$1c")
    .replace(/^\s*[A-Za-z&]{1,3}\W{1,4}(?=Q\s?[.\-]?\s?\d\s*[.)a-h(]?)/, "").replace(/^\s*Q\s*[sS](?=\s*[.(\sa]|$)/, "Q5").replace(/^\s*Q\s*é\s*6?/, "Q6").replace(/^\s*Qr(?=\()/, "Q7")
    .replace(/^(\s*Q\s?\.?\s?\d)\s*[,;]/i, "$1.").replace(/^(\s*(?:Q\s?\.?\s?\d\W{0,3})?\(?[a-h]\s*[).])\s*[.,]\s*/, "$1 ").replace(/^(\s*[a-h])\s*[.)]\s*[.)]+/, "$1)")
    .replace(/^(\s*Q\s?\.?\s?\d\s*\([a-h]\))[.,]?\s*/i, "$1 ").replace(/^(\s*(?:Q\s?\.?\s?\d\W{0,3})?[a-h]\))(?=\S)/, "$1 ");
}

function takeMarks(line, columnMarks, scanned) {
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
  return (scanned && scannedMarks(text)) || { text: text.trim(), marks: null };
}

const DOWNLOAD = /own?.?[l1i]o?a?d\w*\s*[a-z]{2}\s*[:;,]/i;
const RULE_LINE = /\bcompulsory\b|\bremaining\b.*questions|\b(?:attempt|solve|answer) any\b.*\bq\W{0,3}\d/i;
const isJunk = (l) => { const letters = l.replace(/[^A-Za-z]/g, "").length; return letters < 4 ? !/\d/.test(l) && !/^\W*(?:or|\(?[a-h][.)])\W*$/i.test(l) : letters / l.replace(/\s/g, "").length < 0.4; };

/** "Solve any five (2 marks each) (10)", "Answer the following. [15]", "Write short notes on (any two) (10)" */
function groupLine(body, columnMarks, scanned) {
  body = body.replace(/\s{4,}/g, "   ");
  if (!body || body.length > 130) return null;
  const { text, marks } = takeMarks(body, columnMarks, scanned);
  const left = text.replace(/\(?\s*\d{1,2}\s*marks?\s*\w{2,5}\s*\)?/i, " ").replace(/\(?\s*\bany\s*[-–]?\s*\w+(?:\s+of)?\s*\)?/i, " ").replace(/[^a-z]+/gi, " ").trim().toLowerCase().replace(/(?: (?!on|he)[a-z]{1,2})+$/, "");
  const isNotes = /^(?:write |a |an |short |notes? |on )*(?:write|short|notes?|on)$/.test(left) && /notes?/.test(left);
  const isGroup = /^(?:solve|attempt|answer|do|write)?\s*(?:t?he )?(?:from )?(?:t?he )?(?:following|loving|questions?|from)?(?: (?:questions?|briefly.*|from.*|in brief|in detail|each|[a-z]{1,2}))*$/.test(left) && (/^(solve|attempt|answer|do|write)/.test(left) || countOf(text));
  if (!isNotes && !isGroup) return null;
  const each = body.match(/(\d{1,2})\s*marks?\s*[ec]\w{2,4}\b/i), n = countOf(text), grid = body.match(GRID_MARKS);
  let inherited = null, shared = 0;
  if (each) inherited = Number(each[1]);
  else if (grid) inherited = Number(grid[2]);
  else if (marks && n && Number.isInteger((marks / n) * 2)) inherited = marks / n;
  else if (marks) shared = marks;
  return { inherited, shared, notes: isNotes };
}

function parsePaper(pages) {
  const scanned = pages.some((p) => p.ocr);
  const lines = pages.flatMap((p) => p.text.split(/\r?\n/).map((l) => (p.ocr ? mendLine(l) : l))).map((l) => l.replace(/\t/g, "    ").replace(/[ \u00a0]+$/g, ""))
    .filter((l) => l.trim() && !DOWNLOAD.test(l) && !/^\W*\w{0,2}\W*end\s+of\s+(?:the\s+)?papers?\b/i.test(l) && !(scanned && isJunk(l)))
    // "a. DNS   b. Bluetooth   c. Firewalls" on one line
    .flatMap((l) => (/^\s*\(?a\s*[.)]/.test(l) && /\s{2,}\(?b\s*[.,)]/.test(l) ? l.split(/\s{2,}(?=\(?[b-h]\s*[.,)])/).map((x) => x.replace(/^(\s*\(?[a-h])\s*,/, "$1.")) : [l]));
  // Papers that write "Q.1" use a bare "1." for the parts below it
  const usesQ = lines.filter((l) => /^\s*q(?:uestion)?\s*[.\-]?\s*(?:no\.?\s*)?\d/i.test(l)).length >= 3;
  // A bare number at the right edge only means marks when many lines have one
  const columnMarks = lines.filter((l) => COLUMN_MARKS.test(l)).length >= 3;

  const found = [];
  let current = null, main = null, sub = null, inherited = null, started = false, isInstruction = false, shared = 0, notes = false;
  const push = (label, raw, level) => {
    const { text, marks } = takeMarks(raw, columnMarks, scanned);
    current = { label, parts: text ? [text] : [], marks, inherited, level, parent: main, shared, notes };
    found.push(current);
  };

  for (const line of lines) {
    const t = line.trim();
    if (/^[\s\-–(]*or[\s\-–)]*$/i.test(t)) { current = null; continue; }
    let rest = line, m = line.match(MAIN);
    if (m && usesQ && !m[1]) m = null;
    if (m && usesQ && started && RULE_LINE.test(line)) { current = null; continue; }
    if (usesQ && !started && !m) {
      // Still in the instructions, unless this is the first question with its "Q.1" lost under a stamp
      const g = !RULE_LINE.test(line) && scanned && groupLine(line.trim(), columnMarks, scanned);
      if (g && countOf(line) && g.inherited) { main = 1; started = true; isInstruction = true; ({ inherited, shared, notes } = g); }
      continue;
    }
    let isMain = !!m;
    if (isMain) {
      const n = Number(m[1] || m[2]);
      // "3. Assume suitable data" in the instructions, or a stray number, is not a question
      if (!m[1] && !started && /assume|figures? to the right|draw neat|use of|calculator|compulsory|suitable data|attempt|answer|marks/i.test(line)) continue;
      if (!m[1] && main !== null && n !== main + 1 && n !== 1 && Math.abs(n - main) > 3) isMain = false;
      if (isMain) {
        if (n !== main) { sub = null; inherited = null; shared = 0; notes = false; }
        main = n; started = true; current = null; isInstruction = false;
        rest = line.slice(m[0].length);
      }
    }
    if (!started && !SUB.test(line)) continue;

    const body = rest.trim();
    const group = groupLine(body, columnMarks, scanned);
    if (group && (isMain || group.notes || !current)) {
      ({ inherited, shared, notes } = group);
      current = null; isInstruction = true;
      if (isMain) sub = null;
      continue;
    }
    if (INSTRUCTION.test(body.replace(/^[a-z]\)\s*/i, "")) && body.length < 110) {
      const g = body.match(GRID_MARKS);
      if (g) inherited = Number(g[1]) * Number(g[2]) > 40 ? null : Math.max(1, Number(g[2]));
      current = null; isInstruction = true;
      if (isMain) sub = null;
      continue;
    }
    if (!isMain && NOISE.test(t)) { current = null; continue; }

    if (usesQ) {
      const d = rest.match(/^\s*\(?(\d{1,2})\s*[.)]{1,2}\s+(?=\S)/);
      const asLetter = sub && /^[a-g]$/.test(sub);
      if (d && Number(d[1]) <= 12 && (!asLetter || !scanned) && !(sub && !/^\d/.test(sub))) { sub = d[1]; push(`Q${main}(${sub})`, rest.slice(d[0].length), 1); isInstruction = false; continue; }
      if (d && asLetter && scanned && /^[689]$/.test(d[1])) rest = rest.replace(/\d{1,2}/, String.fromCharCode(sub.charCodeAt(0) + 1)); // "6)" is a misread b) or e)
    }
    const s = rest.match(SUB) || null;
    const r = !s || (sub === "h" && /^\s*\(?i[).]/i.test(rest)) ? rest.match(SUBROMAN) : null;
    if (s) {
      const letter = (s[1] || s[2] || s[3]).toLowerCase();
      // (a) again after (b) without a new number: the "Q.5" in the margin wasn't read
      if (usesQ && scanned && !isMain && letter === "a" && sub && /^[b-h]$/.test(sub) && main < 10) { main++; if (!isInstruction) { inherited = null; shared = 0; notes = false; } }
      sub = letter; started = true;
      push(`${main ? `Q${main}` : ""}(${sub})`, rest.slice(s[0].length), 1);
    } else if (r) {
      push(`${main ? `Q${main}` : ""}${sub ? `(${sub})` : ""}(${r[1].toLowerCase()})`, rest.slice(r[0].length), 2);
    } else if (isMain) {
      if (body) push(`Q${main}`, rest, 0);
    } else if (current && !isInstruction) {
      const { text, marks } = takeMarks(line, columnMarks, scanned);
      if (text) current.parts.push(text);
      if (marks !== null && current.marks === null) current.marks = marks;
    }
    if (s || r || (isMain && body)) isInstruction = false;
  }

  // "Answer the following [15]": the parts share it when none has its own marks
  for (const q of found.filter((x) => x.shared && x.marks === null)) {
    const family = found.filter((x) => x.parent === q.parent && x.level === q.level && x.shared);
    if (family.every((x) => x.marks === null || x.split)) { q.marks = Math.round((q.shared / family.length) * 2) / 2; q.split = true; }
  }
  if (scanned) fillPairs(found);
  for (const q of found) if (q.notes && q.parts.length) q.parts.unshift("Write a short note on:");
  let out = found.map((q) => ({ ...q, text: scanned ? tidyScan(clean(q.parts.join(" "))) : clean(q.parts.join(" ")) }));
  if (scanned && found.some((q) => /ntelligen/i.test(q.parts.join(" ")))) out = out.map((q) => ({ ...q, text: q.text.replace(/\bAl\b/g, "AI") }));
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

/** When every fully read pair adds up to 15, a pair reading "8 + ?" is 8 + 7 */
function fillPairs(found) {
  const pairs = new Map();
  for (const q of found) if (q.level === 1) pairs.set(q.parent, [...(pairs.get(q.parent) || []), q]);
  const two = [...pairs.values()].filter((p) => p.length === 2);
  const totals = two.filter((p) => p.every((q) => q.marks)).map((p) => p[0].marks + p[1].marks);
  const usual = totals.find((t) => totals.filter((x) => x === t).length >= 2 && totals.filter((x) => x === t).length > totals.length / 2);
  if (!usual) return;
  for (const [a, b] of two) {
    if (a.marks && !b.marks && !b.inherited && a.marks < usual) b.marks = usual - a.marks;
    if (b.marks && !a.marks && !a.inherited && b.marks < usual) a.marks = usual - b.marks;
  }
}
const tidyScan = (t) => t.replace(/(?:\s+[^A-Za-z0-9\s)\]]{1,4})+$/, "").replace(/([.?])\s+\W*[A-Za-z]$/, "$1").trim();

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
