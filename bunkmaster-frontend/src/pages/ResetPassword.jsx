import { useState } from "react";
import { Link } from "react-router-dom";
import { resetPassword } from "../api/everyday";
import { useAuth } from "../context/AuthContext";
import Welcome from "../components/Welcome";
import "../components/Everyday.css";

export default function ResetPassword() {
  const { logout } = useAuth();
  const [token] = useState(() => window.location.hash.slice(1));
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [state, setState] = useState("form"); // form | saving | done
  const [error, setError] = useState(token ? null : "This link isn't complete. Open it again from the email.");

  async function submit(e) {
    e.preventDefault();
    if (next !== again) return setError("The two passwords don't match.");
    setError(null); setState("saving");
    try {
      await resetPassword(token, next);
      window.history.replaceState(null, "", window.location.pathname); // the used link shouldn't stay in the address bar
      logout(); setState("done");
    } catch (err) { setError(err.message); setState("form"); }
    return undefined;
  }
  return (
    <Welcome>
      <div className="surface auth-card">
        {state === "done" ? (
          <div role="status"><h2>Password changed</h2><p className="auth-card__sub">You were logged out everywhere. Log in with your new password.</p><Link className="btn btn--primary btn--block" to="/login">Log in</Link></div>
        ) : (
          <>
            <h2>Choose a new password</h2>
            <p className="auth-card__sub">At least 8 characters, and not one you use elsewhere.</p>
            {error && <div className="error-banner" role="alert">{error}</div>}
            <form onSubmit={submit}>
              <div className="field"><label htmlFor="new">New password</label><input id="new" type="password" value={next} onChange={(e) => setNext(e.target.value)} minLength={8} required autoComplete="new-password" /></div>
              <div className="field"><label htmlFor="again">Type it again</label><input id="again" type="password" value={again} onChange={(e) => setAgain(e.target.value)} required autoComplete="new-password" /></div>
              <button className="btn btn--primary btn--block" disabled={!token || state === "saving"}>{state === "saving" ? "Saving…" : "Change password"}</button>
            </form>
            <div className="auth-card__footer"><Link to="/forgot-password">Get a new link</Link></div>
          </>
        )}
      </div>
    </Welcome>
  );
}
