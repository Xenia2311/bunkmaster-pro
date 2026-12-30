/** Which lab batch a roll number belongs to, or undefined when no range covers it */
function batchForRoll(ranges, roll) {
  if (!Array.isArray(ranges) || !roll) return undefined;
  return ranges.find((r) => roll >= r.from && roll <= r.to)?.batch;
}
module.exports = { batchForRoll };
