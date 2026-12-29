/**
 * Reading the header of a scanned question paper. The page is read twice
 * (once normally, once with the table's ruled lines removed); words that
 * survive in both readings, or that the questions also use, are trusted.
 */
const DOWNLOAD = /own?.?[l1i]o?a?d/i; // "Downloaded at: 16-12-2025" is the date of printing, not of the exam
const MAIN_Q = /^[^A-Za-z0-9]*q(?:uestion)?\s*[.\-]?\s*(?:no\.?\s*)?(\d)(?!\d)/i;
const RULES = /compulsory|remaining|attempt any (?:four|five)|solve any four|figures?\b.*\bright|assume|suitable data/i;
const SIGNS = [
  [/bachelor\s+of|\bb\.?\s*tech\b|\bm\.?\s*tech\b|\bb\.?\s*e\.?\b\s*\(/i, 1],
  [/examination\s*[:;\-–]?\s*[a-z]{3,9}/i, 1], [/subject\s*name/i, 2], [/day\s*&\s*date/i, 2], [/max\.?\s*,?\s*marks?/i, 1], [/semester/i, 1],
  [/(?:question|q)\W{0,3}(?:no\.?)?\s*[1Il!]\s*\.?\s*(?:is)?\W{0,3}compu/i, 3],
  [/(?:attempt|solve|answer)\s+any\s+(?:four|five|4|5)\b.*(?:q\W{0,2}2|no|remaining|questions)/i, 2],
  [/^\W*(?:notes?|instructions?)\s*[:\-]/im, 1],
];
const firstQuestion = (lines) => { for (const l of lines) { const m = !RULES.test(l) && l.match(MAIN_Q); if (m) return Number(m[1]); } return null; };

function pageStartsPaper(page) {
  const lines = page.text.split(/\r?\n/).filter((l) => l.trim());
  const q = firstQuestion(lines);
  if (q && q >= 3) return false; // Q.2 is allowed: a stamp can hide "Q.1"
  const top = [...lines.slice(0, 26), ...(page.head || "").split(/\r?\n/).slice(0, 30)].join("\n");
  const score = SIGNS.reduce((n, [re, w]) => n + (re.test(top) ? w : 0), 0);
  return score >= 5;
}

const MONTHS = "jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec";
function yearFrom(lines) {
  const now = new Date().getFullYear(), ok = (y) => (y >= 1990 && y <= now ? y : null);
  const text = lines.filter((l) => !DOWNLOAD.test(l)).join("\n");
  const named = text.match(new RegExp(`(?:${MONTHS}|summer|winter)[a-z]*[\\s,.\\-–«:]*((?:19|20)\\d{2})\\b`, "i"));
  if (named && ok(Number(named[1]))) return Number(named[1]);
  const date = text.match(/\b\d{1,2}\s*[/.\-]\s*\d{1,2}\s*[/.\-]\s*((?:19|20)\d{2})\b/) || text.match(/(?:^|\D)\d{1,2}\s*\/\s*((?:19|20)\d{2})\b/);
  return date ? ok(Number(date[1])) : null;
}

const STOP = new Set(`bachelor technology information engineering tech examination exam january february march april may june july august september october november december
jan feb mar apr jun jul aug sep sept oct nov dec monday tuesday wednesday thursday friday saturday sunday day date semester subject name time code max marks mark hours hour duration
am pm to of the and for in on instructions instruction note notes downloaded at is no question questions compulsory elective ds ai it enc ce cst fresh repeater regular winter summer
subjed subjet sem wo right figures indicate full each any all from out attempt solve answer`.split(/\s+/));

/** lines: the page's text; head: the second reading of its top part */
function readHeader(lines, head, subjects) {
  const { tokens, near } = require("./split");
  const upTo = (ls) => { const k = ls.findIndex((l) => RULES.test(l) || MAIN_Q.test(l) || /^\W*[a-h]\s*\)\s/.test(l)); return ls.slice(0, k < 0 ? 14 : Math.min(k, 26)); };
  const top = upTo(lines), again = upTo((head || "").split(/\r?\n/).filter((l) => l.trim()));
  // A header squeezed between the instructions: "Q.1 is compulsory   Artificial Intelligence"
  const rulesText = [...lines.slice(0, 26), ...(head || "").split(/\r?\n/)].filter((l) => !MAIN_Q.test(l) || RULES.test(l));
  const words = (ls) => ls.filter((l) => !DOWNLOAD.test(l)).flatMap((l) => l.match(/[A-Za-z0-9][A-Za-z0-9+]*/g) || []);
  const glued = (ls) => ls.join(" ").toLowerCase().replace(/[^a-z]/g, "");
  const seen = tokens(words([...top, ...again]).join(" ")), run = glued([...top, ...again]);

  // 1. One of the subjects we know, even with a letter wrong or a word missing
  const lab = /\b(lab|laboratory|practicals?)\b/i;
  const scored = subjects.map((s) => {
    const want = tokens(s.name).filter((w) => !/^\d$/.test(w));
    const hit = want.filter((w) => seen.some((x) => near(w, x)) || (w.length >= 5 && run.includes(w))).length;
    const lone = want.length === 1 && want[0].length < 5;
    return { s, hit, share: want.length && !lone ? hit / want.length : 0 };
  }).filter((x) => x.share >= 0.7 && lab.test(x.s.name) === lab.test([...top, ...again].join(" "))).sort((a, b) => b.share - a.share || b.hit - a.hit);
  const clear = scored[0] && !(scored[1] && scored[1].share === scored[0].share && scored[1].hit === scored[0].hit);

  // 2. Otherwise the printed name, keeping only words we can trust
  const body = new Set(tokens(lines.slice(top.length).join(" ")));
  const inBody = (w) => [...body].some((x) => x.length >= 4 && near(w.toLowerCase(), x));
  const clean = (ls) => words(ls).filter((w) => (/^[A-Z][A-Za-z]+$/.test(w) || /^\d[A-Z]$/.test(w)) && !STOP.has(w.toLowerCase()));
  const a = clean(top), b = clean(again);
  const title = [...new Set((b.length ? b : a).filter((w) => {
    const other = (b.length ? a : b).some((x) => x.toLowerCase() === w.toLowerCase());
    return other || (w.length >= 4 && inBody(w));
  }))].slice(0, 6).join(" ");
  // "Q.1 compulsory, any four of Q.2 to Q.7" is an end-semester paper, not a class test
  const choice = /any\s+(?:four|five|4|5)\b/i.test(rulesText.join("\n"));
  return { known: clear ? scored[0].s.name : "", title, year: yearFrom([...again, ...top]), choice };
}
module.exports = { pageStartsPaper, readHeader };
