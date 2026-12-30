// Sentences and what they must be read as. Add a line here whenever one is misunderstood.
const test = require("node:test"), assert = require("node:assert/strict");
const { understand } = require("../src/assistant/understand");
const today = "2026-12-30"; // a Wednesday
const subjects = [["Design Thinking", "DT", "Prof. Meera Shah", "MS"], ["Computer Networks", "CN", "Dr. Rohan Kulkarni", "RK"], ["DBMS", null, "Prof. Anita Bhosle", "AB"], ["DBMS Lab", null, "Prof. Anita Bhosle", "AB"], ["Information Theory", "IT", "Prof. Sunil Kulkarni", "SK"], ["Operating Systems", "OS", "Ms. Leena May", "LM"]].map(([name, shortName, teacher, teacherInitials], i) => ({ id: `s${i}`, name, shortName, teacher, teacherInitials }));
const teachers = [...new Map(subjects.map((s) => [s.teacher, { name: s.teacher, initials: s.teacherInitials }])).values()];
// sentence | kind | subjects or teachers | dates (MM-DD) | anything else to check
const LINES = `
DT sir isn't coming tomorrow|cancel|Design Thinking|12-31|away=true
no college tomorrow|dayoff||12-31
NO COLLEGE TOMORROW|dayoff||12-31
kal chutti hai|dayoff||12-31
clg band hai kal|dayoff||12-31
kal DT nahi hai|cancel|Design Thinking|12-31
kal DT nahi hua tha|cancel|Design Thinking|12-29
holiday on 26 jan for Republic Day|dayoff||01-26|reason=Republic Day
holiday 4-8 jan|dayoff||01-04,01-05,01-06,01-07,01-08
cancle DT tommorow|cancel|Design Thinking|12-31
dt lec canceled tmrw|cancel|Design Thinking|12-31
DBMS lab batch 2 cancelled on monday|cancel|DBMS Lab|01-04|batch=2
Bhosle mam on leave from 4 jan to 6 jan|cancel|Prof. Anita Bhosle|01-04,01-05,01-06
RK sir is absent today|cancel|Dr. Rohan Kulkarni|12-30
May mam is absent tomorrow|cancel|Ms. Leena May|12-31
IT is cancelled tomorrow|cancel|Information Theory|12-31
it is cancelled tomorrow|cancel||12-31
DT is cancelled tomorrow but CN is on|cancel|Design Thinking|12-31
no DT lecture tomorrow because of the test|cancel|Design Thinking|12-31|reason=The test
tell everyone DT is cancelled tomorrow|cancel|Design Thinking|12-31
DT is not cancelled tomorrow|restore|Design Thinking|12-31
don't cancel DT tomorrow|restore|Design Thinking|12-31
college is on after all tomorrow|restore||12-31
is DT cancelled tomorrow?|ask|Design Thinking|12-31
extra DT lecture tomorrow at 8 pm|extra|Design Thinking|12-31|time=1200
extra DBMS lecture saturday 10am online|extra|DBMS|01-02|online=true
schedule a CN lecture on 5/1 at 9:30|extra|Computer Networks|01-05|time=570
DT in room 405 tomorrow|room|Design Thinking|12-31|room=405
tomorrow's CN shifted to 304|room|Computer Networks|12-31|room=304
cn assignment due friday|deadline|Computer Networks|01-01|title=CN assignment
DT test on monday 11am|deadline|Design Thinking|01-04|type=test
move tomorrow's DT to friday 3pm|move|Design Thinking|12-31,01-01|toTime=900
OS viva postponed to friday|editNotice|Operating Systems|01-01
cancel extra DT lecture saturday|editExtra|Design Thinking|01-02
notice: fees due by 10 Jan|notice||01-10|title=fees due by 10 Jan
DT sir is coming tomorrow|null|Design Thinking|12-31
DBMS practical cancelled tomorrow|cancel|DBMS Lab|12-31
kal college nahi hai|dayoff||12-31
no lectures on 1st and 2nd jan|dayoff||01-01,01-02
holiday on 26, 27 and 28 jan|dayoff||01-26,01-27,01-28
there's a CN lecture on sunday 6pm online|extra|Computer Networks|01-03|online=true
college starts at 10:30 tomorrow|cancel||12-31
CN will be online tomorrow|room|Computer Networks|12-31|room=Online
cancel 2nd and 3rd lecture today|cancel||12-30
swap DT and CN tomorrow|null|Design Thinking,Computer Networks|12-31
hello|null||`.trim().split("\n");
test("sentences are read the right way", () => {
  const wrong = [];
  for (const l of LINES) {
    const [say, kind, who, dates, extra] = l.split("|"), u = understand(say, { today, subjects, teachers });
    const got = [say, String(u.kind), [...u.subjects, ...u.teachers].map((x) => x.name).join(), u.dates.map((d) => d.slice(5)).join()].join("|");
    if (got !== [say, kind, who, dates].join("|")) wrong.push(got);
    if (extra) { const [k, v] = extra.split("="); if (String(u[k]) !== v) wrong.push(`${say}: ${k} is ${u[k]}`); }
  }
  assert.deepEqual(wrong, []);
});
test("a date that doesn't exist is caught, and an unclear one is asked about", () => {
  assert.equal(understand("cancel DT on 31/2", { today, subjects, teachers }).badDate, true);
  assert.deepEqual(understand("cancel DT next friday", { today, subjects, teachers }).unsure.options, ["2027-01-01", "2027-01-08"]);
});
