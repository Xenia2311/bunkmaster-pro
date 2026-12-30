import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { getMembers, getReport, catchupAttendance } from "../api/attendance";
import { removeMember, updateMember } from "../api/sections";
import { giveOneTimePassword } from "../api/everyday";
import "../components/Everyday.css";
import { todayISO } from "../utils/dates";
import { Title } from "../components/motion";
import "../styles/page.css";
import "./Members.css";

const ROLE_META = {
  cr:      { label: "CR",      cls: "role-badge--signal"  },
  sr:      { label: "SR",      cls: "role-badge--caution" },
  student: { label: "Student", cls: "role-badge--ghost"   },
};

function surname(name) {
  const parts = name.trim().split(/\s+/);
  return parts[parts.length - 1].toLowerCase();
}

function sortMembers(members) {
  return [...members].sort((a, b) => {
    if (a.rollNumber !== null && b.rollNumber !== null) return a.rollNumber - b.rollNumber;
    if (a.rollNumber !== null) return -1;
    if (b.rollNumber !== null) return 1;
    return surname(a.name).localeCompare(surname(b.name));
  });
}

export default function Members() {
  const { activeSectionId, isClassAdmin, user, refreshMe, activeMembership } = useAuth();

  const [tab, setTab]         = useState("directory");
  const [members, setMembers] = useState([]);
  const [report, setReport]   = useState(null);
  const [target, setTarget]   = useState(activeMembership?.targetPercent ?? 75);
  const [once, setOnce]       = useState(null); // { name, temporaryPassword }
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState(null);
  const [success, setSuccess] = useState(null);

  // Catchup panel state
  const [catchupFor, setCatchupFor]   = useState(null); // { userId, name }
  const [catchupFrom, setCatchupFrom] = useState("");
  const [catchupTo, setCatchupTo]     = useState(todayISO());
  const [catchupStatus, setCatchupStatus] = useState("attended");
  const [catchupLoading, setCatchupLoading] = useState(false);

  const loadDirectory = useCallback(async () => {
    if (!activeSectionId) return;
    setLoading(true); setError(null);
    try {
      const data = await getMembers(activeSectionId, { full: isClassAdmin });
      setMembers(sortMembers(data.members));
    } catch (err) { setError(err.message); }
    finally { setLoading(false); }
  }, [activeSectionId, isClassAdmin]);

  const loadReport = useCallback(async () => {
    if (!activeSectionId || !isClassAdmin) return;
    setLoading(true); setError(null);
    try {
      const data = await getReport(activeSectionId, target);
      setReport(data);
    } catch (err) { setError(err.message); }
    finally { setLoading(false); }
  }, [activeSectionId, target, isClassAdmin]);

  useEffect(() => {
    if (tab === "directory") loadDirectory();
    else loadReport();
  }, [tab, loadDirectory, loadReport]);

  async function handleRollNumberSave(userId, value) {
    setError(null);
    try {
      const rollNumber = value === "" ? null : Number(value);
      const res = await updateMember(activeSectionId, userId, { rollNumber });
      setMembers((prev) =>
        sortMembers(prev.map((m) =>
          m.userId === userId ? { ...m, rollNumber: res.rollNumber ?? null } : m
        ))
      );
    } catch (err) { setError(err.message); }
  }

  async function handleRole(m, role) {
    setError(null);
    try {
      await updateMember(activeSectionId, m.userId, { role });
      setMembers((prev) => prev.map((x) => (x.userId === m.userId ? { ...x, role } : x)));
      if (m.userId === user.id) await refreshMe();
    } catch (err) { setError(err.message); }
  }

  async function handleRemove(m) {
    if (!window.confirm(`Remove ${m.name} from this class? Their marked attendance is kept in case they rejoin.`)) return;
    setError(null);
    try {
      await removeMember(activeSectionId, m.userId);
      setMembers((prev) => prev.filter((x) => x.userId !== m.userId));
    } catch (err) { setError(err.message); }
  }

  async function handleReset(m) {
    if (!window.confirm(`Give ${m.name} a one-time password? Their current password stops working and they're logged out everywhere.`)) return;
    setError(null); setOnce(null);
    try { setOnce(await giveOneTimePassword(activeSectionId, m.userId)); window.scrollTo({ top: 0, behavior: "smooth" }); } catch (err) { setError(err.message); }
  }

  async function handleCatchup() {
    if (!catchupFor || !catchupFrom || !catchupTo) return;
    setCatchupLoading(true); setError(null); setSuccess(null);
    try {
      const res = await catchupAttendance(activeSectionId, catchupFor.userId, {
        from: catchupFrom, to: catchupTo, status: catchupStatus,
      });
      setSuccess(`Marked ${res.updated} record(s) as ${catchupStatus} for ${catchupFor.name}.`);
      setCatchupFor(null);
    } catch (err) { setError(err.message); }
    finally { setCatchupLoading(false); }
  }

  return (
    <div className="app-shell">
      <div className="page-hd">
        <div>
          <div className="eyebrow">Section</div>
          <Title mark="tick" color="green">Members</Title>
          <p>
            {isClassAdmin
              ? "Click roll # to edit. Click name to mark past attendance for late joiners."
              : "Your classmates, sorted by roll number then surname."}
          </p>
        </div>
        {isClassAdmin && (
          <div className="members-tabs">
            <button
              className={`members-tabs__btn${tab === "directory" ? " members-tabs__btn--active" : ""}`}
              onClick={() => setTab("directory")}
            >Directory</button>
            <button
              className={`members-tabs__btn${tab === "report" ? " members-tabs__btn--active" : ""}`}
              onClick={() => setTab("report")}
            >Attendance report</button>
          </div>
        )}
      </div>

      {error   && <div className="error-banner">{error}</div>}
      {success && <div className="success-banner">{success}</div>}

      {once && (
        <div className="surface once" role="status">
          <div><p>One-time password for {once.name}</p><code>{once.temporaryPassword}</code><p className="hint">Send it to them privately. They choose their own as soon as they log in. It won't be shown again.</p></div>
          <div className="row"><button className="btn btn--primary btn--sm" onClick={() => navigator.clipboard?.writeText(once.temporaryPassword).then(() => setSuccess("Password copied."), () => setError("Couldn't copy it. Select it and copy by hand."))}>Copy</button><button className="btn btn--ghost btn--sm" onClick={() => setOnce(null)}>Done</button></div>
        </div>
      )}

      {/* ── Catchup panel ── */}
      {catchupFor && (
        <div className="surface catchup-panel">
          <div className="catchup-panel__header">
            <h3>Mark past attendance — {catchupFor.name}</h3>
            <button className="btn btn--ghost btn--sm" onClick={() => setCatchupFor(null)}>✕</button>
          </div>
          <p className="text-ghost" style={{ fontSize: "0.85rem", marginBottom: 16 }}>
            Marks all unrecorded slots in this date range. Already-marked records are not overwritten.
          </p>
          <div className="catchup-panel__form">
            <div className="field" style={{ marginBottom: 0 }}>
              <label>From date</label>
              <input type="date" value={catchupFrom} max={todayISO()}
                onChange={(e) => setCatchupFrom(e.target.value)} />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label>To date</label>
              <input type="date" value={catchupTo} max={todayISO()}
                onChange={(e) => setCatchupTo(e.target.value)} />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label>Mark as</label>
              <select value={catchupStatus} onChange={(e) => setCatchupStatus(e.target.value)}>
                <option value="attended">Attended</option>
                <option value="missed">Missed</option>
              </select>
            </div>
            <button
              className="btn btn--primary"
              onClick={handleCatchup}
              disabled={catchupLoading || !catchupFrom}
            >
              {catchupLoading ? "Saving…" : "Apply"}
            </button>
          </div>
        </div>
      )}

      {/* ── Directory ── */}
      {tab === "directory" && (
        loading ? <p className="text-ghost">Loading…</p> : (
          <div className="members-grid">
            {members.map((m) => {
              const roleMeta = ROLE_META[m.role] || ROLE_META.student;
              const pct = m.overall?.percentage;
              return (
                <div key={m.userId} className="surface member-card">
                  <div className="member-card__top">
                    <div className="member-card__avatar">
                      {m.name.charAt(0).toUpperCase()}
                    </div>
                    <div className="member-card__info">
                      <div
                        className={`member-card__name ${isClassAdmin ? "member-card__name--clickable" : ""}`}
                        onClick={() => isClassAdmin && setCatchupFor({ userId: m.userId, name: m.name })}
                        title={isClassAdmin ? "Click to mark past attendance" : undefined}
                      >
                        {m.name}
                      </div>
                      <div className="member-card__email eyebrow">{m.email}</div>
                    </div>
                  </div>

                  <div className="member-card__footer">
                    {isClassAdmin ? (
                      <RollNumberInput
                        value={m.rollNumber}
                        onSave={(val) => handleRollNumberSave(m.userId, val)}
                      />
                    ) : m.rollNumber ? (
                      <span className="roll-badge">#{m.rollNumber}</span>
                    ) : null}

                    {isClassAdmin ? (
                      <select className={`role-badge ${roleMeta.cls}`} value={m.role} onChange={(e) => handleRole(m, e.target.value)} aria-label={`Role of ${m.name}`}>
                        <option value="student">Student</option><option value="cr">CR</option><option value="sr">SR</option>
                      </select>
                    ) : <span className={`role-badge ${roleMeta.cls}`}>{roleMeta.label}</span>}
                    <span className="eyebrow">B{m.batchNumber}</span>

                    {pct !== null && pct !== undefined && (
                      <span className={`stat-pill ${pct >= target ? "stat-pill--go" : "stat-pill--signal"}`}>
                        {pct}%
                      </span>
                    )}
                    {isClassAdmin && m.role === "student" && m.userId !== user.id && (
                      <button className="btn btn--ghost btn--sm" onClick={() => handleReset(m)}>Reset password</button>
                    )}
                    {isClassAdmin && m.userId !== user.id && (
                      <button className="btn btn--ghost btn--sm" onClick={() => handleRemove(m)} title="Remove from class" aria-label={`Remove ${m.name}`}>✕</button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )
      )}

      {/* ── Attendance report ── */}
      {tab === "report" && isClassAdmin && (
        <div className="report-section">
          <div className="report-controls">
            <div className="field" style={{ marginBottom: 0, flexDirection: "row", alignItems: "center", gap: 10 }}>
              <label>Target %</label>
              <input type="number" min="0" max="100" value={target}
                onChange={(e) => setTarget(Number(e.target.value) || 0)}
                style={{ width: 72 }} />
            </div>
            <button className="btn btn--ghost btn--sm" onClick={loadReport} disabled={loading}>
              Refresh
            </button>
            <button className="btn btn--ghost btn--sm" onClick={() => downloadReport(report, target)} disabled={!report}>
              Download CSV
            </button>
          </div>

          {loading ? <p className="text-ghost">Building report…</p> : !report ? null : (
            <div className="report-scroll">
              <table className="report-table">
                <thead>
                  <tr>
                    <th className="report-table__th">#</th>
                    <th className="report-table__th report-table__th--name">Student</th>
                    <th className="report-table__th">Overall</th>
                    {report.subjects.map((s) => (
                      <th key={s.id} className="report-table__th">{s.name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {report.rows.map((row) => (
                    <tr key={row.userId} className="report-table__row">
                      <td className="report-table__td mono text-ghost">{row.rollNumber ?? "—"}</td>
                      <td className="report-table__td report-table__td--name">
                        <div className="report-name">{row.name}</div>
                        <div className="eyebrow report-role">{ROLE_META[row.role]?.label} · B{row.batchNumber}</div>
                      </td>
                      <td className="report-table__td">
                        <PctCell pct={row.overall.percentage} target={target} />
                      </td>
                      {row.subjects.map((s) => (
                        <td key={s.subjectId} className="report-table__td">
                          <PctCell pct={s.percentage} target={target} atRisk={s.atRisk} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Opens in Excel or Google Sheets */
function downloadReport(report, target) {
  // A leading = + - @ would be run as a formula by spreadsheet apps
  const cell = (v) => { const s = String(v ?? ""); return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
  const rows = [["Roll no.", "Name", "Email", "Overall %", ...report.subjects.map((s) => `${s.name} %`), `Below ${target}% in`]];
  for (const r of report.rows) {
    const low = r.subjects.filter((s) => s.atRisk).map((s) => report.subjects.find((x) => x.id === s.subjectId)?.name);
    rows.push([r.rollNumber, r.name, r.email, r.overall.percentage, ...r.subjects.map((s) => s.percentage), low.join("; ")]);
  }
  const url = URL.createObjectURL(new Blob(["\ufeff" + rows.map((r) => r.map(cell).join(",")).join("\r\n")], { type: "text/csv" }));
  Object.assign(document.createElement("a"), { href: url, download: `attendance-${todayISO()}.csv` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function RollNumberInput({ value, onSave }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft]     = useState(value ?? "");

  useEffect(() => {
    if (!editing) setDraft(value ?? "");
  }, [value, editing]);

  function handleBlur() {
    setEditing(false);
    const trimmed = String(draft).trim();
    const newVal  = trimmed === "" ? null : Number(trimmed);
    if (newVal !== (value ?? null)) onSave(trimmed);
  }

  if (editing) {
    return (
      <input
        type="number"
        className="roll-input"
        value={draft}
        autoFocus
        onChange={(e) => setDraft(e.target.value)}
        onBlur={handleBlur}
        onKeyDown={(e) => {
          if (e.key === "Enter")  e.target.blur();
          if (e.key === "Escape") { setDraft(value ?? ""); setEditing(false); }
        }}
        placeholder="Roll #"
      />
    );
  }

  return (
    <button
      className={`roll-badge ${!value ? "roll-badge--empty" : ""}`}
      onClick={() => { setDraft(value ?? ""); setEditing(true); }}
      title="Click to edit roll number"
    >
      {value ? `#${value}` : "+ Roll #"}
    </button>
  );
}

function PctCell({ pct, target, atRisk }) {
  if (pct === null || pct === undefined) return <span className="eyebrow text-ghost">—</span>;
  const cls = (atRisk ?? (pct < target))
    ? "stat-pill--signal"
    : pct >= target + 10 ? "stat-pill--go" : "stat-pill--caution";
  return <span className={`stat-pill ${cls}`}>{pct}%</span>;
}
