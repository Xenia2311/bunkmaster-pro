/**
 * Split one file that covers several subjects into one part per subject
 * (syllabus) or per question paper, and work out which subject each belongs to.
 * Pure functions: text in, suggestions out. A person confirms before saving.
 */
const { parsePaper } = require("./parsePaper");
const { Space, cos, stem } = require("./analysis");
const { tidySyllabus } = require("./syllabusTable");
const { pageStartsPaper, readHeader } = require("./paperHeader");

// ── Matching subject names ─────────────────────────────────────
const ROMAN = { i: "1", ii: "2", iii: "3", iv: "4", v: "5", vi: "6" };
const SMALL = new Set(["and", "of", "the", "for", "to", "in", "on", "a", "an", "with", "using", "subject", "course", "paper", "theory", "elective", "code"]);
const SHORT = { maths: "mathematics", math: "mathematics", engg: "engineering", engr: "engineering", mgmt: "management", comp: "computer", org: "organization", intro: "introduction", prog: "programming", sys: "systems", algo: "algorithms" };
const isLab = (s) => /\b(lab|laboratory|practicals?)\b/i.test(s);

function tokens(name) {
  return name.toLowerCase().replace(/\([^)]*\)/g, " ").replace(/&/g, " ").replace(/[^a-z0-9+]+/g, " ").split(" ")
    .filter((w) => w && !SMALL.has(w) && !/^(lab|laboratory|practicals?)$/.test(w)).map((w) => ROMAN[w] || SHORT[w] || w);
}
function initials(name) {
  const ws = tokens(name).filter((w) => !/^\d+$/.test(w));
  return new Set([ws.map((w) => w[0]).join(""), ws.map((w) => (w === "database" || w === "databases" ? "db" : w[0])).join("")]);
}
function near(a, b) {
  if (a === b || stem(a) === stem(b)) return true;
  if (/^\d+$/.test(a) || /^\d+$/.test(b)) return false;
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  if (s.length >= 4 && l.startsWith(s)) return true; // maths / mathematics
  if (s.length < 6 || l.length - s.length > 1) return false;
  let i = 0, j = 0, edits = 0; // one wrong letter, common in scans
  while (i < s.length && j < l.length) {
    if (s[i] === l[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (s.length === l.length) i++;
    j++;
  }
  return true;
}
/** 0..1: do these two names mean the same subject? */
function nameScore(a, b) {
  const ta = tokens(a), tb = tokens(b);
  if (!ta.length || !tb.length) return 0;
  const num = (t) => t.filter((w) => /^\d$/.test(w)).join();
  let score;
  if ((ta.filter((w) => !/^\d$/.test(w)).length === 1 && initials(b).has(ta[0]) && ta[0].length >= 2)
    || (tb.filter((w) => !/^\d$/.test(w)).length === 1 && initials(a).has(tb[0]) && tb[0].length >= 2)) score = 1;
  else {
    const left = [...tb];
    let m = 0;
    for (const w of ta) { const k = left.findIndex((x) => near(w, x)); if (k >= 0) { m++; left.splice(k, 1); } }
    score = (2 * m) / (ta.length + tb.length);
  }
  if (isLab(a) !== isLab(b)) score *= 0.5;
  if (num(ta) !== num(tb)) score *= 0.6;
  return score;
}
function bestSubject(name, subjects) {
  return subjects.map((s) => ({ s, score: nameScore(name, s.name) })).sort((a, b) => b.score - a.score)[0] || { s: null, score: 0 };
}

// ── Lines and headings ─────────────────────────────────────────
function toLines(pages) {
  return pages.flatMap((p) => p.text.split(/\r?\n/).map((t) => t.replace(/\t/g, "    ").replace(/\s+$/, "")).filter((t) => t.trim())
    .map((text, at) => ({ page: p.page, at, text, ocr: !!p.ocr })));
}
const UNIT = /^\s*(?:unit|module|chapter)\s*(?:no\.?)?\s*[-–:.]?\s*([ivx]+|\d+)\b/i;
const LABEL = /^\s*(?:(?:name\s+of\s+(?:the\s+)?)?(?:course|subject|paper)\s*(?:title|name)\s*[:\-–]*|(?:subject|course|paper)\s*[:\-–]+)\s*(.+)$/i;
const CODE = "[A-Z]{2,6}\\s?-?\\s?\\d{2,4}[A-Z]{0,2}";
const CODE_FIRST = new RegExp(`^\\s*[\\[(]?(${CODE})[\\])]?\\s*[:\\-–]?\\s+([A-Z][A-Za-z&,\\-()\\/ ]{4,80}?)(?:\\s{2,}.*|\\s+[\\d(].*)?$`);
const CODE_LAST = new RegExp(`^\\s*([A-Z][A-Za-z&,\\- ]{4,80}?)\\s*[\\[(](${CODE})[\\])]\\s*$`);
const NOT_TITLE = /^(outcomes?|objectives?|codes?|contents?|pre-?requisites?|credits?|type|category|teacher)\b/i;
const unitNumber = (s) => { const v = s.toLowerCase(); return /^\d+$/.test(v) ? Number(v) : { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8 }[v] || 0; };

const tidy = (s) => s.replace(new RegExp(`[\\[(]?\\b${CODE}\\b[\\])]?`, "g"), " ").replace(/\s{3,}.*$/, "")
  .replace(/\b(?:course|subject)\s*code\b.*$/i, "").replace(/\b(?:max(?:imum)?\.?\s*marks|time|duration|credits?|sem(?:ester)?)\s*[:\-–].*$/i, "").replace(/^[\s:\-–.,|]+|[\s:\-–.,|]+$/g, "").replace(/\s+/g, " ").trim();
function titleCase(s) {
  if (s !== s.toUpperCase()) return s;
  return s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\b(And|Of|The|For|To|In)\b/g, (w) => w.toLowerCase())
    .replace(/\b(I{1,3}|Iv|Vi{0,3}|Dbms|Ai|Ml|Ds|Os|Cn)\b/gi, (w) => w.toUpperCase());
}

function headingOf(line, subjects) {
  const t = line.text;
  let m = t.match(LABEL);
  if (m && !NOT_TITLE.test(m[1]) && /[a-z]{2}/i.test(tidy(m[1]))) return { kind: "label", title: tidy(m[1]), code: t.match(new RegExp(CODE))?.[0] };
  m = t.match(CODE_FIRST);
  if (m && !NOT_TITLE.test(m[2])) return { kind: "code", title: tidy(m[2]), code: m[1] };
  m = t.match(CODE_LAST);
  if (m) return { kind: "code", title: tidy(m[1]), code: m[2] };
  const plain = tidy(t);
  if (plain && plain.split(/\s+/).length <= 8 && !/[.;?,]/.test(plain) && !UNIT.test(t)) {
    const b = bestSubject(plain, subjects);
    if (b.score >= 0.85) return { kind: "known", title: b.s.name };
  }
  return null;
}

// ── Syllabus ───────────────────────────────────────────────────
function splitSyllabus(pages, subjects) {
  const lines = toLines(tidySyllabus(pages));
  const heads = [];
  lines.forEach((l, i) => { const h = headingOf(l, subjects); if (h) heads.push({ ...h, i }); });

  // A run of coded names on neighbouring lines is the scheme table, not a set of headings
  const row = (h) => h.kind === "code";
  const inTable = new Set();
  for (let a = 0; a < heads.length; a++) {
    let b = a;
    while (b + 1 < heads.length && row(heads[b]) && row(heads[b + 1]) && heads[b + 1].i - heads[b].i <= 2) b++;
    if (b - a >= 2) for (let k = a; k <= b; k++) inTable.add(k);
    a = b;
  }
  const units = lines.map((l, i) => ({ i, n: unitNumber(l.text.match(UNIT)?.[1] || "") })).filter((u) => u.n);
  const nextUnit = (i) => units.find((u) => u.i > i);

  const starts = [];
  heads.forEach((h, k) => {
    if (inTable.has(k)) return;
    if (h.kind === "known") { const u = nextUnit(h.i); if (!u || u.n !== 1 || u.i - h.i > 25) return; }
    const prev = starts[starts.length - 1];
    const between = prev && units.some((u) => u.i > prev.i && u.i < h.i);
    if (prev && !between && (h.i - prev.i <= 6 || nameScore(prev.title, h.title) >= 0.85)) {
      if (h.kind === "label" && prev.kind !== "label") Object.assign(prev, { title: h.title, kind: "label" });
      prev.code = prev.code || h.code;
      return;
    }
    if (prev && between && nameScore(prev.title, h.title) >= 0.85 && nextUnit(h.i)?.n !== 1) return; // running header
    starts.push({ ...h });
  });
  // Units starting again at 1 with no heading in between: still a new subject
  units.forEach((u, k) => {
    if (u.n !== 1 || k === 0) return;
    const before = units[k - 1].i;
    if (!starts.some((s) => s.i > before && s.i <= u.i)) starts.push({ i: u.i, title: "", kind: "none" });
  });
  if (units.length && !starts.some((s) => s.i <= units[0].i)) starts.push({ i: units[0].i, title: "", kind: "none" });
  starts.sort((a, b) => a.i - b.i);
  // "Course Code: CS301" is often printed just above the title
  for (const st of starts) {
    for (let b = 1; b <= 2 && st.i - 1 >= 0; b++) {
      const above = lines[st.i - 1];
      if (above.page !== lines[st.i].page || !/\bcode\b/i.test(above.text)) break;
      st.code = st.code || above.text.match(new RegExp(CODE))?.[0]; st.i--;
    }
  }

  // Whatever little stands above a heading on its page belongs to that subject
  starts.forEach((st, k) => {
    const top = st.i - lines[st.i].at;
    if (st.i - top <= 6 && top > (starts[k - 1]?.i ?? -1) && !lines.slice(top, st.i).some((l) => UNIT.test(l.text))) st.i = top;
  });

  return starts.map((s, k) => ({ ...s, lines: lines.slice(s.i, starts[k + 1]?.i ?? lines.length) }))
    .filter((p) => p.lines.slice(1).reduce((n, l) => n + l.text.length, 0) >= 80)
    .map((p) => ({ title: titleCase(p.title), code: p.code || null, lines: p.lines, units: p.lines.filter((l) => UNIT.test(l.text)).length }));
}

// ── Question papers ────────────────────────────────────────────
const MARKS_LINE = /\b(?:max(?:imum)?|total|full)\.?\s*marks\b|\bmarks\s*[:\-–]\s*\d{2,3}\b|\b(?:time|duration)\s*(?:allowed)?\s*[:\-–]/i;
const QUESTION = /^\s*(?:q(?:uestion|ue|n)?\s*[.\-:]?\s*(?:no\.?\s*)?\d{1,2}\b|\d{1,2}\s*[.)]\s|\(?[a-h]\s*\)\s|[([]\s*[a-hivx]{1,4}\s*[)\]]\s)/i;
const ENDS_MARKS = /[\[(]\s*\d{1,2}(?:\s*\+\s*\d{1,2})*\s*(?:m|marks?)?\s*[\])]\s*$|\s{3,}\d{1,2}\s*$|\d\s*marks?\s*\)?\s*$/i;
const YEAR_LINE = /^\W*(?:(?:end|mid)[\s-]*sem(?:ester)?\s*)?(?:exam(?:ination)?s?\s*)?(?:(?:nov|dec|may|jun|apr|oct|mar|summer|winter|spring|autumn)[a-z./\s-]*)?[,\s-]*((?:19|20)\d{2})(?:\s*[-–/]\s*\d{2,4})?\W*$/i;

function yearOf(text) {
  const now = new Date().getFullYear();
  const clean = text.replace(/\(?\b(?:19|20)\d{2}\s*(?:[-–]\s*\d{2,4}\s*)?\)?\s*(?:pattern|course|scheme|batch|regulations?|syllabus|credit|admission)/gi, " ")
    .replace(/\b(?:pattern|scheme|batch|regulations?|admission)\s*[:\-–(]?\s*(?:19|20)\d{2}/gi, " ");
  const range = clean.match(/\b((?:19|20)\d{2})\s*[-–/]\s*(\d{2}|\d{4})\b/);
  if (range) { const y = Number(range[1]) + (/\b(apr|may|jun|summer|even)/i.test(clean) ? 1 : 0); if (y <= now) return y; }
  const all = [...clean.matchAll(/\b((?:19|20)\d{2})\b/g)].map((m) => Number(m[1])).filter((y) => y >= 1990 && y <= now);
  return all.length ? all[0] : null;
}
function examTypeOf(text) {
  if (/\b(class|unit)\s*test\b/i.test(text)) return "class";
  if (/\b(mid[\s-]*(?:sem|term)\w*|in[\s-]?sem\w*|mse|sessional|internal|periodic|cia)\b/i.test(text)) return "mid";
  if (/\b(end[\s-]*(?:sem|term)\w*|ese|final|semester\s+exam|university\s+exam|degree\s+exam|winter|summer)/i.test(text)) return "end";
  return null;
}

function splitPapers(pages, subjects) {
  const lines = toLines(pages);
  const isQ = (l) => QUESTION.test(l.text) && !/assume|figures? to the right|compulsory|suitable data|calculator/i.test(l.text);
  const starts = new Set();

  // 0. Papers that begin on a fresh page: judged by the page as a whole, since
  // stamps and handwriting often spoil parts of a scanned header
  const heads = new Map(pages.map((p) => [p.page, p.head || ""]));
  const fresh = new Set(pages.filter((p) => pageStartsPaper(p)).map((p) => p.page));
  const inHeader = new Set();
  lines.forEach((l, i) => {
    if (!fresh.has(l.page)) return;
    if (l.at === 0) starts.add(i);
    const top = i - l.at, page = lines.slice(top, top + 26).filter((x) => x.page === l.page);
    const rules = page.reduce((k, x, n) => (/compulsory|remaining|assume|figures?\b.*marks/i.test(x.text) ? n : k), -1);
    if (l.at <= rules || !lines.slice(top, i).some(isQ)) inHeader.add(i);
  });

  // 1. A proper paper header: "Time: 3 Hours  Max. Marks: 70"
  let lastAnchor = -99;
  lines.forEach((l, i) => {
    if (inHeader.has(i) || !MARKS_LINE.test(l.text) || QUESTION.test(l.text)) return;
    // "Time" and "Max Marks" on neighbouring lines are the same header
    const same = lastAnchor >= 0 && i - lastAnchor <= 8 && !lines.slice(lastAnchor, i).some(isQ);
    lastAnchor = i;
    if (same) return;
    let k = i;
    while (k > 0 && lines[k - 1].page === l.page && i - k < 14 && !isQ(lines[k - 1]) && !ENDS_MARKS.test(lines[k - 1].text)) k--;
    starts.add(k);
  });
  // 2. Question banks: a subject or a year on its own line, followed by questions
  lines.forEach((l, i) => {
    if (inHeader.has(i)) return;
    // Still inside a heading that has already started: no question since it began
    if ([...starts].some((s) => i >= s && !lines.slice(s, i).some(isQ))) return;
    const h = headingOf(l, subjects);
    if (!(h && h.kind !== "code") && !YEAR_LINE.test(l.text)) return;
    if (!lines.slice(i + 1, i + 6).some(isQ)) return;
    starts.add(i);
  });
  if (!starts.size && lines.length) starts.add(0);

  const order = [...starts].sort((a, b) => a - b);
  const parts = [];
  let carried = null;
  order.forEach((s, k) => {
    const body = lines.slice(s, order[k + 1] ?? lines.length);
    const firstQ = body.findIndex((l, i) => i > 0 && isQ(l));
    const head = body.slice(0, Math.min(15, firstQ > 0 ? firstQ + 1 : 15));
    const headText = head.map((l) => l.text).join("\n");
    let header = null, title = "", code = headText.match(new RegExp(`\\b${CODE}\\b`))?.[0] || null;
    const found = head.map((l) => headingOf(l, subjects)).filter(Boolean);
    const pick = found.find((h) => h.kind === "label") || found.find((h) => h.kind === "known") || found.find((h) => h.kind === "code");
    if (pick) { title = titleCase(pick.title); code = pick.code || code; }
    if (fresh.has(body[0].page) && body[0].at === 0) {
      const h = readHeader(body.filter((l) => l.page === body[0].page).map((l) => l.text), heads.get(body[0].page), subjects);
      if (h.known || !pick || pick.kind !== "label") title = h.known || h.title || title;
      header = h;
    }
    if (!title && head.length <= 2 && carried) { title = carried.title; code = code || carried.code; } // "2023" under the same subject
    if (title) carried = { title, code };
    const questions = parsePaper(groupPages(body));
    if (!questions.length) return;
    const year = header ? header.year : yearOf(headText);
    const prev = parts[parts.length - 1];
    const first = Number(questions[0].label?.match(/^Q(\d+)/)?.[1] || 0);
    // A repeated page header in the middle of one paper
    if (prev && !header && first > 1 && first >= prev.lastQ && (!title || nameScore(title, prev.title) >= 0.85) && (!year || year === prev.examYear)) {
      prev.lines.push(...body); prev.questions = parsePaper(groupPages(prev.lines));
    } else parts.push({ title, code, lines: body, questions, examYear: year, examType: examTypeOf(headText) || (header?.choice && questions.some((q) => /^Q[67]/.test(q.label || "")) ? "end" : null) });
    const now = parts[parts.length - 1];
    now.lastQ = Math.max(...now.questions.map((q) => Number(q.label?.match(/^Q(\d+)/)?.[1] || 0)));
  });
  return parts;
}

function groupPages(lines) {
  const by = new Map();
  for (const l of lines) {
    const p = by.get(l.page);
    if (p) p.text += `\n${l.text}`; else by.set(l.page, { page: l.page, text: l.text, ...(l.ocr ? { ocr: true } : {}) });
  }
  return [...by.values()];
}

/**
 * Decide the subject. In order of trust: the name printed on the page, a course
 * code we've seen in that subject's files, then what the content talks about.
 * profiles: [{ id, name, text }] where text is what we already hold per subject.
 */
function classify(part, profiles) {
  if (part.title) {
    const b = bestSubject(part.title, profiles);
    if (b.score >= 0.8) return { subjectId: b.s.id, sure: true, reason: `The file says "${part.title}"` };
  }
  const squash = (s) => s.toLowerCase().replace(/[\s-]/g, "");
  if (part.code) {
    const hit = profiles.filter((p) => squash(p.text || "").includes(squash(part.code)));
    if (hit.length === 1) return { subjectId: hit[0].id, sure: true, reason: `Course code ${part.code}` };
  }
  const text = part.questions ? part.questions.map((q) => q.text).join(" ") : part.lines.map((l) => l.text).join(" ");
  const space = new Space([...profiles.map((p) => `${p.name} ${p.text || ""}`), text]);
  const v = space.vec(text);
  const rank = profiles.map((p) => ({ p, s: cos(v, space.vec(`${p.name} ${p.name} ${p.text || ""}`)) })).sort((a, b) => b.s - a.s);
  const [first, second] = rank;
  if (first && first.s >= 0.06 && first.s >= 1.5 * (second?.s || 0)) {
    // "Data Network" for a subject saved as "Computer Networks": the names overlap and the content agrees
    if (part.title && part.questions && (first.p.text || "").length > 200 && first.s >= 0.12 && nameScore(part.title, first.p.name) >= 0.4) return { subjectId: first.p.id, sure: false, reason: `The file says "${part.title}", and the questions match ${first.p.name}` };
    // Otherwise a clear printed name that we don't have beats a guess from content
    if (part.title && part.title.length > 5) return { subjectId: null, sure: false, guessId: first.p.id, reason: `The file says "${part.title}", which isn't one of your subjects` };
    return { subjectId: first.p.id, sure: false, reason: "Guessed from the content" };
  }
  return { subjectId: null, sure: false, reason: part.title ? `The file says "${part.title}", which isn't one of your subjects` : "Couldn't tell from the text" };
}

module.exports = { near, tokens, splitSyllabus, splitPapers, classify, nameScore, groupPages, yearOf, examTypeOf };
