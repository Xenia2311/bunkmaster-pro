import { shiftDate, todayISO } from "./dates";

/**
 * Spread unprepared topics over the days before the exam, most valuable first.
 * Each day gets a fair share of marks; the last day or two are for revision.
 */
export function studyPlan(topics, examDate, today = todayISO()) {
  const days = [];
  for (let d = today; d < examDate && days.length < 120; d = shiftDate(d, 1)) days.push({ date: d, topics: [], revise: false });
  if (!days.length) return [];
  const reviseDays = days.length >= 10 ? 2 : days.length >= 4 ? 1 : 0;
  const learn = days.slice(0, days.length - reviseDays);
  days.slice(days.length - reviseDays).forEach((d) => { d.revise = true; });
  const todo = topics.filter((t) => !t.prepared);
  const weight = (t) => Math.max(2, t.marksPerPaper || 5);
  let left = todo.reduce((s, t) => s + weight(t), 0), i = 0;
  learn.forEach((day, n) => {
    const share = left / (learn.length - n);
    let load = 0;
    while (i < todo.length && (load === 0 || load + weight(todo[i]) / 2 <= share)) { load += weight(todo[i]); day.topics.push(todo[i]); i++; }
    left -= load;
  });
  return days;
}

/** Build a paper of real past questions, choosing recurring topics more often */
export function practicePaper(topics, target, random = Math.random) {
  const pool = topics.map((t) => ({ t, qs: t.questions.filter((q) => q.marks) })).filter((x) => x.qs.length);
  const chosen = [];
  let total = 0;
  while (pool.length && total < target) {
    const fits = pool.filter((x) => x.qs.some((q) => q.marks <= target - total));
    if (!fits.length) break;
    const sum = fits.reduce((s, x) => s + x.t.papersCount ** 1.5, 0);
    let r = random() * sum, pick = fits[fits.length - 1];
    for (const x of fits) { r -= x.t.papersCount ** 1.5; if (r <= 0) { pick = x; break; } }
    const options = pick.qs.filter((q) => q.marks <= target - total);
    const q = options[Math.floor(random() * options.length)];
    chosen.push({ ...q, unit: pick.t.unit }); total += q.marks;
    pool.splice(pool.indexOf(pick), 1);
  }
  return { questions: chosen.sort((a, b) => a.marks - b.marks), total };
}
