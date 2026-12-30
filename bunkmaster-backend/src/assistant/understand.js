/**
 * Turns "DT sir isn't coming tomorrow" into what the class rep wants done. Plain rules:
 * no AI, nothing leaves the server, and the same sentence always means the same thing.
 * It never does anything itself. routes/assistant.js previews the result first.
 */
const { readDates, readTimes, readPeriods, withoutDates } = require("./when");
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const SMALL = new Set(["and", "of", "the", "in", "for", "to", "with", "a", "an", "&"]);
const TITLE = "(?:prof(?:essor)?|dr|mr|mrs|ms|miss|sir|madam|ma'?am|mam|teacher)\\.?";
// Short names that are also everyday words only count when typed in capitals
const WORDS = new Set("it is me no on in at am be do so to us we he if or as an by my up go all and the for not are was can may our out off day now how who why its had has him his her let say see too use new old get got one two mon tue wed thu fri sat sun jan feb mar apr jun jul aug sep oct nov dec sir mam lab room test quiz exam class holiday today online extra due batch notice kal aaj nahi hai".split(" "));

function namesOf(subject) {
  const words = subject.name.replace(/[()]/g, " ").split(/[\s-]+/).filter(Boolean), out = [subject.name];
  if (subject.shortName) out.push(subject.shortName);
  const isLab = /\blab(oratory)?$/i.test(subject.name), main = words.filter((w) => !SMALL.has(w.toLowerCase()) && !(isLab && /^lab/i.test(w)));
  if (main.length > 1) { const a = main.map((w) => (/^[IVX]+$|^\d+$/.test(w) ? w : w[0])).join("").toUpperCase(); out.push(isLab ? `${a} lab` : a); }
  if (isLab && subject.shortName && !/lab/i.test(subject.shortName)) out.push(`${subject.shortName} lab`);
  if (isLab) out.push(...[...out].filter((n) => /\blab$/i.test(n)).flatMap((n) => [n.replace(/lab$/i, "practical"), n.replace(/lab$/i, "practicals")]));
  const bracket = subject.name.match(/\(([A-Za-z]{2,8})\)/); if (bracket) out.push(bracket[1], subject.name.replace(/\s*\(.*?\)/, ""));
  return [...new Set(out)].filter((n) => n.length > 1);
}
function teacherNames(t) {
  const words = t.name.replace(new RegExp(`\\b${TITLE}\\s*`, "gi"), "").split(/\s+/).filter((w) => w.replace(/\./g, "").length > 1);
  return { full: words.join(" "), parts: words, short: t.initials };
}
/** Longest names first, so "DBMS Lab" is never read as "DBMS". Returns matches and the text without them. */
function findNames(raw, list) {
  let text = raw; const hits = [];
  for (const { label, value, strict } of [...list].sort((a, b) => b.label.length - a.label.length)) {
    const body = esc(label).replace(/\s+|\\-/g, "[\\s-]+"), re = new RegExp(`(?<![A-Za-z0-9])${body}(?:'s|s)?(?![A-Za-z0-9])`, strict ? "g" : "gi");
    text = text.replace(re, (w, at) => { hits.push({ at, value, label }); return "\u0002".repeat(w.length); });
  }
  return { hits: hits.sort((a, b) => a.at - b.at), text };
}
const uniq = (list) => [...new Set(list)];

const SPELLING = [[/\bcancell?ing\b/gi, "cancel"], [/\bcanc(?:le|al|il|ell?l?e?d?)(d?)\b(?<!cancel)(?<!cancelled)(?<!canceled)/gi, "cancelled"], [/\bass?i(?:g|gn)e?ment(s?)\b/gi, "assignment$1"], [/\blect(?:ure?|re|ur)(s?)\b/gi, "lecture$1"], [/\b(?:colleg|collage|clg|colg)\b/gi, "college"], [/\b(?:holliday|holyday)\b/gi, "holiday"], [/\bsche?dule?\b/gi, "schedule"]];

function understand(input, { today, subjects = [], teachers = [] }) {
  let raw = String(input).replace(/[’‘]/g, "'").replace(/[“”]/g, "\"").replace(/\s+/g, " ").trim();
  for (const [wrong, right] of SPELLING) raw = raw.replace(wrong, right);
  const shouting = raw === raw.toUpperCase();
  raw = raw.replace(/^(hey|hi|hello|ok(ay)?|please|pls|plz)[,!. ]+/i, "").replace(/^(can|could|would|will) you (please |pls )?/i, "").replace(/^(please|pls|plz) /i, "").replace(/^i (want|need|would like) (you )?to /i, "").trim();
  const asked = /\?\s*$/.test(raw) || /^(is|are|was|do|does|did|will|when|what|what'?s|whats|which|who|how|why|where|should|kya|show)\b/i.test(raw);
  const out = { kind: null, subjects: [], teachers: [], dates: [], periods: null, batch: null, time: null, online: false, room: null, reason: null, title: null, asked };

  // A notice is posted in the rep's own words
  const said = raw.match(/^(?:post |put up |send |make |add )?(?:an? )?(?:notice|announcement|announce)\b(?: (?:that|saying|to (?:everyone|the class|all)))*\s*[:,-]?\s*(.*)$/i);
  const tell = raw.match(/^(?:tell|inform|remind|let) (?:everyone|everybody|the class|all|students|them|the students)(?: (?:know|that|to|about))*\s*[:,-]?\s*(.*)$/i);
  if (tell) raw = tell[1];

  // "because of heavy rain" explains; it isn't part of the command
  let command = raw;
  const why = raw.match(/[,.]?\s*\b(?:because(?: of)?|bcoz|bcz|coz|cuz|due to|as (?:he|she|they|sir|ma'?am)|since|reason(?: is)?:?|kyunki)\s+(.+)$/i);
  if (why && why.index > 0) { out.reason = why[1].replace(/[.!]+$/, "").trim(); command = raw.slice(0, why.index); }

  // "All except DT": what comes after is kept. "DT is off but CN is on": only the first half is news.
  let spared = "";
  const not = command.match(/\b(?:except(?: for)?|but not|other than|apart from|excluding)\s+(.+)$/i), but = command.match(/[, ]\bbut\b.+$/i);
  if (not) { spared = not[1]; command = command.slice(0, not.index); } else if (but && but.index > 8) command = command.slice(0, but.index);

  const known = [];
  for (const s of subjects) for (const n of namesOf(s)) known.push({ label: n, value: { subject: s }, strict: WORDS.has(n.toLowerCase()) });
  for (const t of teachers) {
    const n = teacherNames(t);
    if (n.full) known.push({ label: n.full, value: { teacher: t } });
    for (const p of n.parts) if (n.parts.length > 1) known.push({ label: p, value: { teacher: t }, strict: WORDS.has(p.toLowerCase()) });
    if (n.short && n.short.length > 1) known.push({ label: n.short, value: { teacher: t, initials: true }, strict: WORDS.has(n.short.toLowerCase()) });
  }
  // One label can belong to several people or subjects ("Kulkarni"), so group them
  const byLabel = new Map();
  for (const k of known) { const id = k.label.toLowerCase().replace(/[\s-]+/g, " "); if (byLabel.has(id)) { const o = byLabel.get(id); if (!o.value.some((v) => v.subject === k.value.subject && v.teacher === k.value.teacher)) o.value.push(k.value); } else byLabel.set(id, { label: k.label, value: [k.value], strict: k.strict && !shouting }); }
  const { hits, text: noNames } = findNames(command, [...byLabel.values()].filter((k) => !(shouting && WORDS.has(k.label.toLowerCase()))));
  for (const h of hits) {
    const after = command.slice(h.at + h.label.length, h.at + h.label.length + 10), before = command.slice(Math.max(0, h.at - 11), h.at);
    const honour = new RegExp(`^(?:'?s)?\\s*${TITLE}(?![a-z])`, "i").test(after) || new RegExp(`\\b${TITLE}\\s*$`, "i").test(before);
    let subs = uniq(h.value.map((v) => v.subject).filter(Boolean)), people = uniq(h.value.map((v) => v.teacher).filter(Boolean));
    if (honour && people.length) subs = []; else if (subs.length) people = [];
    if (subs.length > 1 || people.length > 1) { out.unclear = out.unclear || { word: h.label, subjects: subs, teachers: people }; }
    for (const s of subs) out.subjects.push({ ...s, honour });
    out.teachers.push(...people);
  }
  const keep = spared ? findNames(spared, [...byLabel.values()]).hits.flatMap((h) => h.value) : [];
  out.except = { subjects: keep.map((v) => v.subject?.id).filter(Boolean), teachers: keep.map((v) => v.teacher?.name).filter(Boolean) };
  if (spared) { const when = readDates(spared.toLowerCase(), today); command += ` ${when.dates.join(" and ")}`; }
  out.subjects = out.subjects.filter((s, i, a) => a.findIndex((x) => x.id === s.id) === i); out.teachers = uniq(out.teachers);

  const text = `${noNames}${command.slice(noNames.length)}`.replace(/\u0002+/g, " @ ").toLowerCase(), has = (re) => re.test(text);
  const d = readDates(text, today); out.dates = d.dates; out.unsure = d.unsure; out.badDate = d.bad;

  // Room before time, or "room 405" becomes five past four
  let rest = d.rest, m = rest.match(/\b((?:class ?room|room|hall|lecture hall|auditorium|seminar hall|cr|lh)\s*(?:no\.?|number|#)?\s*([a-z]{0,3}[- ]?\d{1,4}[a-z]?))\b/);
  if (!m) m = rest.match(/\b(?:in|to|at|shifted|moved)\s+(?:the )?()((?:[a-z]{1,3}-?)?\d{3,4}[a-z]?)\b(?!\s*(?:am|pm|:))/);
  if (!m) { const w = rest.match(/\b(?:in|to|at)\s+(?:the )?(seminar hall|auditorium|library|computer lab|lab \d{1,2}|workshop)\b/); if (w) m = [w[0], w[1], null]; }
  if (m) { out.room = (m[2] || m[1]).trim().toUpperCase(); if (!m[2]) out.room = m[1].replace(/\b[a-z]/g, (c) => c.toUpperCase()); rest = rest.replace(m[0], " room "); }
  const b = rest.match(/\bbatch(?:es)?\s*-?\s*(?:no\.?\s*)?([1-4])\b|\b([1-4])(?:st|nd|rd|th) batch\b|\bb([1-4])\b/); if (b) { out.batch = Number(b[1] || b[2] || b[3]); rest = rest.replace(b[0], " "); }
  const t = readTimes(rest); out.times = t.times; out.online = has(/\b(online|zoom|meet|teams|virtual)\b/);
  out.periods = readPeriods(rest, t.times);

  const cancelWord = /\b(cancel(?:led|ed|ling)?|no more|off|absent|leave|unavailable|sick|ill|away|bunk(?:ed)?|free|dismissed|called off|scrap(?:ped)?|won'?t|wont|not|isn'?t|isnt|aren'?t|arent|didn'?t|wasn'?t|no|nahi|nahin|nhi)\b/;
  const work = has(/\b(assignments?|submissions?|homework|hw|deadline|practical file|lab file|lab manual|journal|record book|project report|report)\b/) || (has(/\b(submit|submitted|due)\b/) && !has(/\bdue to\b/));
  const exam = text.match(/\b(class test|unit test|mid ?-?sem|end ?-?sem|test|quiz|exam|viva|presentation|ut ?-?\d?|ise ?-?\d?|mse|ese)\b/);
  const drop = /\b(cancel(?:led|ed)?|called off|postponed|no)\b/;
  const back = /\b(not cancell?ed|isn'?t cancell?ed|is(?:n'?t| not) off|don'?t cancel|do not cancel|un-?cancel|undo|restore|after all|back on|is on again|will happen|happening again|not a holiday|isn'?t a holiday|no holiday)\b/;
  const everything = /\b(no (?:college|classes|lectures|class|lecs)|holiday|college (?:is |will be |remains? )?(?:closed|off|shut|cancell?ed)|college (?:nahi|nahin|nhi|nai)|day off|mass bunk|band (?:hai|rahega|he)|chh?utt?i|bandh|(?:cancel )?(?:all|every|everything|entire|whole)(?: the)?(?: day| classes| lectures|thing)?(?: (?:is|are) (?:off|cancell?ed))?)\b/;
  const target = out.subjects.length || out.teachers.length;
  const label = () => { // the rep's words, tidied, as the title of a notice
    let s = withoutDates(raw, today).replace(/\b\d{1,2}(?:[:.]\d\d)?\s*(?:am|pm)\b/gi, " ").replace(/^\s*(there(?:'s| is| are)|we have|add|set|put|post|schedule|create|make)\s+(an? )?/i, "").replace(/\bdue\b(?= for )/i, " ").replace(/\s+/g, " ").trim();
    for (let t = ""; t !== s;) { t = s; s = s.replace(/[\s,.;:!-]+$/, "").replace(/\s(?:is|are|has|to be|due|due date|deadline|by|on|at|before|till|until|for|in|the|submit|and|from)$/i, "").replace(/^(?:on|by|at|for|the)\s/i, "").trim(); }
    for (const h of hits) if (h.label === h.label.toUpperCase()) s = s.replace(new RegExp(`\\b${esc(h.label)}\\b`, "gi"), h.label);
    return s ? s[0].toUpperCase() + s.slice(1) : null;
  };

  if (said) { out.kind = "notice"; out.type = "notice"; out.reason = null; out.title = said[1].trim(); } else if (asked) out.kind = "ask";
  else if (has(back)) out.kind = "restore";
  else if ((work || exam) && !(target && has(/\b(lecture|class|lab)s? (is |are )?(cancell?ed|off)\b/))) {
    if (has(drop) || has(/\b(extended|extend|moved|shifted)\b/)) out.kind = "editNotice";
    else { out.kind = "deadline"; out.type = work ? "assignment" : /quiz/.test(exam[1]) ? "quiz" : "test"; out.what = work ? (text.match(/\b(practical file|lab file|lab manual|journal|record book|project report|report|homework|submission)\b/) || ["assignment"])[0] : exam[1]; out.title = label(); }
  } else if (has(/\b(move|moved|shift|shifted|postponed?|preponed?|reschedul(?:e|ed))\b/) && !out.room && !has(/\b(room|classroom)\b/)) {
    out.kind = "move";
    const cut = text.search(/\b(to|on)\b(?!.*\bto\b)/), a = readDates(text.slice(0, cut < 0 ? undefined : cut), today), z = cut < 0 ? { dates: [], rest: "" } : readDates(text.slice(cut), today);
    out.fromDates = a.dates; out.toDates = z.dates; out.toTime = readTimes(z.rest).times[0] ?? null; out.fromPeriods = readPeriods(readTimes(a.rest).rest, readTimes(a.rest).times); out.unsure = a.unsure || z.unsure || null;
  } else if (out.room && !has(/\b(extra|additional|make-?up|schedule|arrange)\b/)) out.kind = "room";
  else if (has(/\b(room|classroom) (?:has |is |was |got )?(?:been )?(change|changed|different|shifted|moved)\b|\bchange (?:the )?room\b/)) out.kind = "room";
  else if (has(/\b(extra|additional|make-?up|compensat\w+)\b/) && !has(/\b(cancel(?:led|ed)?|no extra|called off)\b/)) out.kind = "extra";
  else if (has(/^\s*(schedule|arrange|add|keep|plan|put)\b/) && (target || has(/\b(lecture|class|lab)\b/))) out.kind = "extra";
  else if (has(/\b(cancel(?:led|ed)?|no|called off)\b.*\b(extra|additional)\b|\b(extra|additional)\b.*\b(cancel(?:led|ed)?|called off)\b/)) out.kind = "editExtra";
  else if (has(everything) && !target) out.kind = out.periods || out.batch || spared ? "cancel" : "dayoff";
  else if (has(cancelWord) && (target || out.periods || out.batch || has(/\b(lectures?|class(?:es)?|labs?|sir|ma'?am|teacher|cancel(?:led|ed)?)\b/))) out.kind = "cancel";
  else if (has(/\b(leaving early|leave early|early leave|half day)\b/)) { out.kind = "cancel"; if (!out.periods && has(/half day/)) out.periods = { slots: [5, 6, 7, 8] }; } else if (tell && raw) { out.kind = "notice"; out.type = "notice"; out.reason = null; out.title = raw; }

  const lectures = has(/\b(lectures?|class(?:es)?|labs?)\b/), start = text.match(/\b(?:college|classes|lectures) (?:will )?(?:start|starts|begin|begins)\b/);
  if (!out.kind && start && t.times.length) { out.kind = "cancel"; out.periods = readPeriods("before", t.times); }
  if (!out.kind && target && lectures && t.times.length) out.kind = "extra"; // "CN lecture on Sunday 6pm"
  else if (!out.kind && out.online && (target || lectures)) { out.kind = "room"; out.room = "Online"; }

  // Someone who is away misses everything they teach, not only the subject that was named
  out.away = out.teachers.length > 0 || out.subjects.some((s) => s.honour);
  if (["extra", "deadline"].includes(out.kind)) out.time = t.times[0] ?? null;
  if (out.kind === "dayoff" && !out.reason) { const f = command.match(/\b(?:for|on account of)\s+(?!everyone|all\b|us\b|today|tomorrow|the class)([A-Za-z][A-Za-z' ]{2,60})$/i); if (f && !readDates(f[1].toLowerCase(), today).dates.length) out.reason = f[1].trim(); }
  if (out.reason) out.reason = (out.reason[0].toUpperCase() + out.reason.slice(1)).slice(0, 120);
  return out;
}
module.exports = { understand, namesOf };
