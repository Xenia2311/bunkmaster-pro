/** The name, in the same marker as the pen marks. `sub` is the class and semester. */
export default function Brand({ sub }) {
  return <span className="brand"><span className="brand__name">BunkMaster</span>{sub && <span className="brand__sub">{sub}</span>}</span>;
}
