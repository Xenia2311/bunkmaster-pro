const test = require("node:test");
const assert = require("node:assert/strict");
const { splitPapers, splitSyllabus, classify, nameScore, yearOf } = require("../src/prep/split");
const { plan } = require("../src/prep/plan");
const { analyse } = require("../src/prep/analysis");
const { parseSyllabus } = require("../src/prep/passages");
const DAY = 86400000, T0 = Date.UTC(2027, 0, 4);
const topic = (id, o = {}) => ({ id, title: id, prepared: false, preparedAt: 0, readFrom: [], likelihood: "low", marksPerPaper: 7, ...o }); // 50 min
const exam = (name, inDays, topics) => ({ subjectId: name, name, date: T0 + inDays * DAY, topics });

test("subject names match across abbreviations, but I and II, or theory and lab, don't mix", () => {
  for (const [a, b] of [["DBMS", "Database Management Systems"], ["Engg Maths-II", "Engineering Mathematics II"], ["O.S.".replace(/\./g, ""), "Operating Systems"], ["Operatng Systems", "Operating Systems"]]) assert.ok(nameScore(a, b) >= 0.8, `${a} / ${b}`);
  for (const [a, b] of [["Engineering Mathematics I", "Engineering Mathematics II"], ["Operating Systems Lab", "Operating Systems"], ["Data Structures", "Database Systems"], ["Computer Networks", "Computer Graphics"]]) assert.ok(nameScore(a, b) < 0.8, `${a} / ${b}`);
});
test("the exam year isn't confused with the syllabus pattern year", () => {
  assert.equal(yearOf("End Sem Exam Nov 2024 (2019 Pattern)"), 2024);
  assert.equal(yearOf("Examination May 2023-24"), 2024); assert.equal(yearOf("Winter 2023-24"), 2023); assert.equal(yearOf("no year here"), null);
});
test("a question bank with subject and year headings is split", () => {
  const subs = [{ id: "os", name: "Operating Systems", text: "" }, { id: "cn", name: "Computer Networks", text: "" }];
  const parts = splitPapers([{ page: 1, text: "Operating Systems\n2023\nQ1. Explain paging in detail. [7]\nQ2. Explain threads. [7]\n2022\nQ1. Explain deadlock. [7]\nComputer Networks\n2023\nQ1. Explain the OSI model. [7]" }], subs);
  assert.deepEqual(parts.map((p) => [classify(p, subs).subjectId, p.examYear, p.questions.length]), [["os", 2023, 2], ["os", 2022, 1], ["cn", 2023, 1]]);
});
test("one paper running over two pages stays whole", () => {
  const parts = splitPapers([{ page: 1, text: "Subject: Operating Systems\nTime: 3 Hours Max. Marks: 70\nMay 2024\nQ1. Explain paging. [7]\nQ2. Explain threads. [7]" }, { page: 2, text: "Q3. Explain deadlock. [7]\nQ4. Explain semaphores. [7]" }], []);
  assert.equal(parts.length, 1); assert.equal(parts[0].questions.length, 4);
});
test("an unknown subject is flagged, not forced somewhere", () => {
  const subs = [{ id: "os", name: "Operating Systems", text: "paging deadlock threads" }];
  const [p] = splitSyllabus([{ page: 1, text: "Course Title: Machine Learning\nUnit I: Basics\nRegression, classification and clustering methods\nUnit II: Networks\nPerceptron, backpropagation and activation functions" }], subs);
  assert.equal(classify(p, subs).subjectId, null); assert.equal(p.title, "Machine Learning");
});

test("the plan rolls unfinished work forward and never drops it silently", () => {
  const topics = Array.from({ length: 8 }, (_, i) => topic(`t${i}`));
  const input = { exams: [exam("OS", 6, topics)], minutesPerDay: 120 };
  const a = plan({ ...input, today: T0 }), b = plan({ ...input, today: T0 + 2 * DAY });
  const planned = (p) => p.days.flatMap((d) => d.items).length + p.notFitting.length;
  assert.equal(planned(a), 8); assert.equal(planned(b), 8);
  assert.ok(b.days[0].items.length > 0 && b.days[0].items[0].id === "t0", "two missed days: the first topic is still first");
});
test("finishing today's work early doesn't pile more on today", () => {
  const topics = Array.from({ length: 8 }, (_, i) => topic(`t${i}`));
  const before = plan({ exams: [exam("OS", 10, topics)], minutesPerDay: 100, today: T0 });
  const n = before.days[0].items.length;
  const done = topics.map((t, i) => (i < n ? { ...t, prepared: true, preparedAt: T0 } : t));
  const after = plan({ exams: [exam("OS", 10, done)], minutesPerDay: 100, today: T0 });
  assert.equal(after.doneToday.length, n); assert.ok(after.days[0].items.length <= 1);
});
test("two exams share the day, and the likeliest topics come first", () => {
  const p = plan({ exams: [exam("OS", 4, [topic("rare"), topic("sure", { likelihood: "high" })]), exam("CN", 12, [topic("cn1"), topic("cn2")])], minutesPerDay: 120, today: T0 });
  assert.equal(p.days[0].items[0].id, "sure"); assert.deepEqual(new Set(p.days.flatMap((d) => d.items).map((x) => x.subject)), new Set(["OS", "CN"]));
  for (const d of p.days) for (const x of d.items) assert.ok(Date.parse(d.date) < T0 + (x.subject === "OS" ? 4 : 12) * DAY, "nothing is planned after its exam");
  assert.equal(p.days.find((d) => d.revise.length).revise[0].subject, "OS");
});
test("when time runs out it says so, keeps the best topics and suggests a daily time", () => {
  const topics = [...Array.from({ length: 10 }, (_, i) => topic(`low${i}`)), topic("sure", { likelihood: "high" })];
  const p = plan({ exams: [exam("OS", 3, topics)], minutesPerDay: 60, today: T0 });
  assert.ok(p.notFitting.length > 0 && !p.notFitting.some((x) => x.id === "sure")); assert.ok(p.minutesNeeded > 60);
});
test("exam tomorrow still gets a plan", () => {
  const p = plan({ exams: [exam("OS", 1, [topic("a"), topic("b")])], minutesPerDay: 120, today: T0 });
  assert.ok(p.days[0].items.length >= 1);
});
test("no past papers: topics come from the syllabus, with pages from the notes", () => {
  const passages = [{ documentId: "n", title: "Notes", kind: "notes", page: 4, heading: "Paging", text: "Paging divides memory into frames and pages. Page tables map pages to frames." }];
  const a = analyse({ subject: "OS", papers: [], passages, syllabus: [{ name: "Unit I", title: "Memory", topics: ["Paging", "Segmentation"], text: "Paging, Segmentation" }] });
  assert.equal(a.basis, "syllabus"); assert.deepEqual(a.otherTopics.map((t) => t.title), ["Paging", "Segmentation"]); assert.equal(a.otherTopics[0].readFrom[0].page, 4);
  const b = analyse({ subject: "OS", papers: [], passages, syllabus: [] });
  assert.equal(b.basis, "notes"); assert.equal(b.otherTopics[0].title, "Paging");
});
test("if there is comfortably enough time, everything fits", () => {
  for (const minutesPerDay of [120, 240, 480, 720]) for (const days of [3, 5, 8, 14]) for (const n of [2, 9, 20]) {
    const exams = [exam("A", days, Array.from({ length: n }, (_, i) => topic(`a${i}`))), exam("B", days + 3, Array.from({ length: n }, (_, i) => topic(`b${i}`)))];
    const total = 2 * n * 50, room = (days - 1.7) * minutesPerDay;
    const p = plan({ exams, minutesPerDay, today: T0 });
    if (total <= room * 0.75) assert.equal(p.notFitting.length, 0, `${n} topics each, ${days} days, ${minutesPerDay} min`);
    if (p.notFitting.length && p.minutesNeeded) assert.equal(plan({ exams, minutesPerDay: p.minutesNeeded, today: T0 }).notFitting.length, 0);
    for (const d of p.days) assert.ok(d.items.reduce((s, x) => s + x.minutes, 0) <= minutesPerDay + 50, "a day isn't overloaded");
  }
});
test("mixed deadlines: whatever can fit does fit, at any daily time", () => {
  // The case that caught an earlier version out: three exams with different sized topics
  const make = (n, m) => Array.from({ length: n }, (_, i) => topic(`${n}-${i}`, { marksPerPaper: m[i % m.length] }));
  const exams = [exam("OS", 5, make(18, [2, 2, 10])), exam("ML", 8, make(17, [2])), exam("DB", 12, make(25, [2, 7, 9]))];
  const total = plan({ exams, minutesPerDay: 720, today: T0 }).days.flatMap((d) => d.items).reduce((s, x) => s + x.minutes, 0);
  let previous = Infinity;
  for (const m of [30, 60, 120, 180, 240, 300, 360, 480, 600, 720]) {
    const p = plan({ exams, minutesPerDay: m, today: T0 });
    assert.ok(p.notFitting.length <= previous, `more time never fits less (${m} min)`); previous = p.notFitting.length;
    if (m * 10 > total * 1.5) assert.equal(p.notFitting.length, 0, `${m} min a day is plenty for ${total} min of work`);
    assert.equal(p.days.flatMap((d) => d.items).length + p.notFitting.length, 60);
  }
});

// ── Layouts taken from a real scheme-and-syllabus PDF and scanned papers ──
const head = "INSTITUTE OF TECHNOLOGY   Proposed\nFaculty: Technology\nSubject: Syllabus for Data Science";
const table = "Module   Sr.   Topic and Details   No. of   Weightage\nNo   Hours   in %";
test("a syllabus printed as tables: running headers are ignored and rows become units", () => {
  const pages = [
    { page: 1, text: `${head}\nCourse title Computer Networks\nCourse outcomes\nUnderstand how networks are built and used\n1` },
    { page: 2, text: `${head}\n${table}\nI   1   Data communication: Networks, Topology,   10   25\nOSI model, Transmission media\nII   1   10   25\nData Link Layer: Hamming distance, CRC, Sliding window\n40   100\nTotal\nText books:\n1. Data Communication and Networking\n2` },
    { page: 3, text: `${head}\nCourse title Drone Technology\nCourse outcomes\nUnderstand how drones are flown safely\n3` },
    { page: 4, text: `${head}\n${table}\n1   DRONE TECHNOLOGY Drone concept - Vocabulary   10   25%\nI   Terminology- History of drone, Types of drones\n10   30%\nII   2   DRONE DESIGN\nParts of a drone - Assembling a drone\nTotal   40   100\n4` },
  ];
  const parts = splitSyllabus(pages, []);
  assert.deepEqual(parts.map((p) => [p.title, p.units, p.lines[0].page, p.lines.at(-1).page]), [["Computer Networks", 2, 1, 2], ["Drone Technology", 2, 3, 4]]);
  const units = parts.flatMap((p) => parseSyllabus(p.lines.map((l) => l.text).join("\n")));
  assert.deepEqual(units.map((u) => u.title), ["Data communication", "Data Link Layer", "DRONE TECHNOLOGY", "DRONE DESIGN"]);
  assert.ok(units[0].topics.includes("Topology") && units[1].topics.includes("CRC"));
});
test("scanned papers: a spoiled header, continuation pages, and the download stamp isn't the exam year", () => {
  const subs = ["Computer Networks", "Internet of Things", "Artificial Intelligence"].map((name) => ({ id: name, name, text: "" }));
  const rules = "Instruction: I) Question No. 1 is compulsory.\nII) Attempt any four from Q.2 to Q.7";
  const pages = [
    { page: 1, ocr: true, text: `Downloaded at: 16-12-2025 10:03\nB. TECH\nExamination: May 2023\nTuesday   Internct of   11:00\nThings (Data\n${rules}\nQ.1 Solve any Five (2 Marks each)   (10)\na) Define 1oT and list its advantages.   02)\nTA   b) Explain AMQP protocol.   (02)\nQ.2 Answer the following   (10)\na) Explain role of SDN   (05)\nb) Illustrate loT value chain.   (05)`, head: "Day & Date Semester Subject Name Time Code\nInternet of 11.00\nThings (Data" },
    { page: 2, ocr: true, text: "Q.6 Answer the following\na) Explain smart objects   (05)\nb) Discuss FP7 projects   (05)\nQ.7 Write short notes on (Any 2)   (10)\na) Brownfield\nb) Gateway\n*** END OF PAPER ***" },
    { page: 3, ocr: true, text: `Downloaded at: 10-12-2025\nBACHELOR OF TECHNOLOGY\nExamination: December - 2024\n${rules}\nQ.1 Answer the following.   [15]\na) What is a hub?\nb) What is a switch?\nc) What is a router?\nQ2 Answer the following\na) Explain Hamming code   (08)\nb) Explain subnetting   [071\nQ3 Answer the following\na) Explain CSMA   (08)\nb) Explain DHCP   (07)`, head: "Day & Date Semester Subject Name\nHR and Operations" },
  ];
  const parts = splitPapers(pages, subs);
  assert.deepEqual(parts.map((p) => [p.lines[0].page, p.lines.at(-1).page, p.examYear, p.examType]), [[1, 2, 2023, "end"], [3, 3, 2024, null]]);
  assert.equal(classify(parts[0], subs).subjectId, "Internet of Things"); assert.equal(classify(parts[1], subs).subjectId, null);
  assert.deepEqual(parts[0].questions.map((q) => q.marks), [2, 2, 5, 5, 5, 5, 5, 5]);
  assert.match(parts[0].questions[0].text, /^Define IoT/); assert.match(parts[0].questions.at(-1).text, /short note on: Gateway$/);
  assert.deepEqual(parts[1].questions.map((q) => q.marks), [5, 5, 5, 8, 7, 8, 7]);
});
