import { useState } from "react";
import { useAuth } from "../context/AuthContext";
import { bulkImportMembers } from "../api/bulkImport";
import { Title } from "../components/motion";
import "../styles/page.css";
import "./BulkImport.css";

/**
 * Parse pasted rows: Name, email[, roll number]. Separators: comma, tab, pipe.
 * Older lists with a phone number in between still work; the phone is ignored.
 */
function parseInput(text) {
  const members = [], errors = [], seen = new Set();
  text.split("\n").map((l) => l.trim()).filter(Boolean).forEach((line, i) => {
    const [name, rawEmail = "", ...rest] = line.split(/,|\t|\|/).map((p) => p.trim());
    const email = rawEmail.toLowerCase();
    if (i === 0 && /^(full )?name$/i.test(name)) return; // a header row
    if (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { errors.push(`Line ${i + 1}: needs a name and an email. Got "${line}"`); return; }
    if (seen.has(email)) { errors.push(`Line ${i + 1}: ${email} is listed twice`); return; }
    seen.add(email);
    const roll = rest.find((p) => /^\d{1,6}$/.test(p));
    members.push({ name, email, rollNumber: roll ? Number(roll) : null });
  });
  return { members, errors };
}

function passwordText(created) {
  return created.map((c) => `${c.name}\t${c.email}\t${c.temporaryPassword}`).join("\n");
}

export default function BulkImport() {
  const { activeSectionId, isClassAdmin } = useAuth();
  const [text, setText]               = useState("");
  const [preview, setPreview]         = useState(null);
  const [batchNumber, setBatchNumber] = useState("1");
  const [result, setResult]           = useState(null);
  const [loading, setLoading]         = useState(false);
  const [error, setError]             = useState(null);
  const [copied, setCopied]           = useState(false);

  if (!isClassAdmin) {
    return (
      <div className="app-shell">
        <div className="surface" style={{ textAlign: "center", padding: 48 }}>
          <h2>CR/SR only</h2>
          <p>Only Class Representatives and Student Representatives can import members.</p>
        </div>
      </div>
    );
  }

  function handlePreview() {
    setError(null); setResult(null);
    if (!text.trim()) { setError("Paste your member list first."); return; }
    setPreview(parseInput(text));
  }

  async function handleImport() {
    if (!preview || preview.members.length === 0) return;
    setLoading(true); setError(null);
    try {
      const res = await bulkImportMembers(activeSectionId, {
        members:     preview.members,
        batchNumber: Number(batchNumber),
      });
      setResult(res);
      setPreview(null);
      setText("");
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  const hasRollNumbers = preview?.members.some((m) => m.rollNumber !== null);

  return (
    <div className="app-shell">
      <div className="eyebrow">Admin</div>
      <Title mark="arrow" color="green" className="page-title">Import classmates</Title>
      <p className="page-sub">
        Pre-register your whole class at once. Each person gets a one-time
        password, which they replace at first login. Roll number is optional — add it as a 3rd column.
      </p>

      {error && <div className="error-banner">{error}</div>}

      {/* ── Success result ── */}
      {result && (
        <>
          <div className="bi-result">
            <div className="bi-result__hero">
              <div className="bi-result__num text-go">{result.summary.created}</div>
              <div className="eyebrow">New accounts created</div>
            </div>
            <div className="bi-result__hero">
              <div className="bi-result__num text-caution">{result.summary.addedToSection}</div>
              <div className="eyebrow">Existing accounts added</div>
            </div>
            <div className="bi-result__hero">
              <div className="bi-result__num text-ghost">{result.summary.alreadyMember}</div>
              <div className="eyebrow">Already in class</div>
            </div>
            {result.summary.failed > 0 && (
              <div className="bi-result__hero">
                <div className="bi-result__num text-signal">{result.summary.failed}</div>
                <div className="eyebrow">Failed</div>
              </div>
            )}
          </div>
          {result.details.created.length > 0 && (
            <div className="surface" style={{ marginBottom: 20 }}>
              <h3>One-time passwords</h3>
              <p style={{ margin: "6px 0 14px" }}>Copy these now; they can't be shown again. Send each person only their own.</p>
              <button className="btn btn--primary btn--sm" onClick={async () => {
                try { await navigator.clipboard.writeText(passwordText(result.details.created)); setCopied(true); }
                catch { setError("Copying was blocked by the browser. Select the table and copy it instead."); }
              }}>{copied ? "Copied" : "Copy all"}</button>
              <div className="bi-preview__scroll" style={{ marginTop: 14 }}>
                <table className="bi-table">
                  <thead><tr><th className="bi-table__th">Name</th><th className="bi-table__th">Email</th><th className="bi-table__th">One-time password</th></tr></thead>
                  <tbody>{result.details.created.map((c) => (
                    <tr key={c.email} className="bi-table__row"><td className="bi-table__td">{c.name}</td><td className="bi-table__td">{c.email}</td><td className="bi-table__td"><strong>{c.temporaryPassword}</strong></td></tr>
                  ))}</tbody>
                </table>
              </div>
            </div>
          )}
          <button className="btn btn--ghost" style={{ marginBottom: 24 }}
            onClick={() => { setResult(null); setCopied(false); }}>
            Import more
          </button>
        </>
      )}

      {result?.details?.failed?.length > 0 && (
        <div className="error-banner" style={{ marginBottom: 16 }}>
          <strong>Failed entries:</strong>
          {result.details.failed.map((f, i) => (
            <div key={i} className="mono" style={{ fontSize: "0.8rem", marginTop: 4 }}>
              {f.name} ({f.email}) — {f.reason}
            </div>
          ))}
        </div>
      )}

      {/* ── Paste area ── */}
      {!preview && !result && (
        <div className="surface bi-paste-card">
          <h3>Paste your class list</h3>
          <p style={{ marginBottom: 16 }}>
            One person per line. Separate with comma, tab, or pipe (|).
            Roll number is optional as a 3rd column.
          </p>

          <div className="bi-example surface--raised">
            <div className="eyebrow" style={{ marginBottom: 8 }}>Format (roll number optional)</div>
            <div className="mono bi-example__line">Rohan Mehta, rohan@college.edu, 1</div>
            <div className="mono bi-example__line">Priya Singh, priya@college.edu, 2</div>
            <div className="mono bi-example__line">Arjun Nair, arjun@college.edu</div>
          </div>

          <div className="field" style={{ marginTop: 20 }}>
            <label>Member list</label>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={"Name, email@example.com, rollNumber\n..."}
              rows={12}
              className="bi-textarea"
            />
          </div>

          <div className="field" style={{ marginBottom: 20 }}>
            <label>Default lab batch (for members without one specified)</label>
            <select value={batchNumber} onChange={(e) => setBatchNumber(e.target.value)}>
              {[1,2,3,4].map((b) => <option key={b} value={b}>Batch {b}</option>)}
            </select>
          </div>

          <button className="btn btn--primary" onClick={handlePreview} disabled={!text.trim()}>
            Preview import →
          </button>
        </div>
      )}

      {/* ── Preview table ── */}
      {preview && (
        <div className="bi-preview">
          {preview.errors.length > 0 && (
            <div className="error-banner" style={{ marginBottom: 16 }}>
              <strong>{preview.errors.length} line(s) couldn't be parsed:</strong>
              {preview.errors.map((e, i) => (
                <div key={i} style={{ fontSize: "0.82rem", marginTop: 4 }}>{e}</div>
              ))}
            </div>
          )}

          {preview.members.length > 0 ? (
            <>
              <div className="bi-preview__header">
                <h3>{preview.members.length} members ready to import</h3>
                <div style={{ display: "flex", gap: 8 }}>
                  <button className="btn btn--ghost" onClick={() => setPreview(null)}>← Edit</button>
                  <button className="btn btn--primary" onClick={handleImport} disabled={loading}>
                    {loading ? "Importing…" : `Import ${preview.members.length} members`}
                  </button>
                </div>
              </div>

              <div className="bi-preview__scroll">
                <table className="bi-table">
                  <thead>
                    <tr>
                      <th className="bi-table__th">#</th>
                      <th className="bi-table__th">Name</th>
                      <th className="bi-table__th">Email</th>
                      {hasRollNumbers && <th className="bi-table__th">Roll No</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {preview.members.map((m, i) => (
                      <tr key={i} className="bi-table__row">
                        <td className="bi-table__td mono text-ghost">{i + 1}</td>
                        <td className="bi-table__td">{m.name}</td>
                        <td className="bi-table__td mono">{m.email}</td>
                        {hasRollNumbers && (
                          <td className="bi-table__td mono">
                            {m.rollNumber ?? <span className="text-ghost">—</span>}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <p className="text-ghost" style={{ fontSize: "0.8rem", marginTop: 12 }}>
                You'll get a one-time password for each new student after importing.
              </p>
            </>
          ) : (
            <div className="surface" style={{ textAlign: "center", padding: 32 }}>
              <h3>No valid entries found</h3>
              <p>Check the format and try again.</p>
              <button className="btn btn--ghost" style={{ marginTop: 16 }} onClick={() => setPreview(null)}>
                ← Go back
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
