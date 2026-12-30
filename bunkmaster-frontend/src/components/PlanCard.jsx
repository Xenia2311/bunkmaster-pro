import { useAuth } from "../context/AuthContext";
import { useState } from "react";
import { Link } from "react-router-dom";
import { runStep } from "../api/assistant";

const count = (n, one, more) => `${n} ${n === 1 ? one : more}`;

/** What the assistant is about to do. Nothing is saved until the main button is pressed. */
export default function PlanCard({ plan, sectionId, state, onState, onUndo }) {
  const { isPersonal } = useAuth();
  const [ticked, setTicked] = useState(() => (plan.groups || []).map((g) => g.items.map((i) => i.on)));
  const [title, setTitle] = useState(plan.edit?.value || "");
  const [notify, setNotify] = useState(!isPersonal);
  const [from, setFrom] = useState(0); // steps already done, if one failed partway
  const [error, setError] = useState(null);

  const chosen = ticked.flat().filter(Boolean).length, canPost = !isPersonal && plan.steps.some((s) => s.notify !== undefined || s.onlyIfNotify);
  const label = plan.confirm === "cancel" ? `Cancel ${count(chosen, "class", "classes")}` : plan.confirm === "room" ? `Move ${count(chosen, "class", "classes")}` : plan.confirm;
  const blocked = (plan.groups && !chosen) || (plan.edit && !title.trim());
  const open = state === "open" || state === "busy";

  const undo = () => onUndo(plan.steps.map((s, at) => {
    const g = (plan.groups || []).findIndex((x) => x.step === at);
    return s.path === "/day-changes" ? { date: s.body.date, ...(g >= 0 ? { classes: plan.groups[g].items.filter((_, i) => ticked[g][i]).map((i) => i.value) } : {}) } : null;
  }).filter((x) => x && (!x.classes || x.classes.length)));

  async function go() {
    onState("busy"); setError(null);
    let at = from;
    try {
      for (; at < plan.steps.length; at += 1) {
        const step = plan.steps[at], g = (plan.groups || []).findIndex((x) => x.step === at);
        if (step.onlyIfNotify && !notify) continue;
        const body = step.body && { ...step.body, ...(step.notify !== undefined ? { notify } : {}) };
        if (g >= 0) body[plan.groups[g].field] = plan.groups[g].items.filter((_, i) => ticked[g][i]).map((i) => i.value);
        if (g >= 0 && !body[plan.groups[g].field].length) continue;
        if (plan.edit?.step === at) body[plan.edit.field] = title.trim();
        await runStep(sectionId, { ...step, body });
      }
      onState("done");
    } catch (err) {
      setFrom(at); setError(at > from || from ? `${at} of ${plan.steps.length} steps are saved, then it stopped: ${err.message}` : err.message); onState("open");
    }
  }

  return (
    <div className={`pcard surface pcard--${state}`}>
      {(plan.groups || []).map((g, gi) => (
        <fieldset key={g.label} disabled={!open || from > 0}><legend>{g.label}</legend>
          {g.items.map((it, i) => (
            <label key={i}><input type="checkbox" checked={ticked[gi][i]} onChange={() => setTicked((t) => t.map((row, r) => (r === gi ? row.map((v, c) => (c === i ? !v : v)) : row)))} />
              <b>{it.time}</b><span>{it.name}{it.note && <small>{it.note}</small>}</span></label>
          ))}
        </fieldset>
      ))}
      {plan.edit && <label className="pcard__edit"><span>{plan.edit.label}</span><input className="input" value={title} maxLength={150} disabled={!open} onChange={(e) => setTitle(e.target.value)} /></label>}
      {plan.facts?.length > 0 && <dl>{plan.facts.map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
      {open && plan.notes?.length > 0 && <ul className="pcard__notes">{plan.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      {error && <div className="error-banner" role="alert">{error}</div>}
      {open && <>
        {canPost && <label className="check"><input type="checkbox" checked={notify} disabled={state === "busy"} onChange={(e) => setNotify(e.target.checked)} />Post it on the notice board too</label>}
        <div className="row"><button className="btn btn--primary" onClick={go} disabled={state === "busy" || blocked}>{state === "busy" ? "Saving…" : error ? "Try again" : label}</button>
          <button className="btn btn--ghost" onClick={() => onState("dropped")} disabled={state === "busy"}>{from ? "Stop here" : "Don't do it"}</button></div>
      </>}
      {state === "done" && <div className="pcard__done" role="status"><p><strong>{plan.done}</strong></p>
        <div className="row">{plan.undo && <button className="btn btn--ghost btn--sm" onClick={undo}>Undo</button>}{plan.link && <Link className="btn btn--ghost btn--sm" to={plan.link.to}>{plan.link.label}</Link>}</div></div>}
      {state === "dropped" && <p className="pcard__off">{from ? "Stopped. The steps already saved stay." : "Nothing was changed."}</p>}
    </div>
  );
}
