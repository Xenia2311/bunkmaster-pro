import { Fill, Pen, Words } from "./motion";
import Brand from "./Brand";
import Dots from "./Dots";
import "../pages/Auth.css";

/** The page people see before logging in. children is the login or register form. */
export default function Welcome({ children, story = false }) {
  const tilt = (e) => {
    const b = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty("--mx", ((e.clientX - b.left) / b.width - 0.5).toFixed(3));
    e.currentTarget.style.setProperty("--my", ((e.clientY - b.top) / b.height - 0.5).toFixed(3));
  };
  return (
    <main className="land">
      <section className="land__hero" onPointerMove={tilt}>
        <div className="land__brand"><Brand /></div>
        <div className="land__say">
          <h1 className="land__title">
            <Words as="span">Miss a class.</Words>
            <span className="land__line"><Words as="span" delay={260}>Not the mark.</Words><Pen mark="underline" color="yellow" width={9} delay={900} /></span>
          </h1>
          <p>Live attendance and exam prep, for you or your whole class, worked out from your own timetable and past papers.</p>
        </div>
        <div className="land__float" aria-hidden="true">
          <div className="note note--a"><span>DBMS</span><b>82%</b><Pen mark="circle" color="red" width={5} delay={1100} /></div>
          <div className="note note--b"><span>You can skip</span><b>3 more</b></div>
          <div className="note note--c"><span>Asked in</span><b>'22 '23 '25</b><Pen mark="tick" color="green" width={7} delay={1500} /></div>
          <Pen mark="scribble" color="blue" className="land__scribble" width={6} delay={700} />
          <Pen mark="aplus" color="red" className="land__aplus" width={6} delay={1700} />
        </div>
        <div className="land__form">{children}</div>
      </section>

      {story && (
        <>
          <section className="land__night night">
            <Dots words={["75%", "or else"]} />
            <Fill className="fill--wide">Seventy-five percent. That's the line. BunkMaster counts every class, so you always know which side of it you're on.</Fill>
          </section>
          <section className="land__list">
            {[["Attendance", "Track it on your own, or let your class rep mark everyone. The percentage updates by itself.", "tick", "green"],
              ["Timetable", "Cancelled, moved and extra lectures change your numbers the moment they're added.", "arrow", "blue"],
              ["Exam prep", "Upload past papers and notes. See what keeps getting asked, and which page to read.", "circle", "red"],
              ["Study plan", "Add your exam dates. Miss a day, and the plan rearranges itself around what's left.", "scribble", "yellow"]].map(([t, d, m, c]) => (
              <div key={t} className="land__row"><Words as="h2">{t}</Words><Pen mark={m} color={c} width={6} delay={200} /><p>{d}</p></div>
            ))}
          </section>
          <section className="land__end">
            <Words as="h2">So, are you going tomorrow?</Words>
            <button className="btn btn--primary land__cta" onClick={() => { window.scrollTo({ top: 0, behavior: "smooth" }); document.getElementById("email")?.focus({ preventScroll: true }); }}>Log in and find out</button>
          </section>
        </>
      )}
    </main>
  );
}
