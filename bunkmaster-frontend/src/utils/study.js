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
