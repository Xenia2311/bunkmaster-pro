import { useMemo } from "react";
import { getQuip, getZone } from "../utils/quips";
import { Count, Pen, Words, useInView } from "./motion";
import "./SubjectTicket.css";

const MARK = { god: ["aplus", "green"], safe: ["tick", "green"], edge: ["underline", "yellow"], danger: ["cross", "red"], doomed: ["cross", "red"] };

export default function SubjectTicket({ stat, target }) {
  const quip = useMemo(() => getQuip(stat.percentage, target), [stat.subjectId, stat.percentage]);
  const none = !stat.conducted;
  const zone = none ? "none" : getZone(stat.percentage, target);
  const [ref, seen] = useInView();
  const width = Math.max(0, Math.min(100, stat.percentage));
  const [mark, color] = MARK[zone] || [];

  return (
    <li ref={ref} className={`ticket ticket--${zone}`}>
      <div className="ticket__name">
        <Words as="h3">{stat.name}</Words>
        <p className="ticket__quip">{none ? "Clean slate." : quip}</p>
      </div>
      <div className="ticket__mid">
        <div className="ticket__track">
          <div className="ticket__fill" style={{ width: seen ? `${width}%` : 0 }} />
          <i style={{ left: `${Math.min(100, target)}%` }} title={`Target ${target}%`} />
        </div>
        <p className="ticket__prediction">{stat.prediction}</p>
        <p className="ticket__facts">
          Attended {stat.attended} of {stat.conducted}{stat.semesterTotal ? `, can still reach ${stat.maxPossiblePercentage}%` : ""}
        </p>
      </div>
      <div className="ticket__pct">{none ? <span>New</span> : <span><Count value={stat.percentage} decimals={1} />%</span>}{mark && <Pen mark={mark} color={color} width={6} delay={500} />}</div>
    </li>
  );
}
