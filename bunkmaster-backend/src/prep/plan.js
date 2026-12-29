/**
 * Adaptive study plan across all of a student's exams. Nothing is stored about
 * the plan itself: it is worked out again from what is left, the days left and
 * the time per day. So ticking a topic, missing a day, moving an exam or
 * uploading a new paper changes it straight away.
 */
const DAY = 86400000;
const WEIGHT = { high: 4, medium: 3, unknown: 2.5, low: 2, unasked: 1 };

const minutesFor = (t) => {
  if (t.marksPerPaper) return Math.round(Math.min(75, Math.max(20, 15 + t.marksPerPaper * 5)) / 5) * 5;
  return Math.min(50, 25 + 5 * (t.readFrom?.length || 0)); // more in the notes means more to read
};

/**
 * exams: [{ subjectId, name, date (ms, UTC midnight), topics: [{ id, title, prepared, preparedAt, ... }] }]
 */
function buildPlan({ exams, minutesPerDay, today }) {
  const subjects = exams.filter((e) => e.date > today).map((e) => {
    const todo = e.topics.filter((t) => !t.prepared).map((t, i) => ({ t, minutes: minutesFor(t), rank: (t.weight ?? WEIGHT[t.likelihood] ?? 2) * 1000 - i }))
      .sort((a, b) => b.rank - a.rank);
    const days = Math.round((e.date - today) / DAY);
    return { ...e, days, todo, left: todo.reduce((s, x) => s + x.minutes, 0), all: todo.reduce((s, x) => s + x.minutes, 0) || 1 };
  });
  const item = (s, x) => ({
    subjectId: s.subjectId, subject: s.name, id: x.t.id, source: x.t.source, title: x.t.title, minutes: x.minutes,
    likelihood: x.t.likelihood, unit: x.t.unit, questionIds: x.t.questionIds, readFrom: x.t.readFrom?.[0] || null,
  });

  const doneToday = exams.flatMap((e) => e.topics.filter((t) => t.prepared && t.preparedAt >= today).map((t) => ({ ...item(e, { t, minutes: minutesFor(t) }), done: true })));
  subjects.sort((a, b) => a.date - b.date);
  const revises = (s) => s.days > 2; // enough time to keep the last day for revision
  const last = subjects.length ? subjects[subjects.length - 1].date : today;
  const days = [];
  for (let d = today; d <= last && days.length < 200; d += DAY) {
    const revise = subjects.filter((s) => s.date - d === DAY && revises(s));
    // Work already done today counts, otherwise finishing early would only bring more
    const done = d === today ? doneToday.reduce((s, x) => s + x.minutes, 0) : 0;
    days.push({
      at: d, date: new Date(d).toISOString().slice(0, 10), items: [], room: Math.max(0, minutesPerDay * (revise.length ? 0.4 : 1) - done),
      revise: revise.map((s) => ({ subjectId: s.subjectId, subject: s.name })), exams: subjects.filter((s) => s.date === d).map((s) => s.name),
    });
  }
  const canLearn = (s, d) => d < s.date - (revises(s) ? DAY : 0);
  const roomFor = (s, from) => days.reduce((n, x) => (x.at >= from && canLearn(s, x.at) ? n + x.room : n), 0);

  // Step 1: what fits? Before each exam, everything due by then has to fit in the
  // days until then. If it doesn't, some topics have to go.
  const dropped = [];
  subjects.forEach((s, k) => {
    const due = subjects.slice(0, k + 1);
    const limit = roomFor(s, today) * 0.95;
    while (due.reduce((n, x) => n + x.left, 0) > limit) {
      // Shared fairly: the subject that has kept the biggest share gives up its
      // least valuable topic, so no exam is abandoned to perfect another
      const from = due.filter((x) => x.todo.length).sort((x, y) => y.left / y.all - x.left / x.all)[0];
      if (!from) break;
      const x = from.todo.pop();
      from.left -= x.minutes; dropped.push({ s: from, x });
    }
  });

  // Step 2: put it on days. Subjects take turns by how far behind they are, but
  // when an exam's work only just fits, that exam comes first.
  for (const day of days) {
    const open = () => subjects.filter((s) => s.todo.length && canLearn(s, day.at));
    const pressure = (after) => {
      let worst = { load: 0, s: null }, sum = 0;
      for (const s of subjects) {
        sum += s.left;
        if (!s.todo.length) continue;
        const load = sum / Math.max(1, roomFor(s, day.at + (after ? DAY : 0)));
        if (load > worst.load) worst = { load, s };
      }
      return worst;
    };
    const place = (s, x) => { s.left -= x.minutes; day.room -= x.minutes; day.items.push(item(s, x)); };
    for (;;) {
      const list = open();
      if (!list.length || day.room <= 0) break;
      const { load, s: tight } = pressure(false);
      const pace = (s) => s.left / Math.max(1, (s.date - day.at) / DAY - (revises(s) ? 1 : 0));
      const order = load > 0.85 ? list.filter((s) => s.date <= tight.date).concat(list.filter((s) => s.date > tight.date)) : [...list].sort((x, y) => pace(y) - pace(x));
      const lastChance = list.filter((s) => !roomFor(s, day.at + DAY)); // no later day to learn this
      if (lastChance.length) order.sort((x, y) => lastChance.includes(y) - lastChance.includes(x));
      const next = order.find((s) => s.todo[0].minutes <= day.room + 10) || (day.items.length ? null : order[0]);
      if (!next) break;
      place(next, next.todo.shift());
      // With time to spare, spread the work instead of front-loading it all
      if (day.items.reduce((n, y) => n + y.minutes, 0) >= minutesPerDay * 0.5 && pressure(true).load <= 0.6) break;
    }
  }
  // Use any gaps for the best of what was dropped
  dropped.sort((x, y) => y.x.rank - x.x.rank);
  for (const { s, x } of dropped) {
    const day = days.find((d) => canLearn(s, d.at) && d.room >= x.minutes);
    if (day) { day.room -= x.minutes; day.items.push(item(s, x)); } else s.todo.push(x);
  }

  const notFitting = subjects.flatMap((s) => s.todo.map((x) => item(s, x)));
  const perSubject = subjects.map((s) => ({
    subjectId: s.subjectId, name: s.name, date: new Date(s.date).toISOString().slice(0, 10), daysLeft: s.days,
    total: s.topics.length, done: s.topics.filter((t) => t.prepared).length, notFitting: s.todo.length, basis: s.basis,
  }));
  // Smallest daily time that fits everything, to suggest when it doesn't
  return { days: days.map(({ at, room, ...d }) => d), doneToday, notFitting, subjects: perSubject };
}

function plan(input) {
  const result = buildPlan(input);
  if (result.notFitting.length) {
    for (let m = input.minutesPerDay + 30; m <= 720; m += 30) {
      if (!buildPlan({ ...input, minutesPerDay: m }).notFitting.length) { result.minutesNeeded = m; break; }
    }
  }
  return { minutesPerDay: input.minutesPerDay, ...result };
}
module.exports = { plan, minutesFor };
