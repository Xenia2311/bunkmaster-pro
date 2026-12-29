/**
 * Exam analysis. No AI and no network: everything here is counting and text
 * similarity over the class's own papers, so every claim can be traced back
 * to a real question. `backtest` measures how well it would have worked.
 */
const STOP = new Set(`a about above after all also am an and any are as at be been before being below between both but by can could did do does
doing down during each few for from further had has have having he her here his how i if in into is it its itself just me more most my no nor not of off on
once only or other our out over own same she should so some such than that the their them then there these they this those through to too under until up
very was we were what when where which while who whom why will with would you your
explain describe define discuss list state write give draw compare differentiate difference differences distinguish derive prove show find calculate
compute determine solve evaluate illustrate elaborate enlist mention outline justify comment note notes short brief briefly detail details detailed
suitable example examples neat diagram diagrams labelled help using use used following terms term question answer marks mark various different types
type concept concepts meaning mean means suppose given consider let assume advantages disadvantages importance important need any two three four five
one six level levels technique techniques method methods respect context working work works along clearly appropriate`.split(/\s+/));

const stems = new Map(); // the same few thousand words come up again and again
function stem(w) {
  let s = stems.get(w);
  if (s === undefined) { if (stems.size > 50000) stems.clear(); stems.set(w, (s = stemWord(w))); }
  return s;
}
function stemWord(w) {
  if (w.length <= 3) return w;
  const rules = [["isations", "ize"], ["izations", "ize"], ["isation", "ize"], ["ization", "ize"], ["ational", "ate"], ["ations", "ate"], ["ation", "ate"],
    ["encies", "ent"], ["ences", "ent"], ["ence", "ent"], ["ency", "ent"], ["ising", "ize"], ["izing", "ize"], ["ised", "ize"], ["ized", "ize"], ["ies", "y"]];
  for (const [s, r] of rules) if (w.endsWith(s) && w.length - s.length >= 3) { w = w.slice(0, -s.length) + r; break; }
  if (w.endsWith("sses")) w = w.slice(0, -2);
  else if (/[^su]s$/.test(w)) w = w.slice(0, -1);
  if (w.endsWith("ing") && w.length > 6) w = w.slice(0, -3);
  else if (w.endsWith("ed") && w.length > 5) w = w.slice(0, -2);
  if (/([bdfglmnprt])\1$/.test(w) && w.length > 4 && !/ll$/.test(w)) w = w.slice(0, -1);
  return w.replace(/e$/, "").replace(/y$/, "i");
}

function words(text) {
  return text.toLowerCase().replace(/[’']/g, "").replace(/\be\s*-\s*r\b/g, "er").replace(/\ber\s+(?:diagram|model)s?/g, "er erdiagram").replace(/b\s*\+\s*-?\s*tree/g, "bplustree bplusnode").replace(/b\s*-\s*tree/g, "btree btreenode")
    .replace(/c\+\+/g, "cplusplus").replace(/[^a-z0-9]+/g, " ").split(" ")
    .filter((w) => w && !STOP.has(w) && (w.length > 1) && !/^\d+$/.test(w));
}

/** "Two Phase Locking (2PL)" teaches us that 2PL means two phase locking */
function acronyms(texts) {
  const map = new Map();
  for (const t of texts) {
    for (const m of t.matchAll(/((?:[A-Za-z0-9]+[\s-]+){1,6}[A-Za-z0-9]+)\s*\(([A-Z0-9]{2,6})\)/g)) {
      const ws = m[1].split(/[\s-]+/), key = m[2].toLowerCase();
      const tail = ws.slice(-key.length);
      const initials = tail.map((w) => w[0].toLowerCase()).join("");
      const same = initials === key || (/^\d/.test(key) && initials.slice(1) === key.slice(1));
      if (same) map.set(key, tail.join(" "));
    }
  }
  return map;
}

class Space {
  /** `subject` words ("database", "dbms") appear everywhere and say nothing about the topic */
  constructor(texts, subject = "") {
    this.acr = acronyms(texts);
    const own = words(subject);
    const initials = subject.split(/\s+/).filter((w) => /^[A-Za-z]/.test(w) && !/^(and|of|the|for|to|in)$/i.test(w)).map((w) => w[0].toLowerCase()).join("");
    this.skip = new Set([...own, initials, ...(own.includes("database") || own.includes("dbms") ? ["dbms", "database", "system"] : [])].map(stem));
    this.df = new Map(); this.n = 0;
    this.memo = new Map();
    for (const t of texts) {
      this.n++;
      for (const f of new Set(this.features(t))) this.df.set(f, (this.df.get(f) || 0) + 1);
    }
  }
  features(text) {
    const known = this.memo.get(text);
    if (known) { this.memo.delete(text); return known; } // counted once, then used once more by vec()
    const out = this.read(text);
    if (this.memo.size < 8000) this.memo.set(text, out);
    return out;
  }
  read(text) {
    const ws = words(text).flatMap((w) => (this.acr.has(w) ? words(this.acr.get(w)) : [w])).map(stem).filter((w) => !this.skip.has(w));
    const out = [...ws];
    for (let i = 0; i < ws.length - 1; i++) out.push(`${ws[i]}_${ws[i + 1]}`);
    return out;
  }
  vec(text) {
    const tf = new Map();
    for (const f of this.features(text)) tf.set(f, (tf.get(f) || 0) + 1);
    let norm = 0;
    for (const [f, c] of tf) {
      // A word seen only once ("hospital" in one ER question) can't link two questions,
      // so it shouldn't push similar ones apart either
      const once = (this.df.get(f) || 0) <= 1 ? 0.35 : 1;
      const w = once * (1 + Math.log(c)) * (Math.log((this.n + 1) / ((this.df.get(f) || 0) + 1)) + 0.6) * (f.includes("_") ? 0.6 : 1);
      tf.set(f, w); norm += w * w;
    }
    norm = Math.sqrt(norm) || 1;
    for (const [f, w] of tf) tf.set(f, w / norm);
    return tf;
  }
}
function cos(a, b) {
  if (a.size > b.size) [a, b] = [b, a];
  let s = 0;
  for (const [f, w] of a) { const v = b.get(f); if (v) s += w * v; }
  return s;
}

/**
 * Same, but wary of coincidences: "RAID levels" and "levels of abstraction"
 * share one word, which isn't enough unless that word is the whole question
 * or is what both questions open with.
 */
const plain = (v) => [...v.keys()].filter((f) => !f.includes("_"));
function alike(a, b) {
  const pa = plain(a), pb = plain(b);
  const shared = pa.filter((f) => b.has(f)).length;
  return cos(a, b) * (shared === 1 && Math.min(pa.length, pb.length) > 1 && pa[0] !== pb[0] ? 0.55 : 1);
}

const SAME = 0.3; // average similarity at which two questions count as one topic

/** Average-link agglomerative clustering */
function cluster(items) {
  const sim = items.map((a) => items.map((b) => alike(a.vec, b.vec)));
  let groups = items.map((_, i) => [i]);
  for (;;) {
    let best = SAME, pair = null;
    for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) {
      let s = 0;
      for (const a of groups[i]) for (const b of groups[j]) s += sim[a][b];
      s /= groups[i].length * groups[j].length;
      if (s > best) { best = s; pair = [i, j]; }
    }
    if (!pair) break;
    groups[pair[0]] = groups[pair[0]].concat(groups[pair[1]]);
    groups.splice(pair[1], 1);
  }
  const describe = (g) => {
    const central = [...g].sort((a, b) => g.reduce((s, x) => s + sim[b][x], 0) - g.reduce((s, x) => s + sim[a][x], 0) || items[a].text.length - items[b].text.length)[0];
    return { items: g.map((i) => items[i]), central: items[central] };
  };
  // Two groups that would carry the same name are the same topic to a student
  const byName = new Map();
  for (const g of groups) {
    const name = words(titleOf(describe(g).central.text)).map(stem).sort().join(" ") || String(g[0]);
    byName.set(name, (byName.get(name) || []).concat(g));
  }
  return [...byName.values()].map(describe);
}

const LEAD = /^(?:(?:what|why|how|when|which)\s+(?:is|are|do|does|did|you|mean|meant|by|the|a|an)\b\s*|(?:explain|describe|define|discuss|list|state|write|give|draw|compare|differentiate|distinguish|derive|prove|show|find|illustrate|elaborate|enlist|mention|outline|justify|construct|design)\b\s*|(?:and|between|in|on|brief|briefly|detail|short|note|notes|the|a|an|any(?: two| three| four| five)?|following|with|concept|of|working|need|for|importance|various|different|types|do|you|mean|by|neat|diagram|suitable|example|about|its|terms?)\b[\s,:]*)/i;

/** A short readable name taken from the question itself */
function titleOf(text) {
  let t = text.replace(/\([^)]*\/[^)]*\)/g, "").trim(), prev;
  do { prev = t; t = t.replace(LEAD, "").replace(/^[\s,.:;?-]+/, ""); } while (t !== prev && t);
  t = t.split(/[.?!;:]\s|[.?!;:]$|\s+(?:with (?:a |an |the |suitable |neat |example|help|diagram)|using a suitable|in detail|in brief|also\b|and (?:explain|discuss|describe|list|state|give|write|draw)\b)/i)[0].trim();
  if (t.length < 4) t = text;
  // "Cosine similarity for A=[1 3 6 7] and …" is the topic "Cosine similarity"
  t = t.replace(/\s+(?:for|of|between|from)\s+(?:the\s+)?(?:points?\s+|vectors?\s+|sets?\s+)?(?:[A-Za-z]\s*=|[([{]?\d[\d.,()\s]*\s+and\b|[([{]\s*-?\d).*$/i, "") || t;
  const ws = t.split(/\s+/);
  t = ws.length > 10 ? `${ws.slice(0, 10).join(" ").replace(/[\s,]+(?:and|of|the|in|for|to|a|an|with|or|is|are)$/i, "")}…` : t;
  return t.charAt(0).toUpperCase() + t.slice(1).replace(/,$/, "");
}

const paperKey = (d) => d.examYear || 0;

/** papers: [{id,title,examYear,examType,createdAt,questions:[{id,label,text,marks}]}], newest first */
function buildTopics(papers, space) {
  const items = papers.flatMap((p, age) => p.questions.map((q) => ({ ...q, paper: p, age, vec: space.vec(q.text) }))).filter((q) => q.vec.size);
  // Newer papers count for more: each step back in time is worth 85%
  const weights = papers.map((_, age) => 0.85 ** age);
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  const allMarks = items.map((q) => q.marks).filter((m) => m !== null);
  const typical = allMarks.length ? allMarks.reduce((a, b) => a + b, 0) / allMarks.length : 1;

  return cluster(items).map(({ items: qs, central }) => {
    const ages = [...new Set(qs.map((q) => q.age))];
    const recurrence = ages.reduce((s, a) => s + weights[a], 0) / total;
    const marked = qs.filter((q) => q.marks !== null);
    const perPaper = marked.length ? marked.reduce((s, q) => s + q.marks, 0) / new Set(marked.map((q) => q.age)).size : null;
    return {
      title: titleOf(central.text), central, questions: qs, papersCount: ages.length, recurrence,
      marksPerPaper: perPaper, score: recurrence * (perPaper ?? typical), lastSeenAge: Math.min(...ages),
    };
  }).sort((a, b) => b.score - a.score || b.papersCount - a.papersCount);
}

function likelihood(t, paperCount) {
  if (paperCount < 3) return "unknown"; // two papers can't show a pattern
  if (t.papersCount >= 2 && t.recurrence >= 0.6) return "high";
  if (t.papersCount >= 2 && t.recurrence >= 0.33) return "medium";
  return "low";
}

const choose = (n, k) => { let r = 1; for (let i = 0; i < k; i++) r *= (n - i) / (i + 1); return r; };

/**
 * Hide a paper, predict it from the older ones, and count how many of its
 * marks our top topics would have covered. Compared with studying the same
 * number of past topics picked at random, so the number can't flatter itself.
 */
function backtest(papers, corpus, subject, topN = 10) {
  const runs = [];
  for (let i = 0; i < Math.min(3, papers.length - 2); i++) {
    const target = papers[i], older = papers.slice(i + 1);
    const space = new Space([...older.flatMap((p) => p.questions.map((q) => q.text)), ...corpus], subject);
    const topics = buildTopics(older, space);
    const k = Math.min(topN, topics.length);
    let covered = 0, random = 0, all = 0;
    for (const q of target.questions) {
      const m = q.marks ?? 1, v = space.vec(q.text);
      all += m;
      const hits = topics.map((t) => t.questions.reduce((s, x) => s + alike(v, x.vec), 0) / t.questions.length >= SAME);
      if (hits.slice(0, k).some(Boolean)) covered += m;
      const h = hits.filter(Boolean).length;
      if (h) random += m * (1 - (topics.length - h >= k ? choose(topics.length - h, k) / choose(topics.length, k) : 0));
    }
    if (all) runs.push({ paperId: target.id, title: target.title, examYear: target.examYear, covered: Math.round((covered / all) * 100), random: Math.round((random / all) * 100), topicsUsed: k, topicsKnown: topics.length });
  }
  if (!runs.length) return null;
  const avg = (f) => Math.round(runs.reduce((s, r) => s + r[f], 0) / runs.length);
  return { runs, covered: avg("covered"), random: avg("random"), topN };
}

/**
 * Topics to study that no past question covers: from the syllabus if there is
 * one, otherwise from the headings in the notes. This is what makes a plan
 * possible when a subject has no past papers.
 */
function otherTopics({ space, units, asked, passageVecs, hasPapers, preparedKeys }) {
  const make = (source, title, unit, readFrom) => {
    const key = `${source}:${words(title).map(stem).sort().join(" ") || title.toLowerCase()}`;
    return { id: key, title: title.charAt(0).toUpperCase() + title.slice(1), source, unit, readFrom, likelihood: "unasked", prepared: preparedKeys.has(key), preparedAt: preparedKeys.get(key) || 0, questions: [], papersCount: 0, marksPerPaper: null };
  };
  const show = (p) => ({ documentId: p.documentId, title: p.title, kind: p.kind, page: p.page, snippet: p.text.slice(0, 260) });
  const out = new Map();
  const add = (t) => { if (!out.has(t.id)) out.set(t.id, t); };

  if (units.length) {
    for (const u of units) for (const name of u.topics) {
      const v = space.vec(name);
      if (!v.size) continue;
      const covered = asked.some((q) => { let s = 0; for (const [f, w] of v) if (!f.includes("_") && q.vec.has(f)) s += w * w; return s >= 0.35; });
      if (covered) continue;
      const found = passageVecs.map((p) => ({ p, s: cos(v, p.vec) })).filter((x) => x.s >= 0.12).sort((a, b) => b.s - a.s).slice(0, 3);
      add(make("syllabus", name, u.name, found.map((x) => show(x.p))));
    }
    return [...out.values()].slice(0, 200);
  }
  if (hasPapers) return [];
  let last = null;
  for (const p of passageVecs) {
    // Files read by an older version have no headings: fall back to the page's opening words
    const title = p.heading || `${p.text.split(/\s+/).slice(0, 6).join(" ").replace(/[,.:;]+$/, "")}…`;
    if (title === last) continue;
    last = title;
    add(make("notes", title, null, [show(p)]));
  }
  // A long book has hundreds of headings; take an even spread
  const all = [...out.values()], max = 60;
  return all.length <= max ? all : all.filter((_, i) => Math.floor((i * max) / all.length) !== Math.floor(((i - 1) * max) / all.length));
}

function analyse({ subject = "", papers, passages, syllabus, prepared = new Map(), preparedKeys = new Map() }) {
  if (prepared instanceof Set) prepared = new Map([...prepared].map((id) => [id, 0]));
  papers = papers.filter((p) => p.questions.length)
    .sort((a, b) => paperKey(b) - paperKey(a) || new Date(b.createdAt) - new Date(a.createdAt));
  const corpus = passages.slice(0, 3000).map((p) => p.text);
  const space = new Space([...papers.flatMap((p) => p.questions.map((q) => q.text)), ...corpus], subject);
  const topics = buildTopics(papers, space);
  const passageVecs = passages.map((p) => ({ ...p, vec: space.vec(p.text) }));
  const units = syllabus.map((u) => ({ ...u, vec: space.vec(`${u.title} ${u.topics.join(" ")} ${u.text}`), marks: 0, questions: 0 }));

  const out = topics.map((t) => {
    const probe = space.vec(t.questions.map((q) => q.text).join(" "));
    const found = passageVecs.map((p) => ({ p, s: cos(probe, p.vec) })).filter((x) => x.s >= 0.13).sort((a, b) => b.s - a.s).slice(0, 3);
    let unit = null, best = 0.06;
    for (const u of units) { const s = cos(probe, u.vec); if (s > best) { best = s; unit = u; } }
    if (unit) { unit.questions += t.questions.length; unit.marks += t.questions.reduce((s, q) => s + (q.marks || 0), 0); }
    const questions = [...t.questions].sort((a, b) => a.age - b.age).map((q) => ({
      id: q.id, label: q.label, text: q.text, marks: q.marks,
      paper: { id: q.paper.id, title: q.paper.title, examYear: q.paper.examYear }, prepared: prepared.has(q.id),
    }));
    return {
      id: t.central.id, title: t.title, likelihood: likelihood(t, papers.length), papersCount: t.papersCount,
      inLatest: t.lastSeenAge === 0, score: Math.round(t.score * 100) / 100,
      marksPerPaper: t.marksPerPaper === null ? null : Math.round(t.marksPerPaper * 10) / 10,
      unit: unit ? unit.name : null, questions, source: "papers", questionIds: questions.map((q) => q.id), prepared: questions.every((q) => q.prepared),
      preparedAt: Math.max(0, ...questions.map((q) => prepared.get(q.id) || 0)),
      readFrom: found.map(({ p }) => ({ documentId: p.documentId, title: p.title, kind: p.kind, page: p.page, snippet: p.text.slice(0, 260) })),
    };
  });

  const asked = topics.flatMap((t) => t.questions);
  const others = otherTopics({ space, units, asked, passageVecs, hasPapers: papers.length > 0, preparedKeys });
  const neverAsked = papers.length ? others.map((t) => ({ unit: t.unit, name: t.title })) : [];

  const totals = papers.map((p) => p.questions.reduce((s, q) => s + (q.marks || 0), 0));
  const markCounts = new Map();
  for (const p of papers) for (const q of p.questions) if (q.marks) markCounts.set(q.marks, (markCounts.get(q.marks) || 0) + 1);
  const unitMarks = units.reduce((s, u) => s + u.marks, 0);

  return {
    papers: papers.map((p, i) => ({ id: p.id, title: p.title, examYear: p.examYear, examType: p.examType, questions: p.questions.length, marksFound: totals[i] })),
    enoughPapers: papers.length >= 3,
    topics: out,
    otherTopics: others,
    basis: papers.length ? "papers" : units.length ? "syllabus" : passages.length ? "notes" : null,
    pattern: {
      questionsPerPaper: papers.length ? Math.round(papers.reduce((s, p) => s + p.questions.length, 0) / papers.length) : 0,
      marks: [...markCounts].map(([marks, count]) => ({ marks, perPaper: Math.round((count / papers.length) * 10) / 10 })).sort((a, b) => a.marks - b.marks),
      withoutMarks: papers.reduce((s, p) => s + p.questions.filter((q) => q.marks === null).length, 0),
    },
    units: units.map((u) => ({ name: u.name, title: u.title, questions: u.questions, share: unitMarks ? Math.round((u.marks / unitMarks) * 100) : null })),
    neverAsked: neverAsked.slice(0, 40),
    noNotes: passages.length ? out.filter((t) => !t.readFrom.length).map((t) => t.id) : [],
    backtest: backtest(papers, corpus.slice(0, 600), subject),
  };
}

module.exports = { analyse, Space, cos, titleOf, words, stem };
