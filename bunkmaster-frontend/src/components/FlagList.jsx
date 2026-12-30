import { useState } from "react";
import { settleFlag } from "../api/everyday";
import { formatFriendlyDate, TIME_SLOTS } from "../utils/dates";
import "./Everyday.css";

const WORD = { attended: "present", missed: "absent" };

/** For reps: marks that students say are wrong */
export default function FlagList({ sectionId, flags, onSettled, onError }) {
  const [busy, setBusy] = useState(null);
  async function settle(f, accept) {
    setBusy(f.id); onError(null);
    try { await settleFlag(sectionId, f.id, accept); onSettled(f.id); } catch (err) { onError(err.message); } finally { setBusy(null); }
  }
  if (!flags.length) return null;
  return (
    <section className="surface flags">
      <h2>{flags.length === 1 ? "1 mark to check" : `${flags.length} marks to check`}</h2>
      <ul>{flags.map((f) => {
        const other = WORD[f.markedAs === "missed" ? "attended" : "missed"];
        return (
          <li key={f.id}>
            <div><strong>{f.student}</strong> says they were {other}<span>{f.subject}, {formatFriendlyDate(f.date)}{f.slotIndex !== null ? ` at ${TIME_SLOTS[f.slotIndex]}` : f.startTime ? ` at ${f.startTime}` : ""}. Marked {WORD[f.markedAs]}.</span>{f.note && <q>{f.note}</q>}</div>
            <div className="row"><button className="btn btn--primary btn--sm" disabled={busy === f.id} onClick={() => settle(f, true)}>Change to {other}</button>
              <button className="btn btn--ghost btn--sm" disabled={busy === f.id} onClick={() => settle(f, false)}>Keep {WORD[f.markedAs]}</button></div>
          </li>
        );
      })}</ul>
    </section>
  );
}
