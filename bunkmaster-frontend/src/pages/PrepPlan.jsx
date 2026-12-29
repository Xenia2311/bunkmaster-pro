import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { listSubjects } from "../api/subjects";
import PlanView from "../components/PlanView";
import { Title } from "../components/motion";
import "./Prep.css";

export default function PrepPlan() {
  const { activeSectionId } = useAuth();
  const [subjects, setSubjects] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => { listSubjects(activeSectionId).then((r) => setSubjects(r.subjects)).catch((e) => setError(e.message)); }, [activeSectionId]);
  return (
    <div className="app-shell">
      <Link to="/prep" className="back">All subjects</Link>
      <div className="page-head"><div><Title mark="scribble" color="blue">Study plan</Title><p>Add your exam dates and the time you have. Every exam shares the same day, and the one you're furthest behind on gets time first.</p></div></div>
      {error && <div className="error-banner">{error}</div>}
      {subjects && <PlanView sectionId={activeSectionId} subjects={subjects} />}
    </div>
  );
}
