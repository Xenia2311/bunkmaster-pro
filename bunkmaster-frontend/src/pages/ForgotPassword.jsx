import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { forgotPassword, resetAvailable } from "../api/everyday";
import Welcome from "../components/Welcome";
import "../components/Everyday.css";

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [state, setState] = useState("form"); // form | sending | sent | off
  const [error, setError] = useState(null);
  useEffect(() => { resetAvailable().then((r) => { if (!r.available) setState("off"); }).catch(() => {}); }, []);

  async function submit(e) {
    e.preventDefault();
    setError(null); setState("sending");
    try { await forgotPassword(email.trim()); setState("sent"); } catch (err) { setError(err.message); setState(err.status === 503 ? "off" : "form"); }
  }
  return (
    <Welcome>
      <div className="surface auth-card">
        {state === "sent" ? (
          <div role="status">
            <h2>Check your email</h2>
            <p className="auth-card__sub">If {email.trim()} has an account, a link is on its way. It works once, for 30 minutes. If it isn't there in a few minutes, look in spam.</p>
            <button className="btn btn--ghost btn--block" onClick={() => setState("form")}>Send it again</button>
          </div>
        ) : state === "off" ? (
          <>
            <h2>Ask your CR</h2>
            <p className="auth-card__sub">Reset emails aren't switched on yet. Your class rep can give you a one-time password from the Members page.</p>
          </>
        ) : (
          <>
            <h2>Forgot your password?</h2>
            <p className="auth-card__sub">Type the email you registered with and we'll send you a link to choose a new one.</p>
            {error && <div className="error-banner" role="alert">{error}</div>}
            <form onSubmit={submit}>
              <div className="field"><label htmlFor="email">Email</label>
                <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" /></div>
              <button className="btn btn--primary btn--block" disabled={state === "sending"}>{state === "sending" ? "Sending…" : "Send the link"}</button>
            </form>
            <p className="auth-card__hint">No access to that email? Your class rep can give you a one-time password.</p>
          </>
        )}
        <div className="auth-card__footer"><Link to="/login">Back to log in</Link></div>
      </div>
    </Welcome>
  );
}
