import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import "./Assistant.css";

/** "What changed?" on Dashboard and Today. Only class reps see it. */
export default function AskBar() {
  const { isClassAdmin, isPast } = useAuth();
  const [text, setText] = useState("");
  const navigate = useNavigate();
  if (!isClassAdmin || isPast) return null;
  return (
    <form className="askbar" onSubmit={(e) => { e.preventDefault(); navigate("/assistant", { state: text.trim() ? { text: text.trim() } : null }); }}>
      <input aria-label="Tell the assistant what changed" value={text} maxLength={400} onChange={(e) => setText(e.target.value)} placeholder="Try: no college tomorrow" />
      <button className="btn btn--primary">Preview</button>
    </form>
  );
}
