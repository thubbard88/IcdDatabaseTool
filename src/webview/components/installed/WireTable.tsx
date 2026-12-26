import { differs, type Wire } from '../../lib/expected/shown';
import { Go, type ComeBack } from '../../lib/router';

/** What is sent beside what is expected, a row for each field. What is the same is folded into one line. */
export function WireTable({ wire, what, back }: { wire: Wire; what: string; back?: ComeBack }) {
  if (!differs(wire)) return null;
  const [same, other] = [wire.rows.filter((x) => x.same), wire.rows.filter((x) => !x.same)];
  return (
    <div className="stack" style={{ gap: 6 }}>
      <table className="t" aria-label={`${what}: sent and expected`}>
        <thead><tr><th scope="col">Field</th><th scope="col">Sent</th><th scope="col">Expected</th></tr></thead>
        <tbody>{other.map((x, i) => <tr key={i}><th scope="row">{[x.about, x.label].filter(Boolean).join(' · ')}</th><td className="warn">{x.sent}</td><td>{x.expected}</td></tr>)}</tbody>
      </table>
      {same.length > 0 && <details><summary>{same.length} the same</summary><ul className="as-list">{same.map((x, i) => <li key={i}>{[x.about, x.label].filter(Boolean).join(' · ')}: {x.sent}</li>)}</ul></details>}
      <div className="row">
        <Go to={wire.sender.screen} param={wire.sender.param} target={wire.sender.target} comeBack={back} aria-label={`Open the sender: ${what}`}>Open the sender</Go>
        <Go to={wire.expected.screen} target={wire.expected.target} comeBack={back} aria-label={`Open what is expected: ${what}`}>Open what is expected</Go>
      </div>
    </div>
  );
}
