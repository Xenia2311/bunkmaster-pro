/**
 * Turn the words of a class timetable into lectures and labs.
 *
 * Expected layout: days down one side, times along the other, and in each box the
 * subject's short name with the teacher's initials ("DBMS SCC"). Lab boxes name a
 * batch and, in a corner, the teacher and the room ("B1 DBMS AB  SCC Lab"). The full
 * names of subjects and teachers are listed below the table. Everything is a
 * suggestion: a class rep checks it before anything is saved.
 */
const START = [510, 570, 630, 690, 750, 795, 855, 915, 975]; // 08:30 … 16:15, minutes; 4 is the break
const DAYS = [/^mon/i, /^tue/i, /^wed/i, /^thu/i, /^fri/i, /^sat/i];
const TITLE = /^(?:prof|prot|dr|mr|ms|mrs|miss|er|asst|assoc)\b\.?/i;
const ROOM = /\b(?:room|rm|r|lh|cr|hall|class\s*room)\s*(?:no)?\s*[-.:]?\s*([a-z]?-?\d{1,4}[a-z]?)\b/i;
const BATCH = /\b(?:batch|b)\s*[-.:]?\s*([1-4]|iv|i{1,3})\b\s*[-:.)]*/gi;
const NUM = { i: 1, ii: 2, iii: 3, iv: 4 };
const squash = (s) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
const looks = { O: "0", Q: "0", D: "0", I: "1", L: "1", S: "5", B: "8", Z: "2", G: "6" };
const shape = (s) => squash(s).replace(/[OQDILSBZG]/g, (c) => looks[c]);

function edits(a, b) {
  if (Math.abs(a.length - b.length) > 1) return 9;
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { let prev = row[0]; row[0] = i; for (let j = 1; j <= b.length; j++) { const t = row[j]; row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; } }
  return row[b.length];
}
/** The known short name a scanned word stands for */
function match(word, known) {
  const w = squash(word);
  if (!w) return null;
  const exact = known.find((k) => squash(k) === w) || known.find((k) => shape(k) === shape(w));
  if (exact) return exact;
  const near = w.length >= 3 ? known.filter((k) => squash(k).length >= 3 && edits(squash(k), w) === 1) : [];
  return near.length === 1 ? near[0] : null;
}

function startOf(text) {
  const m = text.replace(/[oO](?=\d)|(?<=\d)[oO]/g, "0").match(/(\d{1,2})\s*[:.,;]\s*(\d{2})/) || text.match(/^\s*(\d{1,2})()\s*(?:am|pm|-|to)/i);
  if (!m) return null;
  let h = Number(m[1]); const min = Number(m[2] || 0);
  if (h > 23 || min > 59) return null;
  if (h < 8) h += 12;
  const t = h * 60 + min, i = START.reduce((b, s, k) => (Math.abs(s - t) < Math.abs(START[b] - t) ? k : b), 0);
  return Math.abs(START[i] - t) <= 20 ? i : null;
}
const dayOf = (text) => { const t = text.replace(/[^a-z]/gi, ""); return t.length <= 9 ? DAYS.findIndex((d) => d.test(t)) : -1; };

/** Words → lines of text, top to bottom */
function toLines(words) {
  const rows = [];
  for (const w of [...words].sort((a, b) => (a.y0 + a.y1) - (b.y0 + b.y1))) {
    const mid = (w.y0 + w.y1) / 2, row = rows.find((r) => Math.abs(r.mid - mid) < Math.max(5, (w.y1 - w.y0) * 0.55));
    if (row) { row.words.push(w); row.mid = (row.mid * (row.words.length - 1) + mid) / row.words.length; } else rows.push({ mid, words: [w] });
  }
  return rows.sort((a, b) => a.mid - b.mid).map((r) => {
    let line = "", end = null;
    for (const w of r.words.sort((a, b) => a.x0 - b.x0)) { line += end === null ? "" : w.x0 - end > (w.y1 - w.y0) * 1.6 ? "   " : " "; line += w.text; end = w.x1; }
    return { y: r.mid, text: line.trim(), x0: r.words[0].x0 };
  });
}

// ── The list of full names below the table ─────────────────────
const isShort = (s) => /^[A-Z][A-Za-z&./-]{0,8}(?:\s?-?\s?(?:I{1,3}|IV|\d))?$/.test(s) && (s === s.toUpperCase() || /^[A-Z][a-z]?[A-Z]/.test(s)) && !/^(SR|NO|SUBJECT|CODE|NAME|FACULTY|TEACHER|LAB|BREAK|LUNCH)$/i.test(s);
const tidy = (s) => s.replace(/^[\s\-–:=.,()]+|[\s\-–:=,(]+$/g, "").replace(/\s+/g, " ").trim();
function pairsIn(line) {
  const out = [];
  // "DBMS - Database Management Systems   AB : Prof. Anita Bhosle"
  const re = /(?:^|\s{2,}|[,;|]\s*|\d[.)]\s*)\(?([A-Z][A-Za-z&/]{0,8}(?:\s?-\s?(?:I{1,3}|IV)\b)?)\)?\s*(?:[-–—:=]+>?|\s{3,})\s*([A-Z][A-Za-z.,&()'/ -]*?)(?=\s{3,}|\s*[;|]|,\s*[A-Z]{2,8}\s*[-–:=]|\s+[A-Z][A-Z&]{1,7}\s*[-–:=]\s*[A-Z]|$)/g;
  for (const m of line.matchAll(re)) if (isShort(m[1]) && tidy(m[2]).length >= 4 && !isShort(tidy(m[2]))) out.push([m[1], tidy(m[2])]);
  // "Database Management Systems (DBMS)"
  for (const m of line.matchAll(/([A-Z][A-Za-z.&' -]{4,70}?)\s*\(\s*([A-Z][A-Z&]{1,8})\s*\)/g)) out.push([m[2], tidy(m[1])]);
  return out;
}
const acronym = (short, full) => { const w = full.replace(TITLE, "").match(/[A-Za-z]+/g) || []; const all = w.map((x) => x[0].toUpperCase()).join(""), big = w.filter((x) => !/^(and|of|the|for|to|in)$/i.test(x)).map((x) => x[0].toUpperCase()).join(""); return [all, big].includes(squash(short)); };

function legendOf(lines, rows, usage) {
  const subjects = new Map(), teachers = new Map(), taught = new Map();
  let about = "";
  const put = (short, full) => {
    // "OM: Discrete Mathematics" must be DM
    const say = full.replace(/^prot\b/i, "Prof"), key = squash(short), u = usage.get(key) || { first: 0, later: 0 };
    const isTeacher = TITLE.test(full) || (about === "teacher" && !acronym(short, full)) || (u.later > u.first) || (about === "teacher" && u.later >= u.first);
    const to = isTeacher ? teachers : subjects;
    if (!to.has(key)) to.set(key, { short: short.replace(/\s+/g, " "), name: say });
  };
  const topic = (t) => { if (/\b(faculty|teachers?|staff|instructor|professor)\b/i.test(t) && !/\b(subject|course)\b/i.test(t)) about = "teacher"; else if (/\b(subjects?|courses?)\b/i.test(t) && !/\b(faculty|teacher)\b/i.test(t)) about = "subject"; };
  for (const l of lines) { if (!/[-:=–]\s*[A-Z][a-z]/.test(l)) topic(l); for (const [a, b] of pairsIn(l)) put(a, b); }
  // A second table: Sr | Code | DBMS | Database Management Systems | Prof. Anita Bhosle | AB
  for (const cells of rows) {
    const c = cells.map((t) => tidy(t.replace(/\n/g, " ")).replace(/^0(?=[A-Za-z]{1,5}$)/, "O").replace(/^[a-z]{2,4}$/, (x) => x.toUpperCase())).filter(Boolean); // "0S" is OS
    c.forEach((t) => pairsIn(t).forEach(([a, b]) => put(a, b)));
    const shorts = c.filter(isShort), longs = c.filter((t) => !isShort(t) && /[a-z]{3}|[A-Z]{4,}\s[A-Z]/.test(t) && !/^\d/.test(t) && !/^(subject|faculty|teacher|course|name|abbr)/i.test(t));
    if (!shorts.length || !longs.length) continue;
    const teacher = longs.find((t) => TITLE.test(t)) || (longs.length > 1 ? longs[longs.length - 1] : null), subject = longs.find((t) => t !== teacher);
    const only = shorts.length === 1 && teacher && subject && !acronym(shorts[0], subject);
    const tShort = only ? shorts[0] : teacher && (shorts.find((s) => s !== shorts[0] || !subject) || null), sShort = subject && shorts.find((s) => s !== tShort);
    if (subject && sShort && !subjects.has(squash(sShort))) subjects.set(squash(sShort), { short: sShort, name: subject });
    if (teacher) {
      const name = tidy(teacher.replace(/\(\s*[A-Z]{1,5}\s*\)/, "")), ts = tShort || teacher.match(/\(\s*([A-Z]{1,5})\s*\)/)?.[1];
      if (ts && !teachers.has(squash(ts))) teachers.set(squash(ts), { short: ts, name });
      if (sShort) taught.set(squash(sShort), { name, short: ts || null });
    }
  }
  // One letter away from the initials of its own full name: the scan misread it
  for (const map of [subjects, teachers]) for (const v of map.values()) {
    const big = (v.name.replace(TITLE, "").match(/[A-Za-z]+/g) || []).filter((x) => !/^(and|of|the|for|to|in)$/i.test(x)).map((x) => x[0].toUpperCase()).join("");
    if (big.length === squash(v.short).length && big !== squash(v.short) && shape(big) === shape(v.short)) v.short = big;
  }
  return { subjects, teachers, taught };
}

// ── One box ────────────────────────────────────────────────────
const SKIP = /^(LAB|LABS|PRACTICAL|PR|TH|THEORY|LECTURE|LEC|BATCH|ROOM|FLOOR|AND|TO|HRS?|AM|PM|ND|RD|ST|TUT|TUTORIAL)$/i;
function readBox(text, subjectShorts, teacherShorts) {
  const flat = text.replace(/\n/g, "  ").replace(/[|_[\]{}]/g, " ").trim()
    // A batch the scan glued to the subject or read twice: "B3CN", "B10OS", "B3ICN", "B82 OS"
    .replace(/(^|\s)[B8]{1,2}\s?([1-4Il])([A-Za-z0-9]{0,8})(?=\s|$)/g, (all, gap, n, rest) => {
      const b = `${gap}B${/[Il]/.test(n) ? 1 : n}`, s = rest && (match(rest, subjectShorts) || match(rest.slice(1), subjectShorts));
      return match(all, subjectShorts) || (rest && !s) ? all : `${b} ${s || ""}`;
    });
  if (!flat || /^(break|lunch|recess|-+|—+|x+|free|library|off)$/i.test(flat.replace(/\s/g, ""))) return [];
  const marks = [...flat.matchAll(BATCH)].map((m) => ({ at: m.index, end: m.index + m[0].length, batch: NUM[m[1].toLowerCase()] || Number(m[1]) }));
  const parts = [];
  if (!marks.length) parts.push({ batches: [null], text: flat });
  else {
    // "B1, B2 DBMS": neighbouring marks share what follows. Some colleges write the batch last.
    const before = flat.slice(0, marks[0].at).trim(), after = flat.slice(marks[marks.length - 1].end).trim();
    const last = before.length > 1 && after.length < 2;
    let held = [], from = 0;
    marks.forEach((m, i) => {
      const next = marks[i + 1], body = last ? flat.slice(from, m.at) : flat.slice(m.end, next ? next.at : flat.length);
      held.push(m.batch);
      if (/[A-Za-z]{2}/.test(body)) { parts.push({ batches: held, text: (!last && !parts.length && before ? `${before} ` : "") + body }); held = []; }
      from = m.end;
    });
    if (held.length && parts.length) parts[parts.length - 1].batches.push(...held);
  }

  const out = [];
  for (const p of parts) {
    let ahead = null, t = p.text, room = null, lab = p.batches[0] !== null;
    // "SCC Lab" is a room; "DBMS Lab" is the subject being a practical
    t = t.replace(/\b([A-Za-z0-9&-]{1,10})\s*[- ]?\s*lab(?:oratory)?\b(?:\s*[-]?\s*(\d{1,3})\b)?/gi, (all, w, n) => {
      if (match(w, subjectShorts) || (!subjectShorts.length && !room && !lab)) { lab = true; return ` ${w} `; }
      if (SKIP.test(w)) { lab = true; return " "; }
      const glued = teacherShorts.find((x) => w.startsWith(squash(x)) && w.length >= squash(x).length + 2 && w === w.toUpperCase());
      if (glued) { ahead = glued; w = w.slice(squash(glued).length); }
      if (!room) { room = `${w === "Al" ? "AI" : w.toUpperCase()} Lab${n ? ` ${n}` : ""}`; return " "; }
      return " ";
    });
    const r = t.match(ROOM);
    if (r) { room = room || `Room ${r[1].toUpperCase()}`; t = t.replace(r[0], " "); }
    // Subject and teacher run together: "CNPV"
    t = t.replace(/\b[A-Z]{4,12}\b/g, (w) => { if (match(w, subjectShorts)) return w; for (const s of subjectShorts) { const k = squash(s); if (w.startsWith(k) && teacherShorts.some((x) => squash(x) === w.slice(k.length))) return `${s} ${w.slice(k.length)}`; } return w; });
    const words = (t.match(/[A-Za-z0][A-Za-z0-9&]*(?:-(?:I{1,3}|IV)\b)?/g) || []).filter((w) => !SKIP.test(w));
    const n = t.match(/(?:^|\s)(\d{3}[A-Z]?)(?=\s|$)/);
    if (n && !room) room = `Room ${n[1]}`;
    let subject = null, teacher = null; const found = [];
    for (const w of words) {
      const s = match(w, subjectShorts), k = match(w, teacherShorts), exactT = teacherShorts.some((x) => squash(x) === squash(w));
      if (s && !(exactT && squash(s) !== squash(w))) { if (!subject) subject = s; else if (s !== subject) found.push(s); } else if (k) teacher = teacher || k;
    }
    const spare = words.filter((w) => w === w.toUpperCase() && w.length >= 2 && w !== subject && !match(w, subjectShorts) && !match(w, teacherShorts));
    const guessed = !subject;
    if (!subject) subject = spare.shift() || null;
    teacher = teacher || ahead;
    if (!teacher && spare.length && spare[0].length <= 4) teacher = spare.shift();
    if (!subject) { if (/[A-Za-z]{3}/.test(t)) out.push({ short: null, teacher, room, lab, batches: p.batches, sure: false }); continue; }
    out.push({ short: subject, teacher, room, lab, batches: p.batches, sure: !guessed });
    for (const s of found) out.push({ short: s, teacher: null, room: null, lab, batches: p.batches, sure: false });
  }
  return out;
}

/**
 * boxes: [{x0,y0,x1,y1}] from the ruled lines; words: [{text,x0,y0,x1,y1}]
 */
function readTimetable({ boxes, words }) {
  const inside = (w, b) => { const x = (w.x0 + w.x1) / 2, y = (w.y0 + w.y1) / 2; return x >= b.x0 - 3 && x <= b.x1 + 3 && y >= b.y0 - 3 && y <= b.y1 + 3; };
  let cells = boxes.map((b) => ({ ...b, words: [] }));
  const loose = [];
  for (const w of words) {
    const home = cells.filter((c) => inside(w, c)).sort((a, b) => (a.x1 - a.x0) * (a.y1 - a.y0) - (b.x1 - b.x0) * (b.y1 - b.y0))[0];
    (home ? home.words : loose).push(w);
  }
  const fill = () => cells.forEach((c) => { c.text = toLines(c.words).map((l) => l.text).join("\n"); });
  fill();
  let days = cells.map((c) => ({ c, day: dayOf(c.text) })).filter((d) => d.day >= 0), times = cells.map((c) => ({ c, slot: startOf(c.text) })).filter((t) => t.slot !== null);

  // No ruled lines: build the boxes from where the days and times are printed
  if (days.length < 3 || times.length < 4) {
    const lone = (test) => words.map((w) => ({ w, v: test(w.text) })).filter((x) => x.v !== null && x.v >= 0);
    const d = lone(dayOf).filter((x, i, a) => a.findIndex((y) => y.v === x.v) === i), row = d.length >= 3 ? lone(startOf) : [];
    const top = Math.min(...d.map((x) => x.w.y0)), heads = row.filter((x) => x.w.y1 <= top + 4).sort((a, b) => a.w.x0 - b.w.x0).filter((x, i, a) => a.findIndex((y) => y.v === x.v) === i);
    if (d.length >= 3 && heads.length >= 4) {
      const mid = (w, k) => (w[`${k}0`] + w[`${k}1`]) / 2, cut = (list, k) => list.map((x, i) => { const c = mid(x.w, k), p = list[i - 1], n = list[i + 1]; const a = p ? (mid(p.w, k) + c) / 2 : c - (n ? (mid(n.w, k) - c) / 2 : 60), b = n ? (mid(n.w, k) + c) / 2 : c + (c - a); return [a, b]; });
      d.sort((a, b) => mid(a.w, "y") - mid(b.w, "y"));
      const xs = cut(heads, "x"), ys = cut(d, "y"), box = (x, y) => ({ x0: x[0], x1: x[1], y0: y[0], y1: y[1], words: [] });
      const body = d.flatMap((dd, i) => heads.map((h, j) => ({ ...box(xs[j], ys[i]) })));
      const used = new Set([...d, ...heads].map((x) => x.w));
      for (const w of words) if (!used.has(w)) body.find((b) => inside(w, b))?.words.push(w);
      days = d.map((x, i) => ({ c: { ...box([x.w.x0, x.w.x1], ys[i]), text: x.w.text }, day: x.v }));
      times = heads.map((x, j) => ({ c: { ...box(xs[j], [x.w.y0, x.w.y1]), text: x.w.text }, slot: x.v }));
      const taken = new Set(body.flatMap((b) => b.words));
      loose.length = 0; loose.push(...words.filter((w) => !taken.has(w) && !used.has(w)));
      cells = [...body, ...days.map((x) => x.c), ...times.map((x) => x.c)];
      body.forEach((c) => { c.text = toLines(c.words).map((l) => l.text).join("\n"); });
    }
  }
  if (days.length < 3 || times.length < 4) return { ok: false, reason: "The days and lecture times couldn't be found. Use a straight, sharp photo or the original PDF, with the whole table in view." };

  // Days usually run down the side, but some timetables print them along the top
  const spread = (list, k) => Math.max(...list.map((x) => x.c[k])) - Math.min(...list.map((x) => x.c[k]));
  const daysDown = spread(days, "y0") > spread(days, "x0");
  const [dk, tk] = daysDown ? ["y", "x"] : ["x", "y"];
  const mid = (c, k) => (c[`${k}0`] + c[`${k}1`]) / 2, has = (c, k, v) => v >= c[`${k}0`] - 2 && v <= c[`${k}1`] + 2;
  days = days.filter((d, i) => days.findIndex((e) => e.day === d.day) === i);
  // Times printed inside a box are not column headings
  const headEdge = mid([...times].sort((a, b) => a.c[`${dk}0`] - b.c[`${dk}0`])[Math.min(2, times.length - 1)].c, dk);
  times = times.filter((t) => Math.abs(mid(t.c, dk) - headEdge) < 60 || has(t.c, dk, headEdge)).filter((t, i, a) => a.findIndex((u) => u.slot === t.slot) === i);

  const special = new Set([...days, ...times].map((x) => x.c)), grid = [], rest = [];
  for (const c of cells) {
    if (special.has(c) || !c.text) continue;
    const day = days.find((d) => has(d.c, dk, mid(c, dk))), slots = times.filter((t) => has(c, tk, mid(t.c, tk)) || has(t.c, tk, mid(c, tk))).map((t) => t.slot).sort((a, b) => a - b);
    if (day && slots.length) grid.push({ c, day: day.day, slots }); else rest.push(c);
  }

  // Words inside the timetable whose box wasn't found (a broken line): place them by day and time
  const lost = new Map(), edge = (list, k) => [Math.min(...list.map((x) => x.c[`${k}0`])), Math.max(...list.map((x) => x.c[`${k}1`]))];
  const [d0, d1] = edge(days, dk), [t0, t1] = edge(times, tk);
  for (let i = loose.length - 1; i >= 0; i--) {
    const w = loose[i], a = mid(w, dk), b = mid(w, tk);
    if (a < d0 || a > d1 || b < t0 || b > t1) continue;
    const day = days.find((d) => has(d.c, dk, a)), slot = times.find((t) => has(t.c, tk, b));
    if (!day || !slot) continue;
    // Beside other rows of the same lab: it lasts as long as they do
    const beside = grid.find((g) => g.day === day.day && g.slots.length > 1 && g.slots.includes(slot.slot)), slots = beside?.slots || [slot.slot], key = `${day.day}-${slots[0]}`;
    if (!lost.has(key)) lost.set(key, { day: day.day, slots, words: [] });
    lost.get(key).words.push(w); loose.splice(i, 1);
  }
  for (const l of lost.values()) grid.push({ day: l.day, slots: l.slots, rescued: true, c: { text: toLines(l.words).map((x) => x.text).join("\n") } });

  // Which words come first in a box (subjects), and which later (teachers)
  const usage = new Map();
  for (const g of grid) for (const l of g.c.text.replace(BATCH, "\n").split("\n")) (l.match(/[A-Z][A-Z&]{1,8}\b/g) || []).filter((w) => !SKIP.test(w)).forEach((w, i) => { const u = usage.get(w) || { first: 0, later: 0 }; u[i ? "later" : "first"]++; usage.set(w, u); });
  const rowsOf = []; // boxes outside the timetable, grouped back into rows
  for (const c of rest.sort((a, b) => a.y0 - b.y0)) { const r = rowsOf.find((x) => Math.abs(mid(x[0], "y") - mid(c, "y")) < 12); if (r) r.push(c); else rowsOf.push([c]); }
  const legend = legendOf(toLines(loose).map((l) => l.text), rowsOf.map((r) => r.sort((a, b) => a.x0 - b.x0).map((c) => c.text)), usage);

  const subjectShorts = [...legend.subjects.values()].map((s) => s.short), teacherShorts = [...legend.teachers.values()].map((t) => t.short);
  // Not in the list below, but written first in several boxes: still a subject
  for (const [w, u] of usage) if (u.first >= 2 && u.first > u.later && w.length <= 6 && !/^B\d/.test(w) && !match(w, [...subjectShorts, ...teacherShorts])) subjectShorts.push(w);
  const entries = [], notes = [];
  let saturday = 0;
  for (const g of grid) {
    if (g.day > 4) { saturday++; continue; }
    const slots = g.slots.filter((s) => s !== 4);
    if (!slots.length) continue;
    const text = g.c.text.replace(/\n/g, " ").replace(/\s+/g, " ").trim();
    for (const e of readBox(g.c.text, subjectShorts, teacherShorts)) for (const batch of e.batches) {
      entries.push({ day: g.day, slotIndex: slots[0], hours: Math.min(2, slots.length), batch, short: e.short, teacher: e.teacher, room: e.room, lab: e.lab, sure: e.sure && slots.length <= 2 && !g.rescued, text: text.slice(0, 120), from: g });
    }
  }
  // Lab rows stacked in one slot run B1, B2, B3… downwards: fill in a label that wasn't readable
  const stacks = new Map();
  for (const g of grid) if (g.c.y0 !== undefined) stacks.set(`${g.day}-${g.slots}`, [...(stacks.get(`${g.day}-${g.slots}`) || []), g]);
  for (const list of stacks.values()) {
    if (list.length < 2 || list.length > 4) continue;
    list.sort((a, b) => a.c.y0 - b.c.y0).forEach((g, i) => { g.row = i + 1; });
    const mine = list.map((g) => entries.filter((e) => e.from === g));
    if (mine.some((m) => m.length > 1) || !mine.some((m) => m[0]?.batch || m[0]?.lab)) continue;
    if (mine.every((m, i) => !m[0]?.batch || m[0].batch === i + 1)) mine.forEach((m, i) => { if (m[0] && !m[0].batch) Object.assign(m[0], { batch: i + 1, lab: true, sure: false }); });
  }
  entries.forEach((e) => delete e.from);
  entries.sort((a, b) => a.day - b.day || a.slotIndex - b.slotIndex || (a.batch || 0) - (b.batch || 0));
  // The same one-hour lab in two neighbouring boxes is one two-hour lab
  for (let i = 0; i < entries.length; i++) {
    const a = entries[i];
    if (!a.lab || a.hours > 1) continue;
    const j = entries.findIndex((b) => b !== a && b.lab && b.hours === 1 && b.day === a.day && b.slotIndex === a.slotIndex + 1 && b.batch === a.batch && b.short === a.short);
    if (j >= 0 && a.slotIndex + 1 !== 4) { a.hours = 2; a.room = a.room || entries[j].room; a.teacher = a.teacher || entries[j].teacher; entries.splice(j, 1); }
  }
  if (saturday) notes.push("Saturday classes were left out. Add them as extra lectures.");
  const unknown = [...new Set(entries.filter((e) => e.short && !legend.subjects.has(squash(e.short))).map((e) => e.short))];
  if (unknown.length) notes.push(`No full name was found below the table for: ${unknown.join(", ")}.`);

  // Who teaches what: the legend says so, or whoever is written beside it most often
  const subjects = [...new Map([...legend.subjects.values(), ...unknown.map((short) => ({ short, name: "" }))].map((s) => [squash(s.short), s])).values()].map((s) => {
    const votes = new Map();
    for (const e of entries) if (e.short === s.short && e.teacher && !e.lab) votes.set(e.teacher, (votes.get(e.teacher) || 0) + 1);
    const t = legend.taught.get(squash(s.short)), init = t?.short || [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
    return { short: s.short, name: s.name, teacherInitials: init, teacher: t?.name || (init && legend.teachers.get(squash(init))?.name) || null, used: entries.some((e) => e.short === s.short && !e.lab), usedLab: entries.some((e) => e.short === s.short && e.lab) };
  }).filter((s) => s.used || s.usedLab);
  if (!entries.length) return { ok: false, reason: "The table was found, but none of its boxes could be read. Try a sharper photo or the original PDF." };
  return { ok: true, subjects, teachers: [...legend.teachers.values()].map((t) => ({ initials: t.short, name: t.name })), entries, notes };
}
module.exports = { readTimetable, startOf };
