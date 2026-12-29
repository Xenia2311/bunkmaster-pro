const test = require("node:test");
const assert = require("node:assert/strict");
const { parsePaper } = require("../src/prep/parsePaper");
const { analyse, Space, cos } = require("../src/prep/analysis");
const { parseSyllabus } = require("../src/prep/passages");
const { bunkMath } = require("../src/utils/bunkMath");
const parse = (text) => parsePaper([{ page: 1, text }]);

test("reads bracket marks, sub-questions and OR", () => {
  const q = parse("Time: 3 Hours   Max Marks: 70\nQ1. Attempt all:\n(a) Explain paging. [7]\nOR\n(b) Explain segmentation in\nmemory management. (8 Marks)\nQ2. What is thrashing? [5+2]");
  assert.deepEqual(q.map((x) => [x.label, x.text, x.marks]), [
    ["Q1(a)", "Explain paging.", 7], ["Q1(b)", "Explain segmentation in memory management.", 8], ["Q2", "What is thrashing?", 7]]);
});
test("shares marks from 'any five [5 x 2 = 10]'", () => {
  const q = parse("Q.1 Attempt any five: [5 x 2 = 10]\na) Define process.\nb) Define thread.");
  assert.deepEqual(q.map((x) => x.marks), [2, 2]);
});
test("reads a marks column, and doesn't mistake trailing numbers for marks", () => {
  const col = parse("1. Explain paging      7\n2. Explain threads      8\n3. Explain deadlock      10");
  assert.deepEqual(col.map((x) => x.marks), [7, 8, 10]);
  assert.equal(parse("Q1. Convert to binary 45")[0].marks, null);
});
test("fixes a closing bracket misread by a scan", () => {
  assert.equal(parse("Q1. Explain ACID properties. [71")[0].marks, 7);
  assert.equal(parse("Q1. Explain ACID properties. [10l")[0].marks, 10);
});
test("keeps multiple-choice options with their question", () => {
  const q = parse("1. Which layer does routing in the OSI model?\n(a) Physical\n(b) Network\n(c) Transport\n(d) Session\n2. Which protocol is connectionless? \n(a) TCP\n(b) UDP\n(c) FTP\n(d) SSH");
  assert.equal(q.length, 2); assert.match(q[0].text, /Network/);
});
test("empty or junk papers give no questions and no crash", () => {
  assert.deepEqual(parse(""), []); assert.deepEqual(parse("%%%% ____ 123"), []);
  assert.equal(analyse({ papers: [], passages: [], syllabus: [] }).topics.length, 0);
});

const paper = (year, qs) => ({ id: `p${year}`, title: `${year}`, examYear: year, createdAt: 0, questions: qs.map(([text, marks], i) => ({ id: `${year}-${i}`, text, marks })) });
const papers = [
  paper(2025, [["Explain paging with a diagram", 8], ["Discuss CPU scheduling algorithms", 7]]),
  paper(2024, [["What is paging? Explain page tables", 8], ["Explain RAID levels", 5]]),
  paper(2023, [["Describe paging and segmentation", 8], ["Explain CPU scheduling algorithms with examples", 7]]),
];
test("groups the same topic across years and ranks repeats first", () => {
  const a = analyse({ subject: "Operating Systems", papers, passages: [], syllabus: [] });
  assert.match(a.topics[0].title, /paging/i); assert.equal(a.topics[0].papersCount, 3); assert.equal(a.topics[0].likelihood, "high");
  assert.equal(a.topics.find((t) => /RAID/.test(t.title)).likelihood, "low");
});
test("never claims a likelihood from fewer than three papers", () => {
  const a = analyse({ papers: papers.slice(0, 2), passages: [], syllabus: [] });
  assert.ok(a.topics.every((t) => t.likelihood === "unknown")); assert.equal(a.backtest, null);
});
test("one shared generic word is not the same topic", () => {
  const s = new Space(["Explain RAID levels", "Explain levels of abstraction in architecture"]);
  assert.ok(cos(s.vec("Explain RAID levels"), s.vec("Explain levels of abstraction in architecture")) < 0.3);
});
test("syllabus units are split into topics", () => {
  const u = parseSyllabus("Syllabus\nUnit I: Intro\nPaging, segmentation\nUnit II: Files\nInodes, RAID (6 Hours)");
  assert.deepEqual(u.map((x) => [x.name, x.title, x.topics]), [["Unit I", "Intro", ["Paging", "segmentation"]], ["Unit II", "Files", ["Inodes", "RAID"]]]);
});
test("bunk maths agrees with brute force", () => {
  for (const target of [60, 75, 85]) for (let t = 1; t <= 40; t++) for (let a = 0; a <= t; a++) {
    const r = bunkMath(a, t, target);
    if (a * 100 >= target * t) { let k = 0; while (a * 100 >= target * (t + k + 1)) k++; assert.equal(r.canSkip, k, `${a}/${t}@${target}`); }
    else { let k = 0; while ((a + k) * 100 < target * (t + k)) k++; assert.equal(r.mustAttend, k, `${a}/${t}@${target}`); }
  }
});
