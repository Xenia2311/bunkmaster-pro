import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { getMe, login as loginApi, register as registerApi } from "../api/auth";
import { getToken, setToken } from "../api/client";

const AuthContext = createContext(null);

const ACTIVE_SECTION_KEY = "bunkmaster_active_section";

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [memberships, setMemberships] = useState([]);
  const [activeSectionId, setActiveSectionId] = useState(
    () => localStorage.getItem(ACTIVE_SECTION_KEY) || null
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [offline, setOffline] = useState(false);

  const refreshMe = useCallback(async () => {
    if (!getToken()) {
      setUser(null);
      setMemberships([]);
      setLoading(false);
      return;
    }
    try {
      const data = await getMe();
      setOffline(false);
      setUser(data.user);
      setMemberships(data.memberships);

      // If no active section yet, or the active section is no longer valid,
      // default to the first membership.
      setActiveSectionId((current) => {
        const stillValid = data.memberships.some((m) => m.sectionId === current);
        if (stillValid) return current;
        const fallback = data.memberships[0]?.sectionId || null;
        if (fallback) localStorage.setItem(ACTIVE_SECTION_KEY, fallback);
        return fallback;
      });
    } catch (err) {
      // Only an auth error ends the session; a sleeping server shouldn't log anyone out
      if (err.status === 401) {
        setToken(null);
        setUser(null);
        setMemberships([]);
      } else {
        setOffline(true);
      }
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshMe();
  }, [refreshMe]);

  // The session ended while the app was open
  useEffect(() => {
    const end = () => { setToken(null); setUser(null); setMemberships([]); };
    window.addEventListener("bunkmaster:signed-out", end);
    return () => window.removeEventListener("bunkmaster:signed-out", end);
  }, []);

  const login = useCallback(
    async (credentials) => {
      setError(null);
      const data = await loginApi(credentials);
      setToken(data.token);
      await refreshMe();
      return data;
    },
    [refreshMe]
  );

  const register = useCallback(
    async (details) => {
      setError(null);
      const data = await registerApi(details);
      setToken(data.token);
      await refreshMe();
      return data;
    },
    [refreshMe]
  );

  const logout = useCallback(() => {
    setToken(null);
    localStorage.removeItem(ACTIVE_SECTION_KEY);
    setUser(null);
    setMemberships([]);
    setActiveSectionId(null);
  }, []);

  const switchSection = useCallback((sectionId) => {
    setActiveSectionId(sectionId);
    localStorage.setItem(ACTIVE_SECTION_KEY, sectionId);
  }, []);

  /** Keep the page in step after changing one's own membership, without another request */
  const patchMembership = useCallback((sectionId, patch) => {
    setMemberships((prev) => prev.map((m) => (m.sectionId === sectionId ? { ...m, ...patch } : m)));
  }, []);

  const activeMembership = memberships.find((m) => m.sectionId === activeSectionId) || null;

  const value = {
    user,
    memberships,
    activeSectionId,
    activeMembership,
    // A finished semester is view-only, so a rep's controls disappear there
    isPast: Boolean(activeMembership?.section?.archivedAt),
    // "Just for me": one person, so nothing about classmates or class reps is shown
    isPersonal: Boolean(activeMembership?.section?.personal),
    isRep: activeMembership?.role === "cr" || activeMembership?.role === "sr",
    isClassAdmin: !activeMembership?.section?.archivedAt && (activeMembership?.role === "cr" || activeMembership?.role === "sr"),
    loading,
    offline,
    error,
    login,
    register,
    logout,
    refreshMe,
    switchSection,
    patchMembership,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within an AuthProvider");
  return ctx;
}
