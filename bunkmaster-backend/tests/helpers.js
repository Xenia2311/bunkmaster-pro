// Tests talk to a running server over HTTP. Point TEST_API at a server that
// uses a THROWAWAY database: the tests create users and classes in it.
const BASE = process.env.TEST_API || "http://localhost:4000";

async function call(method, path, { token, body, form, raw } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers["Content-Type"] = "application/json";
  const res = await fetch(BASE + path, { method, headers, body: form || (body ? JSON.stringify(body) : undefined) });
  if (raw) return res;
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}

const uid = () => Math.random().toString(36).slice(2, 9);

async function newUser(name = "Test User") {
  const email = `t_${uid()}@example.com`;
  const { data } = await call("POST", "/auth/register", { body: { email, password: "password123", name } });
  return { token: data.token, id: data.user.id, email, name };
}

async function newClass(cr, extra = {}) {
  const r = await call("POST", "/sections", {
    token: cr.token,
    body: { branch: "CS", year: "Third", institutionName: `College ${uid()}`, ...extra },
  });
  return r;
}

async function join(user, section, batchNumber = 1) {
  return call("POST", "/sections/join", { token: user.token, body: { joinCode: section.joinCode, batchNumber } });
}

const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
/** Next date (from `offset` days ahead) that falls on timetable day 0=Mon..4=Fri */
function nextWeekday(dow, offset = 1) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  while (d.getUTCDay() !== dow + 1) d.setUTCDate(d.getUTCDate() + 1);
  return iso(d);
}

async function subject(cr, section, name) {
  const r = await call("POST", `/sections/${section.id}/subjects`, { token: cr.token, body: { name } });
  return r.data.subject;
}
async function slot(cr, section, day, idx, body) {
  const r = await call("PUT", `/sections/${section.id}/timetable/${day}/${idx}`, { token: cr.token, body });
  return r.data.slot;
}
async function day(user, section, date) {
  const r = await call("GET", `/sections/${section.id}/attendance/${date}`, { token: user.token });
  return r.data.records;
}

module.exports = { call, uid, newUser, newClass, join, nextWeekday, subject, slot, day, iso };
