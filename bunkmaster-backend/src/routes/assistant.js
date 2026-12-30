/**
 * The class rep's assistant. It reads a sentence and answers with a preview: exactly what
 * would change, and the ordinary API calls that would do it. This route never writes
 * anything. The app makes those calls only after the rep presses the button, so every
 * permission check and rule stays in the routes that already have them.
 */
const express = require("express");
const { body, validationResult } = require("express-validator");
const prisma = require("../utils/prisma");
const { requireAuth, requireSectionRole } = require("../middleware/auth");
const { dayClasses } = require("../utils/dayClasses");
const { loadTimetable } = require("../utils/timetableOn");
const { dateOnly } = require("../utils/attendanceSync");
const { understand } = require("../assistant/understand");
const { clock, plus, dow, withoutDates, SLOT_TIMES, slotAt } = require("../assistant/when");

const router = express.Router({ mergeParams: true });
const START = ["8:30", "9:30", "10:30", "11:30", "", "1:15", "2:15", "3:15", "4:15"];
const nice = (k) => dateOnly(k).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const list = (a) => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const time12 = (t) => { const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`; };
const idOf = ({ timetableSlotId, subjectId, batchNumber }) => ({ timetableSlotId, subjectId, batchNumber });
const line = (c) => ({ time: START[c.slotIndex], name: `${c.subject}${c.batchNumber ? `, batch ${c.batchNumber}` : ""}${c.hours > 1 ? ", 2 hours" : ""}`, note: [c.teacher, c.roomNow || c.room].filter(Boolean).join(", ") || null });

const EXAMPLES = ["No college tomorrow", "Cancel the last lecture today", "Assignment due Friday", "What's on tomorrow?"];
const say = (reply, more = {}) => ({ reply, ...more });

router.post("/", requireAuth, requireSectionRole(["cr", "sr"]), [
  body("text").if((_, { req }) => !req.body.undo).isString().trim().isLength({ min: 1, max: 400 }).withMessage("Keep it under 400 characters."),
  body("undo").optional().isArray({ min: 1, max: 14 }),
  body("undo.*.date").isISO8601(),
  body("undo.*.classes").optional().isArray({ max: 60 }),
  body("today").optional().isISO8601(),
  body("pending").optional({ values: "null" }).isObject(),
  body("pending.text").optional().isString().isLength({ max: 900 }),
  body("pending.need").optional().isIn(["date", "newDate", "room", "time", "subject", "period"]),
], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg === "Invalid value" ? "That message couldn't be read. Try again." : errors.array()[0].msg });
    const { sectionId } = req.params, { text, pending } = req.body;
    // India's date, unless the phone says otherwise and is within a day of it
    const india = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10), said = req.body.today?.slice(0, 10);
    const today = said && said >= plus(india, -1) && said <= plus(india, 1) ? said : india;
    // The Undo button sends back exactly what was cancelled, so nothing else comes back with it
    if (req.body.undo) return res.json(await restore({ sectionId, today, undo: new Map(req.body.undo.map((x) => [x.date.slice(0, 10), x.classes || null])), u: { subjects: [], teachers: [], periods: null, dates: [...new Set(req.body.undo.map((x) => x.date.slice(0, 10)))].sort() } }));
    if (/^(never ?mind|forget it|leave it|stop|nothing|nvm|rehne do)[.!]*$/i.test(text)) return res.json(say("Okay, nothing was changed."));

    const [rows, slots, labs] = await Promise.all([
      prisma.subject.findMany({ where: { sectionId }, orderBy: { createdAt: "asc" }, select: { id: true, name: true, shortName: true, teacher: true, teacherInitials: true } }),
      prisma.timetableSlot.findMany({ where: { sectionId, teacher: { not: null } }, select: { teacher: true }, distinct: ["teacher"] }),
      prisma.timetableLabSlot.findMany({ where: { timetableSlot: { sectionId }, teacher: { not: null } }, select: { teacher: true }, distinct: ["teacher"] }),
    ]);
    const people = new Map();
    for (const s of rows) if (s.teacher) people.set(s.teacher, { name: s.teacher, initials: people.get(s.teacher)?.initials || s.teacherInitials });
    for (const s of [...slots, ...labs]) if (!people.has(s.teacher)) people.set(s.teacher, { name: s.teacher, initials: null });
    const known = { today, subjects: rows, teachers: [...people.values()] };

    // An answer to my last question is read together with what was asked for
    let full = text, u = understand(text, known);
    if (pending?.text && !(u.kind && u.kind !== "ask" && (u.subjects.length || u.teachers.length || u.dates.length))) {
      const answer = { room: /\b(room|hall|lab|auditorium)\b/i.test(text) ? text : `room ${text}`, time: /^\d{1,2}$/.test(text) ? `at ${text}` : text }[pending.need] || text;
      full = ["date", "period", "subject"].includes(pending.need) ? `${answer} ${pending.text}` : `${pending.text} ${answer}`;
      if (pending.need === "newDate") full = `${pending.text.replace(/\s+to$/i, "")} to ${text.replace(/^(to|on)\s+/i, "")}`;
      if (pending.need === "date" && /^(cancel|no|move|shift|there)/i.test(pending.text) === false) full = `${pending.text} ${answer}`;
      if (pending.need === "date" && /\b(mov|shift|resched|postpon|prepon)/i.test(pending.text)) full = `${answer} ${pending.text}`;
      u = understand(full, known);
    }
    res.json(await answer({ sectionId, personal: req.membership.section.personal, today, text: full, u, subjects: rows }));
  } catch (err) { next(err); }
});

async function answer(ctx) {
  const { u, today, text } = ctx;
  const ask = (reply, need, choices = [], keep = text) => say(reply, { pending: { text: keep, need }, choices });
  const askDate = (reply) => ask(reply, "date", [{ label: `Today, ${nice(today)}`, text: today }, { label: `Tomorrow, ${nice(plus(today, 1))}`, text: plus(today, 1) }]);
  if (u.badDate) return say("That date doesn't exist. Check it and say it again.");
  if (u.dates.length > 14) return say("That's more than two weeks at once. Do it in smaller pieces so you can check each one.");
  if (!u.kind) {
    const about = [...u.subjects.map((s) => s.name), ...u.teachers.map((t) => t.name)];
    return say(about.length ? `I can see this is about ${list(about)}, but not what should happen. Say what changed, for example "${u.subjects[0]?.shortName || about[0]} is cancelled tomorrow".` : "I didn't understand that one. Nothing was changed. Try saying it like these:", { choices: about.length ? [] : EXAMPLES.map((t) => ({ label: t, text: t })) });
  }
  if (u.unclear && u.kind !== "notice" && u.kind !== "deadline") {
    const o = u.unclear.subjects.length ? u.unclear.subjects.map((s) => s.name) : u.unclear.teachers.map((t) => t.name);
    const without = text.replace(new RegExp(`\\b${u.unclear.word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi"), " ");
    return ask(`"${u.unclear.word}" could be ${list(o).replace(/ and ([^,]*)$/, " or $1")}. Which one?`, "subject", o.map((n) => ({ label: n, text: n })), without);
  }
  if (u.unsure && u.kind !== "move") return ask("Which day do you mean?", "date", u.unsure.options.map((d) => ({ label: nice(d), text: d })), withoutDates(text, today).replace(/\s+/g, " ").trim());

  const make = { ask: look, cancel, dayoff, restore, extra, room, deadline, notice, move }[u.kind];
  if (u.kind === "editNotice") return say("I can't change a notice that's already posted. Delete the old one in Notices, then tell me the new date and I'll post it.", { link: { to: "/notices", label: "Open Notices" } });
  if (u.kind === "editExtra") return say("I can't remove extra lectures from here. You can delete it in Extra lectures.", { link: { to: "/extra-lectures", label: "Open Extra lectures" } });
  return make({ ...ctx, ask, askDate });
}

async function dayInfo(sectionId, k) {
  const date = dateOnly(k);
  const [classes, holiday, marked, extras] = await Promise.all([
    dayClasses(sectionId, date), prisma.holidayCalendar.findUnique({ where: { sectionId_date: { sectionId, date } } }),
    prisma.attendanceRecord.count({ where: { date, subject: { sectionId }, timetableSlotId: { not: null }, status: { in: ["attended", "missed"] } } }),
    prisma.extraLecture.findMany({ where: { sectionId, date }, include: { subject: { select: { name: true } } }, orderBy: { startTime: "asc" } }),
  ]);
  return { classes, holiday, marked, extras };
}

/** Which of a day's classes the sentence is about. Each comes back with whether to tick it. */
function choose(classes, u, periods = u.periods) {
  let c = classes;
  if (u.subjects.length || u.teachers.length) {
    const names = new Set(u.teachers.map((t) => t.name)), ids = new Set(u.subjects.map((s) => s.id));
    for (const s of u.subjects.filter((x) => x.honour)) { const own = classes.filter((x) => x.subjectId === s.id && x.teacher).map((x) => x.teacher); (own.length ? own : [s.teacher]).filter(Boolean).forEach((n) => names.add(n)); }
    let hit = c.filter((x) => ids.has(x.subjectId) || names.has(x.teacher));
    // "DBMS" when only DBMS Lab is on that day
    if (!hit.length) hit = c.filter((x) => u.subjects.some((s) => x.subject.toLowerCase().startsWith(`${s.name.toLowerCase()} `)));
    c = hit;
  }
  if (u.batch) c = c.filter((x) => x.batchNumber === u.batch);
  if (u.except) c = c.filter((x) => !u.except.subjects.includes(x.subjectId) && !u.except.teachers.includes(x.teacher));
  if (!periods) return c.map((x) => ({ ...x, on: true }));
  if (periods.slots) return c.filter((x) => periods.slots.some((s) => s >= x.slotIndex && s < x.slotIndex + x.hours)).map((x) => ({ ...x, on: true }));
  if (periods.fromTime !== undefined) return c.filter((x) => x.slotIndex + x.hours - 1 >= slotAt(periods.fromTime) && SLOT_TIMES[x.slotIndex + x.hours - 1] >= periods.fromTime - 1).map((x) => ({ ...x, on: SLOT_TIMES[x.slotIndex] >= periods.fromTime }));
  const order = [...new Set(c.map((x) => x.slotIndex))].sort((a, b) => a - b), pick = new Set(periods.last ? order.slice(-periods.last) : order.slice(0, periods.first));
  return c.filter((x) => pick.has(x.slotIndex)).map((x) => ({ ...x, on: true }));
}
const whom = (u) => list([...u.teachers.map((t) => t.name), ...u.subjects.map((s) => s.name)]);
/** The person: "DT sir" is Prof. Shah if we know that, otherwise "the Design Thinking teacher" */
const person = (u) => list([...new Set([...u.teachers.map((t) => t.name), ...u.subjects.map((s) => (s.honour ? s.teacher || `the ${s.name} teacher` : s.name))])]);
const pastNote = (dates, today) => (dates.some((d) => d < today) ? [`${list(dates.filter((d) => d < today).map(nice))} has already passed.`] : []);

async function whyEmpty(ctx, k, info) {
  const { sectionId, u } = ctx, day = dow(k), about = whom(u);
  if (info.holiday) return `${nice(k)} is already off: ${info.holiday.name}.`;
  if (day === 0 || day === 6) return `${nice(k)} is a ${day ? "Saturday" : "Sunday"}, so there's nothing on the timetable.`;
  const t = await loadTimetable(sectionId);
  if (t.pausedFrom && k >= t.pausedFrom) return `The class isn't following the timetable on ${nice(k)}, so there's nothing to cancel.`;
  if (!info.classes.length) return `There are no classes on the timetable on ${nice(k)}.`;
  if (choose(info.classes, u).length) return `${about || "That"} is already cancelled on ${nice(k)}.`;
  return u.batch && !about ? `Batch ${u.batch} has no labs of its own then on ${nice(k)}.` : `${about || "That lecture"} isn't on the timetable${u.periods ? " at that time" : ""} on ${nice(k)}.`;
}

async function cancel(ctx) {
  const { sectionId, today, u, askDate, ask } = ctx;
  const target = u.subjects.length || u.teachers.length;
  if (!target && !u.periods && !u.batch && !/\b(all|every|entire|whole)\b/i.test(ctx.text)) {
    if (!u.dates.length) return say("Which lecture is cancelled? Tell me the subject or teacher and the day.");
    const info = await dayInfo(sectionId, u.dates[0]), names = [...new Set(info.classes.filter((c) => !c.cancelled).map((c) => c.subject))];
    if (info.holiday || !names.length) return say(await whyEmpty(ctx, u.dates[0], info));
    return ask(`Which one on ${nice(u.dates[0])}?`, "subject", names.map((n) => ({ label: n, text: n })));
  }
  if (!u.dates.length) return askDate(u.away ? `Which day is ${person(u)} away?` : "Which day?");
  if (u.subjects.length + u.teachers.length > 1 && u.dates.length > 1 && !/\b(to|till|until|week)\b/i.test(ctx.text)) return say("That's more than one lecture on more than one day, and I don't want to mix them up. Tell me one day at a time.");
  const steps = [], groups = [], notes = [], empty = [];
  for (const k of u.dates) {
    const info = await dayInfo(sectionId, k), hit = info.holiday ? [] : choose(info.classes, u).filter((c) => !c.cancelled);
    if (!hit.length) { empty.push([k, info, await whyEmpty(ctx, k, info)]); continue; }
    groups.push({ label: nice(k), step: steps.length, field: "classes", items: hit.map((c) => ({ ...line(c), on: c.on, value: idOf(c) })) });
    steps.push({ method: "POST", path: "/day-changes", body: { date: k, classes: hit.filter((c) => c.on).map(idOf), ...(u.reason ? { reason: u.reason } : u.away ? { reason: "Teacher away" } : {}) }, notify: true });
    const ex = info.extras.filter((x) => u.subjects.some((s) => s.id === x.subjectId)); if (ex.length) notes.push(`The extra ${ex[0].subject.name} lecture on ${nice(k)} stays. Remove it in Extra lectures if it's off too.`);
  }
  if (!steps.length) {
    const [k, info, why] = empty[0], extra = info.extras.find((x) => u.subjects.some((s) => s.id === x.subjectId));
    if (extra) return say(`${extra.subject.name} on ${nice(k)} is an extra lecture, not a timetable one. You can delete it in Extra lectures.`, { link: { to: "/extra-lectures", label: "Open Extra lectures" } });
    const next = target && !choose(info.classes, u).length && !info.holiday ? await nextOn(ctx, k) : null;
    return say(why + (next ? ` It's next on ${nice(next)}.` : ""), next ? { choices: [{ label: `Cancel it on ${nice(next)}`, text: `Cancel ${whom({ ...u, subjects: u.subjects.map((s) => ({ name: s.honour ? `${s.name} sir` : s.name })) })} on ${next}` }] } : {});
  }
  notes.push(...empty.map((e) => e[2]), ...pastNote(u.dates, today));
  if (!u.away && u.subjects.length === 1 && groups[0].items.some((i) => i.name.split(",")[0] !== u.subjects[0].name)) notes.push(`There's no ${u.subjects[0].name} lecture then, only the lab.`);
  return say(u.away ? `${cap(person(u))} is away. These would be cancelled:` : "These would be cancelled:", { plan: { groups, notes, steps, confirm: "cancel", undo: true, done: "Cancelled. It won't count towards attendance." } });
}
async function nextOn({ sectionId, u, today }, after) {
  for (let i = 1; i <= 14; i += 1) { const k = plus(after < today ? today : after, i); if (choose(await dayClasses(sectionId, dateOnly(k)), u, null).some((c) => !c.cancelled)) return k; }
  return null;
}

async function dayoff({ sectionId, today, u, askDate }) {
  if (!u.dates.length) return askDate("Which day is off?");
  const steps = [], facts = [], notes = [];
  let marked = 0;
  for (const k of u.dates) {
    const info = await dayInfo(sectionId, k), n = info.classes.filter((c) => !c.cancelled).length;
    if (info.holiday) { notes.push(`${nice(k)} is already off: ${info.holiday.name}.`); continue; }
    if ([0, 6].includes(dow(k))) { notes.push(`${nice(k)} is a ${dow(k) ? "Saturday" : "Sunday"}, so there's nothing to cancel.`); continue; }
    marked += info.marked; if (info.extras.length) notes.push(`${many(info.extras.length, "extra lecture")} on ${nice(k)} would stay.`);
    facts.push([nice(k), n ? many(n, "class", "classes") + " off" : "no classes on the timetable"]);
    steps.push({ method: "POST", path: "/day-changes", body: { date: k, wholeDay: true, ...(u.reason ? { reason: u.reason } : {}) }, notify: true });
  }
  if (!steps.length) return say(notes.join(" "));
  if (marked) notes.push(`${many(marked, "mark")} already made would be removed, since the classes didn't happen.`);
  notes.push(...pastNote(steps.map((s) => s.body.date), today));
  // One notice for a longer break, not one per day
  if (steps.length > 1) { steps.forEach((s) => delete s.notify); const days = steps.map((s) => s.body.date); steps.push({ method: "POST", path: "/announcements", onlyIfNotify: true, body: { title: `No college: ${list(days.map(nice))}`.slice(0, 200), body: u.reason || undefined, type: "holiday", date: days[0] } }); }
  return say(`No college${u.reason ? ` (${u.reason})` : ""}:`, { plan: { facts, notes, steps, confirm: `Mark ${facts.length > 1 ? `${facts.length} days` : facts[0][0]} as off`, undo: true, done: "Done. It won't count towards attendance." } });
}

async function restore(ctx) {
  const { sectionId, today, u, ask, undo } = ctx, target = u.subjects.length || u.teachers.length;
  if (!u.dates.length) {
    const from = dateOnly(today), [h, c] = await Promise.all([
      target ? [] : prisma.holidayCalendar.findMany({ where: { sectionId, date: { gte: from } }, orderBy: { date: "asc" }, take: 5 }),
      prisma.cancellation.findMany({ where: { sectionId, date: { gte: from }, status: "cancelled", ...(u.subjects.length ? { subjectId: { in: u.subjects.map((s) => s.id) } } : {}) }, orderBy: { date: "asc" }, take: 30 }),
    ]);
    const days = [...new Set([...c, ...h].map((x) => x.date.toISOString().slice(0, 10)))].sort().slice(0, 5);
    return days.length ? ask("Which day is back on?", "date", days.map((d) => ({ label: nice(d), text: d }))) : say(`${target ? `${whom(u)} isn't` : "Nothing is"} cancelled in the coming days.`);
  }
  const steps = [], facts = [], notes = [], back = [];
  for (const k of u.dates) {
    const info = await dayInfo(sectionId, k);
    if (info.holiday) {
      if (target) { notes.push(`The whole of ${nice(k)} is off (${info.holiday.name}). Say "college is on after all ${k}" first.`); continue; }
      steps.push({ method: "DELETE", path: `/day-changes/${k}` }); facts.push([nice(k), `no longer off (${info.holiday.name})`]); back.push(`College is on after all on ${nice(k)}`); continue;
    }
    const mine = undo?.get(k), off = choose(info.classes, u).filter((c) => c.cancelled && (!mine || mine.some((x) => x?.timetableSlotId === c.timetableSlotId && x.subjectId === c.subjectId && (x.batchNumber ?? null) === c.batchNumber)));
    const records = await prisma.cancellation.findMany({ where: { sectionId, date: dateOnly(k) } });
    for (const c of off) {
      const r = records.find((x) => x.timetableSlotId === c.timetableSlotId && x.subjectId === c.subjectId && (!x.batchNumber || x.batchNumber === c.batchNumber)); if (!r || steps.some((s) => s.path.endsWith(r.id))) continue;
      if (r.status === "rescheduled") { notes.push(`${c.subject} on ${nice(k)} has a make-up class. Remove that in Reschedules first.`); continue; }
      steps.push({ method: "DELETE", path: `/cancellations/${r.id}` }); facts.push([`${nice(k)}, ${START[c.slotIndex]}`, line(c).name]); back.push(`${c.subject} is on after all on ${nice(k)}`);
    }
    if (!off.length) notes.push(`${target ? `${whom(u)} isn't` : "Nothing is"} cancelled on ${nice(k)}.`);
  }
  if (!steps.length) return say(notes.join(" "));
  steps.push({ method: "POST", path: "/announcements", onlyIfNotify: true, body: { title: (new Set(back).size === 1 ? back[0] : `Back on: ${[...new Set(back.map((b) => b.replace(" is on after all on ", ", ")))].join("; ")}`).slice(0, 200), type: "notice", date: u.dates[0] } });
  return say("Back on the timetable:", { plan: { facts, notes: [...notes, "If it was already marked, mark it again."], steps, confirm: "Put it back on", done: "It's back on." } });
}

async function extra(ctx) {
  const { sectionId, today, u, ask, askDate, subjects, text } = ctx;
  if (!u.subjects.length && u.teachers.length === 1) { const own = subjects.filter((s) => s.teacher === u.teachers[0].name); if (own.length === 1) u.subjects = [own[0]]; else if (own.length) return ask(`Which of ${u.teachers[0].name}'s subjects?`, "subject", own.map((s) => ({ label: s.name, text: s.name }))); }
  if (!u.subjects.length) return subjects.length ? ask("Which subject is it for?", "subject", subjects.slice(0, 14).map((s) => ({ label: s.name, text: s.name }))) : say("Add this semester's subjects first. Then I can add lectures for them.", { link: { to: "/admin", label: "Open Admin" } });
  if (u.subjects.length > 1) return say("Tell me one extra lecture at a time, so you can check each one.");
  if (!u.dates.length) return askDate("Which day?");
  if (u.time === null && !/time (is )?not (decided|fixed)/i.test(text)) return ask("What time does it start?", "time", [{ label: "Not decided yet", text: "time not decided" }]);
  const s = u.subjects[0], startTime = u.time === null ? null : clock(u.time), steps = [], facts = [["Subject", s.name]], notes = [...pastNote(u.dates, today)];
  for (const k of u.dates) {
    const info = await dayInfo(sectionId, k); if (info.holiday) notes.push(`${nice(k)} is marked as off (${info.holiday.name}). The extra lecture still counts.`);
    const clash = u.time === null || info.holiday ? null : info.classes.find((c) => !c.cancelled && (!u.batch || !c.batchNumber || c.batchNumber === u.batch) && u.time < SLOT_TIMES[c.slotIndex + c.hours - 1] + 60 && u.time + 60 > SLOT_TIMES[c.slotIndex]);
    if (clash) notes.push(`${clash.subject} is on the timetable at ${START[clash.slotIndex]} that day.`);
    if (info.extras.some((x) => x.subjectId === s.id && (x.startTime || null) === startTime && (x.batchNumber || null) === (u.batch || null))) return say(`That extra ${s.name} lecture is already added on ${nice(k)}.`);
    steps.push({ method: "POST", path: "/extra-lectures", body: { date: k, subjectId: s.id, ...(startTime ? { startTime } : {}), online: u.online, ...(u.batch ? { batchNumber: u.batch } : {}), ...(u.reason ? { reason: u.reason } : {}) }, notify: true });
  }
  facts.push(["Day", list(u.dates.map(nice))], ["Time", startTime ? time12(startTime) : "not decided"], ["Where", u.online ? "online" : "in person"], ...(ctx.personal ? [] : [["For", u.batch ? `batch ${u.batch}` : "the whole class"]]));
  if (u.room) notes.push(`I can't save room ${u.room} for an extra lecture. Put it in a notice if people need it.`);
  return say("An extra lecture:", { plan: { facts, notes, steps, confirm: "Add the lecture", done: "Added. It counts once it's marked.", link: { to: "/extra-lectures", label: "See extra lectures" } } });
}

async function room(ctx) {
  const { sectionId, today, u, ask, askDate } = ctx;
  if (!u.dates.length) return askDate("Which day is the room different?");
  if (u.dates.length > 1) return say("Tell me one day at a time for rooms.");
  if (!u.room) return ask("Which room is it now?", "room");
  const k = u.dates[0], info = await dayInfo(sectionId, k), hit = info.holiday ? [] : choose(info.classes, u).filter((c) => !c.cancelled);
  if (!hit.length) return say(await whyEmpty(ctx, k, info));
  if (hit.length > 1 && !u.subjects.length && !u.teachers.length && !u.periods && !u.batch && !/\b(all|every|everything|classes|lectures)\b/i.test(ctx.text)) return ask(`Which class moves to ${u.room} on ${nice(k)}?`, "subject", [...[...new Set(hit.map((c) => c.subject))].map((n) => ({ label: n, text: n })), { label: "All of them", text: "all classes" }]);
  if (hit.every((c) => (c.roomNow || c.room || "").toLowerCase() === u.room.toLowerCase())) return say(`That's already in ${u.room} on ${nice(k)}.`);
  const value = (c) => ({ ...idOf(c), room: u.room });
  return say(`Moves ${u.room === "Online" ? "online" : `to ${/^\d/.test(u.room) ? `room ${u.room}` : u.room}`}, only on ${nice(k)}:`, { plan: { groups: [{ label: nice(k), step: 0, field: "rooms", items: hit.map((c) => ({ ...line(c), on: true, value: value(c) })) }], notes: pastNote([k], today), steps: [{ method: "PUT", path: `/day-changes/${k}/rooms`, body: { rooms: hit.map(value) }, notify: true }], confirm: "room", done: "Done. The new room shows on Today." } });
}

async function deadline({ today, u, askDate, text, personal }) {
  if (!u.dates.length) return askDate(u.type === "assignment" ? "When is it due?" : `When is the ${u.what}?`);
  if (u.dates.length > 1) return say("Tell me one date at a time for this.");
  const s = u.subjects[0], own = u.title || "", bare = new RegExp(`^(the |an? )?${u.what}s?$`, "i").test(own) || !own;
  const title = (bare ? `${s ? `${s.name} ` : ""}${u.what}` : own).slice(0, 150), at = u.time !== null ? time12(clock(u.time)) : null, k = u.dates[0];
  return say(personal ? "A reminder for you:" : `${cap(u.type)} for the notice board:`, { plan: { edit: { step: 0, field: "title", label: "Title", value: cap(title) }, facts: [[u.type === "assignment" ? "Due" : "On", `${nice(k)}${at ? `, ${at}` : ""}`], ...(u.batch ? [["For", `batch ${u.batch}`]] : [])], notes: pastNote([k], today), steps: [{ method: "POST", path: "/announcements", body: { title: cap(title), type: u.type, date: k, body: [at ? `${u.type === "assignment" ? "Due by" : "Starts at"} ${at}.` : "", u.batch && !/batch/i.test(title) ? `Batch ${u.batch} only.` : "", u.reason || ""].filter(Boolean).join(" ") || undefined } }], confirm: personal ? "Save it" : "Post it", done: personal ? "Saved in your reminders." : "Posted on the notice board.", link: { to: "/notices", label: personal ? "See reminders" : "See notices" } } });
}

async function notice({ today, u, personal }) {
  if (!u.title) return say("What should the notice say? Type it like this: notice: bring your ID cards tomorrow.");
  // The title is shown on later days too, so "tomorrow" gets its date
  const k = u.dates[0] || today, title = u.title.replace(/\b(today|tomorrow|day after tomorrow)\b/i, (w) => (u.dates.length === 1 ? `${w} (${nice(k)})` : w)).slice(0, 150);
  return say(personal ? "A reminder for you:" : "A notice for everyone:", { plan: { edit: { step: 0, field: "title", label: "Notice", value: cap(title) }, facts: [["Date", nice(k)]], notes: pastNote([k], today), steps: [{ method: "POST", path: "/announcements", body: { title: cap(title), type: "notice", date: k } }], confirm: personal ? "Save it" : "Post it", done: personal ? "Saved in your reminders." : "Posted on the notice board.", link: { to: "/notices", label: personal ? "See reminders" : "See notices" } } });
}

async function move(ctx) {
  const { sectionId, today, u, ask, askDate, text } = ctx;
  if (u.subjects.length !== 1 && u.teachers.length !== 1) return u.subjects.length ? say("Tell me one lecture at a time to move.") : ask("Which subject moves?", "subject", ctx.subjects.slice(0, 14).map((s) => ({ label: s.name, text: s.name })));
  if (!u.fromDates.length) return askDate("Which day's lecture is being moved?");
  if (!u.toDates.length) return ask(`Which day${u.toTime === null ? " and time" : ""} does it move to?`, "newDate");
  if (u.fromDates.length > 1 || u.toDates.length > 1) return say("Tell me one lecture and one new day at a time.");
  const k = u.fromDates[0], to = u.toDates[0], info = await dayInfo(sectionId, k), hit = info.holiday ? [] : choose(info.classes, u, u.fromPeriods).filter((c) => !c.cancelled);
  if (!hit.length) return say(await whyEmpty({ ...ctx, u: { ...u, periods: u.fromPeriods } }, k, info));
  const starts = [...new Set(hit.map((c) => `${c.slotIndex}|${c.subjectId}`))];
  if (starts.length > 1) return ask(`There's more than one on ${nice(k)}. Which one moves?`, "period", starts.map((x) => hit.find((c) => `${c.slotIndex}|${c.subjectId}` === x)).map((c) => ({ label: `${START[c.slotIndex]}, ${c.subject}`, text: `period ${c.slotIndex < 4 ? c.slotIndex + 1 : c.slotIndex}` })));
  if (u.toTime === null && !/time (is )?not (decided|fixed)/i.test(text)) return ask(`What time on ${nice(to)}?`, "time", [{ label: "Not decided yet", text: "time not decided" }]);
  const startTime = u.toTime === null ? null : clock(u.toTime), after = await dayInfo(sectionId, to), notes = [...pastNote([to], today)];
  const clash = u.toTime === null || after.holiday ? null : after.classes.find((c) => !c.cancelled && u.toTime < SLOT_TIMES[c.slotIndex + c.hours - 1] + 60 && u.toTime + 60 > SLOT_TIMES[c.slotIndex]);
  if (clash) notes.push(`${clash.subject} is on the timetable at ${START[clash.slotIndex]} that day.`);
  if (after.holiday) notes.push(`${nice(to)} is marked as off (${after.holiday.name}).`);
  const batches = hit.map((c) => c.batchNumber), lots = batches[0] === null || hit.length >= 4 ? [null] : batches, name = hit[0].subject;
  return say(`${name} moves:`, { plan: { facts: [["From", `${nice(k)}, ${START[hit[0].slotIndex]}`], ["To", `${nice(to)}, ${startTime ? time12(startTime) : "time not decided"}`], ...(ctx.personal ? [] : [["For", batches[0] === null ? "the whole class" : `batch ${list(batches.map(String))}`]])], notes,
    steps: [{ method: "POST", path: "/day-changes", body: { date: k, classes: hit.map(idOf), reason: `Moved to ${nice(to)}` } },
      ...lots.map((b) => ({ method: "POST", path: "/extra-lectures", body: { date: to, subjectId: hit[0].subjectId, ...(startTime ? { startTime } : {}), ...(b ? { batchNumber: b } : {}), reason: `Moved from ${nice(k)}` } })),
      { method: "POST", path: "/announcements", onlyIfNotify: true, body: { title: `${name} moved from ${nice(k)} to ${nice(to)}${startTime ? `, ${time12(startTime)}` : ""}`.slice(0, 200), type: "notice", date: to } }],
    confirm: "Move the lecture", done: "Moved. The old one is cancelled and the new one is an extra lecture.", link: { to: "/extra-lectures", label: "See extra lectures" } } });
}

/** Questions about a day or what's due. Anything else gets an honest "not yet". */
async function look({ sectionId, today, u, text }) {
  if (/\b(due|deadlines?|assignments?|submissions?|tests?|quiz(?:zes)?|exams?|viva)\b/i.test(text)) {
    const rows = await prisma.announcement.findMany({ where: { sectionId, type: { in: ["assignment", "test", "quiz"] }, date: { gte: dateOnly(u.dates[0] || today), ...(u.dates.length ? { lte: dateOnly(u.dates[u.dates.length - 1]) } : {}) } }, orderBy: { date: "asc" }, take: 12 });
    return say(rows.length ? "Coming up:" : `Nothing is due ${u.dates.length ? `on ${list(u.dates.map(nice))}` : "in the coming days"}.`, rows.length ? { view: rows.map((r) => ({ time: nice(r.date.toISOString().slice(0, 10)), name: r.title, note: r.body })) } : {});
  }
  const about = u.subjects.length || u.teachers.length;
  if (!about && !u.dates.length && !/\b(lectures?|class(?:es)?|labs?|timetable|college|schedule|cancell?ed)\b/i.test(text)) return say("I can't answer questions like that yet. For now I handle changes to the timetable, extra lectures, deadlines and notices, and I can tell you what's on.", { choices: EXAMPLES.map((t) => ({ label: t, text: t })) });
  const k = u.dates[0] || today, info = await dayInfo(sectionId, k);
  if (info.holiday) return say(`${nice(k)} is off: ${info.holiday.name}.${info.extras.length ? ` There's still ${many(info.extras.length, "extra lecture")}.` : ""}`);
  const at = (c) => SLOT_TIMES[c.slotIndex], shown = about || u.periods ? choose(info.classes, u) : info.classes, extras = about ? info.extras.filter((x) => u.subjects.some((s) => s.id === x.subjectId)) : info.extras;
  const view = [...shown.map((c) => [at(c), { ...line(c), off: c.cancelled }]), ...extras.map((x) => [x.startTime ? Number(x.startTime.slice(0, 2)) * 60 + Number(x.startTime.slice(3)) : 9999, { time: x.startTime ? time12(x.startTime).replace(/ .m$/, "") : "", name: `${x.subject.name}${x.batchNumber ? `, batch ${x.batchNumber}` : ""}`, note: x.online ? "extra, online" : "extra" }])].sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  if (!view.length) return say(about ? `${whom(u)} isn't on the timetable on ${nice(k)}.` : `Nothing is on the timetable on ${nice(k)}.`);
  return say(`${nice(k)}:`, { view });
}
module.exports = router;
