import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { askAssistant } from "../api/assistant";
import { todayISO } from "../utils/dates";
import PlanCard from "../components/PlanCard";
import { calm, Title } from "../components/motion";
import "../styles/page.css";
import "../components/Everyday.css";
import "../components/Assistant.css";

const TRY = ["No college tomorrow", "Cancel the last lecture today", "Assignment due Friday", "Add an extra lecture on Saturday", "What's on tomorrow?"];

export default function Assistant() {
  const { activeSectionId, isClassAdmin, isPast } = useAuth();
  if (!isClassAdmin) return <Navigate to="/" replace />;
  if (isPast) return <div className="app-shell"><Title mark="underline" color="yellow">Assistant</Title><p>This semester is finished, so nothing in it can be changed. Switch to your current class to use the assistant.</p></div>;
  return <Chat key={activeSectionId} sectionId={activeSectionId} />;
}

function Chat({ sectionId }) {
  const [log, setLog] = useState([]); // { id, me } or { id, reply, plan, state, choices, view, link }
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(null), next = useRef(1), end = useRef(null), box = useRef(null);
  const location = useLocation(), navigate = useNavigate();
  const add = useCallback((m) => setLog((l) => [...l, { ...m, id: next.current++ }]), []);
  const setState = (id, state) => setLog((l) => l.map((m) => (m.id === id ? { ...m, state } : m)));
  const working = log.some((m) => m.state === "busy");

  const send = useCallback(async (words, shown = words, undo) => {
    if (!undo && !words.trim()) return;
    // A new message replaces a preview that was never confirmed
    setLog((l) => [...l.map((m) => (m.state === "open" ? { ...m, state: "dropped" } : { ...m, choices: null })), { id: next.current++, me: shown }]);
    setText(""); setBusy(true);
    try {
      const r = await askAssistant(sectionId, undo ? { undo, today: todayISO() } : { text: words, today: todayISO(), pending: pending.current });
      pending.current = r.pending || null;
      add({ ...r, state: r.plan ? "open" : null });
    } catch (err) { add({ reply: err.message, failed: true, retry: [words, shown, undo] }); } finally { setBusy(false); box.current?.focus({ preventScroll: true }); }
  }, [sectionId, add]);

  // Words typed on Dashboard or Today arrive with the page. They're used once, not again on refresh.
  const arrived = useRef(false);
  useEffect(() => {
    if (arrived.current || !location.state?.text) return;
    arrived.current = true; const words = location.state.text;
    navigate(location.pathname, { replace: true, state: null }); send(words);
  }, [location, navigate, send]);
  useEffect(() => { if (log.length) end.current?.scrollIntoView({ block: "end", behavior: calm() ? "auto" : "smooth" }); }, [log.length, busy]);

  return (
    <div className="app-shell"><div className="chat">
      {!log.length && (
        <div className="chat__hello">
          <Title mark="underline" color="yellow">What changed?</Title>
          <p>Type it the way you'd tell a friend. You'll see exactly what would change, and nothing is saved until you press the button.</p>
          <div className="chips">{TRY.map((t) => <button key={t} type="button" onClick={() => send(t)}>{t}</button>)}</div>
        </div>
      )}
      <ol className="chat__log" aria-live="polite">
        {log.map((m, i) => (m.me ? <li key={m.id} className="chat__me">{m.me}</li> : (
          <li key={m.id} className="chat__it">
            <p>{m.reply}</p>
            {m.view && <ul className="chat__view">{m.view.map((v, n) => <li key={n} className={v.off ? "is-off" : ""}><b>{v.time}</b><span>{v.off ? <s>{v.name}</s> : v.name}{(v.note || v.off) && <small>{[v.off && "cancelled", v.note].filter(Boolean).join(", ")}</small>}</span></li>)}</ul>}
            {m.plan && <PlanCard plan={m.plan} sectionId={sectionId} state={m.state} onState={(s) => setState(m.id, s)} onUndo={(what) => send("", "Undo that", what)} />}
            {m.choices?.length > 0 && i === log.length - 1 && <div className="chips">{m.choices.map((c) => <button key={c.label} type="button" disabled={busy} onClick={() => send(c.text, c.label)}>{c.label}</button>)}</div>}
            {m.link && <Link className="btn btn--ghost btn--sm" to={m.link.to}>{m.link.label}</Link>}
            {m.failed && i === log.length - 1 && <button className="btn btn--ghost btn--sm" onClick={() => send(...m.retry)}>Try again</button>}
          </li>
        )))}
        {busy && <li className="chat__it"><p className="text-ghost">Checking the timetable…</p></li>}
      </ol>
      <form className="askbar" onSubmit={(e) => { e.preventDefault(); if (!busy && !working) send(text); }}>
        <input ref={box} aria-label="Message" value={text} maxLength={400} onChange={(e) => setText(e.target.value)} placeholder="DT sir isn't coming tomorrow" autoComplete="off" />
        <button className="btn btn--primary" disabled={busy || working || !text.trim()}>Send</button>
      </form>
      <div ref={end} className="chat__end" />
    </div></div>
  );
}
