import { useRef, useState } from "react";
import { readRollList } from "../utils/rollList";
import "./Everyday.css";

/** List only the absent (or present) people; everyone else gets the other mark straight away */
export default function QuickMark({ members, marks, onMarks, id }) {
  const [listing, setListing] = useState("missed"); // what the typed people are
  const [text, setText] = useState("");
  const before = useRef(null); // marks from before typing, for when the box is emptied

  const { found, unknown } = readRollList(text, members);
  const other = listing === "missed" ? "attended" : "missed", word = { missed: "absent", attended: "present" };

  function apply(nextText, nextListing) {
    if (!before.current) before.current = marks;
    if (!nextText.trim()) { onMarks(before.current); before.current = null; return; }
    const { found: f } = readRollList(nextText, members), rest = nextListing === "missed" ? "attended" : "missed";
    onMarks(Object.fromEntries(members.map((m) => [m.userId, f.has(m.userId) ? nextListing : rest])));
  }
  const names = members.filter((m) => found.has(m.userId)).map((m) => m.name);
  const noRoll = members.filter((m) => !m.rollNumber && !found.has(m.userId)).map((m) => m.name);

  return (
    <div className="quick">
      <div className="quick__row">
        <div className="quick__pick" role="radiogroup" aria-label="Who are you listing?">
          {[["missed", "List the absent"], ["attended", "List the present"]].map(([v, l]) => (
            <label key={v} className={listing === v ? "is-on" : ""}><input type="radio" name={`quick-${id}`} checked={listing === v} onChange={() => { setListing(v); if (text.trim()) apply(text, v); }} />{l}</label>
          ))}
        </div>
        <textarea className="input" rows={1} value={text} aria-label={`Roll numbers of the ${word[listing]} students`} placeholder={`${word[listing] === "absent" ? "Absent" : "Present"}: 3, 7, 12-15 or names`} onChange={(e) => { setText(e.target.value); apply(e.target.value, listing); }} />
      </div>
      {text.trim() && (
        <div className="quick__say" role="status">
          <p><b>{found.size} {word[listing]}</b>{names.length ? `: ${names.join(", ")}` : ""}. The other <b>{members.length - found.size}</b> {members.length - found.size === 1 ? "is" : "are"} marked {word[other]}.</p>
          {unknown.length > 0 && <p className="text-signal">Not found here: {unknown.join(", ")}. Check before saving.</p>}
          {noRoll.length > 0 && <p className="text-caution">No roll number, so marked {word[other]}: {noRoll.join(", ")}. Type their name if that's wrong.</p>}
        </div>
      )}
    </div>
  );
}
