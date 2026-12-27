import { fieldsOfPart, type Part } from '../../../core/instances/hardware';
import { fieldText, valueText, type PartUser } from '../../../core/instances/hardwareUse';
import { list, plural } from '../../../core/routing';
import { Go } from '../../lib/router';

/** LRUs named in a row. The rest are counted. */
const NAMED = 8;
const none = <span className="muted">Not stated</span>;
const said = (text: string) => (text === 'not stated' ? none : text);

/** One part of the hardware of a description, to read: its values, which of them each LRU may set, and which LRU uses it. `name` is what an ID in a value is called. */
export function PartView({ part: p, users, name }: { part: Part; users: PartUser[]; name: (id: string) => string }) {
  const open = (field: string) => (p.configurable.includes(field) ? 'Yes' : <span className="muted">No</span>);
  return (
    <>
      {p.kind === 'connector' ? <Contacts part={p} name={name} /> : (
        <>
          <Values part={p} name={name} open={open} />
          {p.kind === 'discrete' && p.wires.length > 0 && (
            <div className="scroll-x">
              <table className="t" aria-label={`Wires of ${p.name}`} style={{ minWidth: 480 }}>
                <thead><tr><th scope="col">Wire</th><th scope="col">Active when the wire is</th><th scope="col">Without power it is</th><th scope="col">Contact</th></tr></thead>
                <tbody>{p.wires.map((w) => <tr key={w.id}><th scope="row">{w.name}</th><td>{w.activeState ?? none}</td><td>{w.unpowered ?? none}</td><td>{w.contact ? `${name(w.contact.connector)}-${w.contact.pin}` : none}</td></tr>)}</tbody>
              </table>
            </div>
          )}
        </>
      )}
      {p.configurable.length > 0 && <p>Each LRU may set its own: {list(p.configurable.map((f) => fieldText(p, f)))}.</p>}
      <Users part={p} users={users} />
    </>
  );
}

function Values({ part: p, name, open }: { part: Exclude<Part, { kind: 'connector' }>; name: (id: string) => string; open: (field: string) => React.ReactNode }) {
  const modes = p.modes.map((m) => ({ id: m.id, name: m.name, values: fieldsOfPart(p, m.id)! }));
  const wires = new Set(p.kind === 'discrete' ? p.wires.flatMap((w) => ['activeState', 'unpowered'].map((f) => `${w.id.slice(w.id.lastIndexOf('-') + 1)}.${f}`)) : []);
  const fields = [...new Set([...modes.flatMap((m) => [...m.values.keys()]), ...p.configurable])].filter((f) => !wires.has(f));
  const signal = p.kind === 'analog' ? p.modes.flatMap((m) => (m.scaling ? [m.scaling.signalId] : [])) : [];
  if (!fields.length) return <p className="muted">No value is entered yet.</p>;
  return (
    <div className="scroll-x">
      <table className="t" aria-label={`Values of ${p.name}`} style={{ minWidth: 420 }}>
        <thead><tr><th scope="col">Property</th>{modes.map((m) => <th key={m.id} scope="col">{m.name}</th>)}<th scope="col">Each LRU may set its own</th></tr></thead>
        <tbody>
          {fields.map((f) => (
            <tr key={f}>
              <th scope="row">{fieldText(p, f)}{f === 'scaling' && signal.length > 0 && <div className="muted">for {list([...new Set(signal)].map(name))}</div>}</th>
              {modes.map((m) => <td key={m.id}>{said(valueText(p.kind, f, m.values.get(f), name, m.values.get('quantity')))}</td>)}
              <td>{open(f)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Contacts({ part: p, name }: { part: Extract<Part, { kind: 'connector' }>; name: (id: string) => string }) {
  const contacts = Object.entries(p.pins);
  return (
    <>
      <p>{name(p.type)}, {p.gender === 'pin' ? 'pins' : 'sockets'}. It is called {p.ref} on the unit.</p>
      {contacts.length > 0 ? (
        <div className="scroll-x hw-pins">
          <table className="t" aria-label={`Pins of ${p.name}`}>
            <thead><tr><th scope="col">Pin</th><th scope="col">Signal name</th><th scope="col">Port or use</th><th scope="col">Direction</th></tr></thead>
            <tbody>{contacts.map(([c, x]) => <tr key={c}><th scope="row">{c}</th><td>{x.name || none}</td><td>{x.port ?? x.use ?? none}</td><td>{x.direction || none}</td></tr>)}</tbody>
          </table>
        </div>
      ) : <p className="muted">No pin is entered yet.</p>}
    </>
  );
}

function Users({ part: p, users }: { part: Part; users: PartUser[] }) {
  if (!users.length) return <p className="muted">No LRU uses it yet.</p>;
  // An output can go to several LRUs, and is one use for each.
  const row = (all: PartUser[]) => { const xs = all.filter((u, i) => all.findIndex((y) => y.device === u.device) === i); return <>{xs.slice(0, NAMED).map((u, i) => <span key={u.at}>{i > 0 && ', '}<Go to="devices" param={u.device}>{u.name}</Go></span>)}{xs.length > NAMED && ` and ${xs.length - NAMED} more`}</>; };
  const several = p.kind !== 'connector' && p.modes.length > 1;
  const own = users.filter((u) => u.own.length);
  return (
    <div>
      {several ? p.modes.map((m) => { const xs = users.filter((u) => u.mode === m.id); return <p key={m.id}>In the mode {m.name}: {xs.length ? row(xs) : <span className="muted">no LRU</span>}</p>; }) : <p>Used by {row(users)}</p>}
      {own.length > 0 && (
        <ul className="edit-list" aria-label={`Own values at ${p.name}`}>
          {own.flatMap((u) => u.own.map((o) => <li key={`${u.at} ${o.field}`}>{u.name} has its own {o.label}: {o.text}. The description says {o.sharedText}. Reason: {o.reason || 'none'}{o.problem && <span className="error"> {o.problem}</span>}</li>))}
        </ul>
      )}
    </div>
  );
}
export const usedBy = (users: PartUser[]) => (users.length ? `used by ${plural(new Set(users.map((u) => u.device)).size, 'LRU')}` : 'not used yet');
