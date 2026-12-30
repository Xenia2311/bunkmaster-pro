import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import "./Everyday.css";

/**
 * Wraps routes that require authentication. Redirects to /login if no
 * valid session. Shows nothing while the initial auth check is loading.
 */
export function RequireAuth() {
  const { user, loading, offline, refreshMe } = useAuth();
  const { pathname } = useLocation();

  if (loading) {
    return (
      <div className="app-shell" style={{ textAlign: "center", paddingTop: 80 }}>
        <p className="eyebrow">Loading...</p>
      </div>
    );
  }

  if (offline) {
    return (
      <div className="app-shell">
        <div className="surface" style={{ textAlign: "center", padding: 48 }}>
          <h2>Can't reach the server</h2>
          <p style={{ margin: "10px 0 20px" }}>You're still logged in. If the server was asleep, it can take up to a minute to wake.</p>
          <button className="btn btn--primary" onClick={refreshMe}>Try again</button>
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  // Imported accounts must replace their one-time password first
  if (user.mustChangePassword && pathname !== "/change-password") {
    return <Navigate to="/change-password" replace />;
  }

  return <Outlet />;
}

/**
 * Wraps routes that require the user to have at least one section.
 * Redirects to /sections if they have none.
 */
export function RequireSection() {
  const { activeSectionId, activeMembership, memberships, isPast, switchSection, loading } = useAuth();

  if (loading) return null;

  if (!activeSectionId) {
    return <Navigate to="/sections" replace />;
  }

  const live = isPast && memberships.find((m) => m.sectionId === activeMembership.section.liveSectionId);
  return (
    <>
      {isPast && (
        <div className="past-bar"><div role="status"><p><strong>{activeMembership.section.semester || "An earlier semester"}</strong> is finished. You can look around, but not change anything.</p>
          {live && <button className="btn btn--sm" onClick={() => switchSection(live.sectionId)}>Back to {live.section.semester || "this semester"}</button>}</div></div>
      )}
      <Outlet key={activeSectionId} />
    </>
  );
}
