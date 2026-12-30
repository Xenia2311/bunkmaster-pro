/** Dates, times and lecture numbers out of ordinary (Indian) English and a little Hinglish */
const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const DAY_RE = "(sun|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?)(?:day)?";
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_RE = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const ORD = { first: 1, "1st": 1, second: 2, "2nd": 2, third: 3, "3rd": 3, fourth: 4, "4th": 4, fifth: 5, "5th": 5, sixth: 6, "6th": 6, seventh: 7, "7th": 7, eighth: 8, "8th": 8 };
const NUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
const toDate = (k) => new Date(`${k}T00:00:00Z`), key = (d) => d.toISOString().slice(0, 10);
const plus = (k, n) => { const d = toDate(k); d.setUTCDate(d.getUTCDate() + n); return key(d); };
const dow = (k) => toDate(k).getUTCDay();
const dayIndex = (w) => DAYS.findIndex((d) => d.startsWith(w.slice(0, 3)));
const upcoming = (today, d) => plus(today, (d - dow(today) + 7) % 7);

function make(year, month, day) {
  const d = new Date(Date.UTC(year, month, day));
  return d.getUTCMonth() === month && d.getUTCDate() === day ? key(d) : null;
}
/** "5 Jan" means the nearest sensible one: up to two weeks back, otherwise the next */
function nearest(today, month, day) {
  const y = Number(today.slice(0, 4));
  return [y - 1, y, y + 1].map((n) => make(n, month, day)).find((k) => k && k >= plus(today, -14)) || null;
}

/**
 * @returns {{ dates: string[], unsure: null|{word, options}, bad: boolean, rest: string }}
 * `rest` is the text without the dates, so "5 Jan" is never read as a time or a room.
 */
function readDates(text, today) {
  let bad = false, unsure = null;
  const past = /\b(tha|thi|hua|hui|yesterday'?s?|didn'?t|did not|wasn'?t|was not)\b/.test(text);
  const found = []; // { at, end, date }
  let rest = text;
  const take = (re, fn) => {
    rest = rest.replace(re, (...a) => {
      const whole = a[0], at = a.find((x, i) => i > 0 && typeof x === "number");
      const date = fn(...a); if (date === undefined) return whole;
      if (date) found.push({ at, end: at + whole.length, date }); else if (date === null) bad = true;
      return "\u0001".repeat(whole.length);
    });
  };
  take(/\b(20\d\d)-(\d\d)-(\d\d)\b/g, (_, y, m, d) => make(+y, m - 1, +d));
  take(/\b(\d{1,2})[/.-](\d{1,2})[/.-](20\d\d|\d\d)\b/g, (_, d, m, y) => make(y.length === 2 ? 2000 + +y : +y, m - 1, +d));
  take(/\b(\d{1,2})\/(\d{1,2})\b/g, (_, d, m) => (m >= 1 && m <= 12 ? nearest(today, m - 1, +d) : null));
  const withYear = (d, m, y) => (y ? make(+y, m, +d) : nearest(today, m, +d));
  take(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:-|to|till|until)\\s*(?=\\d{1,2}(?:st|nd|rd|th)?\\s*(?:of\\s+)?${MONTH_RE}\\b)`, "g"), (w, d, m) => nearest(today, MONTHS.indexOf(m.slice(0, 3)), +d));
  // "1st and 2nd jan": the month belongs to both
  for (let i = 0; i < 4; i += 1) take(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:and|&|,)\\s*(?=(?:\\d{1,2}(?:st|nd|rd|th)?\\s*(?:and|&|,)\\s*)*\\d{1,2}(?:st|nd|rd|th)?\\s*(?:of\\s+)?${MONTH_RE}\\b)`, "g"), (w, d, m) => nearest(today, MONTHS.indexOf(m.slice(0, 3)), +d));
  const ranged = found.length > 0 && /\d\s*(?:st|nd|rd|th)?\s*(?:-|to|till|until)\s*$/.test(text.slice(0, found[found.length - 1].end));
  take(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:of\\s+)?${MONTH_RE}\\b(?:,?\\s*(20\\d\\d))?`, "g"), (_, d, m, y) => withYear(d, MONTHS.indexOf(m.slice(0, 3)), y));
  take(new RegExp(`\\b${MONTH_RE}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?!\\s*(?::|am|pm))(?:,?\\s*(20\\d\\d))?`, "g"), (_, m, d, y) => withYear(d, MONTHS.indexOf(m.slice(0, 3)), y));
  take(/\bday after (?:tomorrow|tmrw?|tmw|tom)\b/g, () => plus(today, 2));
  take(/\b(?:parso|parson|parsoo)\b/g, () => plus(today, past ? -2 : 2));
  take(/\b(?:tomorrow|tommorow|tommorrow|tomorow|tomorro|tmrw|tmr|tmw|2moro)(?:'?s)?\b/g, () => plus(today, 1));
  take(/\bkal\b/g, () => plus(today, past ? -1 : 1));
  take(/\byesterday(?:'?s)?\b/g, () => plus(today, -1));
  take(/\b(?:today|tday|2day|aaj|tonight)(?:'?s)?\b/g, () => today);
  let week = null;
  rest = rest.replace(/\b(next|this|coming) week\b/g, (w, which) => { const mon = plus(today, -((dow(today) + 6) % 7)); week = which === "this" ? 0 : 7; if (!new RegExp(`\\b${DAY_RE}\\b`).test(rest)) for (let i = 0; i < 5; i += 1) { const d = plus(mon, week + i); if (d >= today) found.push({ at: i, end: i, date: d, all: true }); } return "\u0001".repeat(w.length); });
  take(new RegExp(`\\b(?:(next|this|coming|last)\\s+)?${DAY_RE}(?:'?s)?\\b`, "g"), (w, which, d) => {
    // "sat" and "sun" and "wed" are only days when written like one
    const i = dayIndex(d), near = upcoming(today, i);
    if (week === 7) return plus(plus(today, -((dow(today) + 6) % 7)), 7 + ((i + 6) % 7));
    if (which === "last") return plus(near, near === today ? -7 : -7);
    if (which === "next") {
      const following = near === today ? plus(near, 7) : near, sameWeek = (dow(following) + 6) % 7 > (dow(today) + 6) % 7 && following < plus(today, 7);
      if (near !== today && sameWeek) { unsure = { options: [near, plus(near, 7)] }; return near; }
      return following;
    }
    return past && near !== today ? plus(near, -7) : near;
  });
  // "on the 5th", but never "the 5th lecture"
  take(/\b(?:on |by |till |until )?(?:the )?(\d{1,2})(?:st|nd|rd|th)\b(?!\s*(?:lectures?|lecs?|periods?|class(?:es)?|hours?|slots?|sem|semester|year|floor|unit|chapter|and|to|-))/g, (w, d) => {
    if (+d < 1 || +d > 31) return null;
    for (let m = 0; m < 3; m += 1) { const t = toDate(today), k = make(t.getUTCFullYear(), t.getUTCMonth() + m, +d) || (t.getUTCMonth() + m > 11 ? make(t.getUTCFullYear() + 1, t.getUTCMonth() + m - 12, +d) : null); if (k && k >= today) return k; }
    return null;
  });

  found.sort((a, b) => a.at - b.at);
  let dates = found.map((f) => f.date);
  if (found.length === 2 && !found[0].all) {
    const between = text.slice(found[0].end, found[1].at);
    if (ranged || /^\s*(to|till|until|-|–|through|se)\s*$/.test(between)) {
      let [a, b] = dates; if (b < a) b = plus(b, 7);
      dates = []; for (let d = a; d <= b && dates.length < 32; d = plus(d, 1)) dates.push(d);
    }
  }
  return { dates: [...new Set(dates)].sort(), unsure, bad, marked: rest, rest: rest.replace(/\u0001+/g, " ") };
}

const SLOT_TIMES = [510, 570, 630, 690, null, 795, 855, 915, 975]; // minutes; slot 4 is lunch
const slotAt = (min) => { let s = 0; SLOT_TIMES.forEach((t, i) => { if (t !== null && t <= min) s = i; }); return s; };
/** "At 2" means the 2:15 lecture, not the 1:15 one */
const nearestSlot = (min) => SLOT_TIMES.reduce((best, t, i) => (t !== null && Math.abs(t - min) < Math.abs(SLOT_TIMES[best] - min) ? i : best), 0);
const TIME_RE = /\b(\d{1,2})(?:[:.]([0-5]\d))?\s*(am|pm|a\.m\.?|p\.m\.?|o'?clock|baje)\b|\b(\d{1,2})[:.]([0-5]\d)\b|\b(?:at|after|from|before|till|until|by|around)\s+(\d{1,2})\b(?!\s*(?:[:.]\d|am\b|pm\b|a\.m|p\.m|o'?clock|baje|lectures?|periods?|class|days?|st|nd|rd|th|\d))/g;

/** The college runs 8:30 to 5:15, so a bare "3" is the afternoon */
function readTimes(rest) {
  const times = [];
  const without = rest.replace(TIME_RE, (whole, h1, m1, ap, h2, m2, h3) => {
    let h = Number(h1 || h2 || h3); const m = Number(m1 || m2 || 0);
    if (h > 23) return whole;
    if (ap && /^p/.test(ap)) { if (h < 12) h += 12; } else if (ap && /^a/.test(ap)) { if (h === 12) h = 0; } else if (h >= 1 && h <= 7) h += 12;
    times.push(h * 60 + m);
    return h3 ? whole.replace(/\d+/, " ") : " ";
  });
  return { times, rest: without };
}

const range = (a, b) => { const out = []; for (let i = a; i <= b; i += 1) if (i !== 4) out.push(i); return out; };
const slotOfPeriod = (n) => (n <= 4 ? n - 1 : n);

/** Which lectures of the day are meant: null = all. "last"/"first" are settled later against that day's classes. */
function readPeriods(rest, times) {
  if (/\bafter (the )?(lunch|break)\b|\bafternoon\b|\b(second|2nd) half\b/.test(rest)) return { slots: range(5, 8) };
  if (/\b(before|till|until) (the )?(lunch|break)\b|\bmorning (lectures?|classes)\b|\b(first|1st) half\b/.test(rest)) return { slots: range(0, 3) };
  const n = rest.match(/\b(first|last)\s+(\d|one|two|three|four|five|six)\b/);
  if (n) return { [n[1]]: Number(n[2]) || NUM[n[2]] };
  const after = rest.match(/\bafter (?:the )?(first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|sixth|6th|seventh|7th)\b/);
  if (after) return { slots: range(slotOfPeriod(ORD[after[1]] + 1), 8) };
  const list = [...rest.matchAll(/\b(first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|sixth|6th|seventh|7th|eighth|8th)\b/g)].map((m) => slotOfPeriod(ORD[m[1]]));
  const p = rest.match(/\b(?:period|lecture|lec|slot)s?\s*(?:no\.?\s*)?([1-8])(?:\s*(?:-|to|and|&|,)\s*([1-8]))?\b/);
  if (p) { list.push(slotOfPeriod(+p[1])); if (p[2]) list.push(slotOfPeriod(+p[2])); }
  if (list.length === 2 && /\b(to|till)\b/.test(rest) && /(\dth|\drd|\dnd|\dst|[1-8])\s*(to|-)\s*\d/.test(rest)) return { slots: range(Math.min(...list), Math.max(...list)) };
  if (list.length) return { slots: list };
  if (/\blast (lecture|class|period|lec|lab)\b/.test(rest)) return { last: 1 };
  if (times.length === 2 && /\b(to|till|until|se)\b|[-–]/.test(rest)) return { slots: range(slotAt(times[0]), slotAt(times[1] - 1)) };
  if (times.length && /\b(after|from|onwards?|baad)\b/.test(rest)) return times.length > 1 ? { slots: range(slotAt(times[0]), slotAt(times[1] - 1)) } : { fromTime: times[0] };
  if (times.length && /\b(before|till|until)\b/.test(rest)) return { slots: range(0, slotAt(times[0] - 1)) };
  if (times.length) return { slots: [nearestSlot(times[0])] };
  return null;
}
/** The same words without the dates: "CN assignment due Friday" → "CN assignment" */
function withoutDates(raw, today) {
  const { marked } = readDates(raw.toLowerCase(), today);
  return [...raw].map((c, i) => (marked[i] === "\u0001" ? " " : c)).join("");
}
const clock = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
module.exports = { withoutDates, readDates, readTimes, readPeriods, clock, plus, dow, SLOT_TIMES, slotAt };

