const test = require("node:test"), assert = require("node:assert/strict");
const { batchForRoll } = require("../src/utils/batchRanges");
test("a roll number finds its batch, and only inside a range", () => {
  const r = [{ from: 1, to: 20, batch: 1 }, { from: 21, to: 40, batch: 3 }];
  assert.equal(batchForRoll(r, 20), 1); assert.equal(batchForRoll(r, 21), 3); assert.ok(!batchForRoll(r, 41)); assert.ok(!batchForRoll(r, null)); assert.ok(!batchForRoll(null, 5));
});
