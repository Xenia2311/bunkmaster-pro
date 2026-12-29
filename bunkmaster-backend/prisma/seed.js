/**
 * Fills a database with a demo class: 12 students, a timetable, about eight
 * weeks of attendance, notices and sample exam papers.
 *
 * It refuses to run unless you confirm, because your .env may point at the
 * real database:   DEMO_SEED=yes npm run seed
 */
require("dotenv").config();
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const prisma = require("../src/utils/prisma");
const { today, toDateKey, syncAttendanceForSection } = require("../src/utils/attendanceSync");
const { generateJoinCode } = require("../src/utils/joinCode");
const { detectType, mimeFor } = require("../src/prep/fileType");
const { enqueue } = require("../src/prep/processor");

const PASSWORD = "demo-pass-123";
const NAMES = ["Asha Kulkarni", "Bharat Iyer", "Chitra Nair", "Dev Malhotra", "Esha Patil", "Farhan Sheikh", "Gauri Joshi", "Harsh Vardhan", "Isha Reddy", "Jatin Mehra", "Kavya Menon", "Laksh Bansal"];
const SUBJECTS = [["Database Management Systems", 75], ["Operating Systems", 70], ["Computer Networks", 70], ["Discrete Mathematics", 65], ["DBMS Lab", 20]];
const WEEK = [[0, 1, null, 2, null, 3], [1, 0, 3, null, null, 2], [2, null, 0, 1, null, 3], [3, 2, 1, null, null, 0], [0, 3, null, 1, null, 2]];
const PAPERS = [["dbms-end-sem-2025.pdf", 2025], ["dbms-end-sem-2024.pdf", 2024], ["dbms-end-sem-2023-scanned.pdf", 2023], ["dbms-end-sem-2022.pdf", 2022], ["dbms-end-sem-2021.docx", 2021]];

async function main() {
  const host = (process.env.DATABASE_URL || "").replace(/^.*@/, "").replace(/[/?].*$/, "") || "(no DATABASE_URL)";
  if (process.env.DEMO_SEED !== "yes") {
    console.log(`This would add demo data to the database at ${host}.\nUse a separate test database. To go ahead:  DEMO_SEED=yes npm run seed`);
    process.exit(1);
  }
  if (await prisma.user.findUnique({ where: { email: "asha@demo.example" } })) {
    console.log("Demo data is already here."); process.exit(0);
  }
  const day = 86400000, start = new Date(today().getTime() - 56 * day);
  const passwordHash = await bcrypt.hash(PASSWORD, 10);
  const section = await prisma.section.create({ data: { branch: "CS", year: "Third", division: "A", institutionName: "Demo Institute of Technology", joinCode: generateJoinCode(), semesterStartDate: start } });
  const users = [];
  for (const [i, name] of NAMES.entries()) {
    const u = await prisma.user.create({ data: { name, email: `${name.split(" ")[0].toLowerCase()}@demo.example`, passwordHash } });
    await prisma.sectionMembership.create({ data: { userId: u.id, sectionId: section.id, role: i === 0 ? "cr" : i === 1 ? "sr" : "student", batchNumber: (i % 2) + 1, rollNumber: i + 1 } });
    users.push(u);
  }
  const subjects = [];
  for (const [name, semesterTotal] of SUBJECTS) subjects.push(await prisma.subject.create({ data: { sectionId: section.id, name, semesterTotal, createdById: users[0].id } }));
  for (let d = 0; d < 5; d++) for (let s = 0; s < 9; s++) {
    const pick = WEEK[d][s];
    const slot = await prisma.timetableSlot.create({ data: { sectionId: section.id, dayOfWeek: d, slotIndex: s, isBreak: s === 4, subjectId: pick === null || pick === undefined ? null : subjects[pick].id } });
    if ((d === 1 || d === 3) && (s === 6 || s === 7)) {
      await prisma.timetableLabSlot.create({ data: { timetableSlotId: slot.id, batchNumber: d === 1 ? 1 : 2, subjectId: subjects[4].id, isLabPair: s === 6 } });
    }
  }
  await prisma.holidayCalendar.create({ data: { sectionId: section.id, date: new Date(today().getTime() - 20 * day), name: "Founders' Day", type: "college" } });
  await syncAttendanceForSection(section.id, start, today());

  // Each student has their own habits, and one weaker subject
  const records = await prisma.attendanceRecord.findMany({ where: { subject: { sectionId: section.id }, date: { lt: today() }, status: "not_yet_occurred" }, select: { id: true, userId: true, subjectId: true } });
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const groups = { attended: [], missed: [] };
  for (const r of records) {
    const u = users.findIndex((x) => x.id === r.userId), s = subjects.findIndex((x) => x.id === r.subjectId);
    const p = 0.95 - (u % 5) * 0.045 - ((u + 2) % 4 === s ? 0.18 : 0);
    groups[rnd() < p ? "attended" : "missed"].push(r.id);
  }
  for (const [status, ids] of Object.entries(groups)) await prisma.attendanceRecord.updateMany({ where: { id: { in: ids } }, data: { status, markedByCR: true } });

  const inDays = (n) => new Date(today().getTime() + n * day);
  await prisma.announcement.createMany({ data: [
    { sectionId: section.id, createdById: users[0].id, type: "test", title: "DBMS unit test 2", body: "Units III and IV. Bring your own answer sheets.", date: inDays(9) },
    { sectionId: section.id, createdById: users[0].id, type: "assignment", title: "OS assignment 3", body: "Scheduling problems 1 to 6. Submit on paper.", date: inDays(4) },
    { sectionId: section.id, createdById: users[1].id, type: "notice", title: "Lab records due", body: "Get them signed before the practical.", date: inDays(-2) },
  ] });

  const files = [...PAPERS.map(([f, y]) => [f, { kind: "pyq", examYear: y, examType: "end", title: `DBMS end sem ${y}` }]),
    ["dbms-class-notes.pdf", { kind: "notes", title: "DBMS class notes" }], ["dbms-syllabus.pdf", { kind: "syllabus", title: "DBMS syllabus" }]];
  const ids = [];
  for (const [f, extra] of files) {
    const bytes = fs.readFileSync(path.join(__dirname, "demo", f));
    const doc = await prisma.studyDocument.create({ data: {
      sectionId: section.id, subjectId: subjects[0].id, uploadedById: users[0].id, fileName: f, mimeType: mimeFor(await detectType(bytes, f), bytes),
      sizeBytes: bytes.length, sha256: crypto.createHash("sha256").update(bytes).digest("hex"), ...extra, file: { create: { bytes } } } });
    ids.push(doc.id); enqueue(doc.id);
  }
  process.stdout.write("Reading the sample papers");
  while (await prisma.studyDocument.count({ where: { id: { in: ids }, status: "processing" } })) { process.stdout.write("."); await new Promise((r) => setTimeout(r, 700)); }
  console.log(`\nDone. Log in as asha@demo.example (class rep) or chitra@demo.example (student).\nPassword: ${PASSWORD}   Join code: ${section.joinCode}   Started: ${toDateKey(start)}`);
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
