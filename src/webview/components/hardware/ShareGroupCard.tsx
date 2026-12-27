import type { ShareGroup, ShareRow, Sharing } from '../../../core/instances/shareHardware';
import { deviceName } from '../../../core/instances/values';
import { plural } from '../../../core/routing';
import { besideName, FIRST_MODE } from '../../lib/hardware/part';
import { asksOfPart, isAsked, otherRefs, rowTitle, sayPart } from '../../lib/hardware/share';
import type { InstanceView } from '../../lib/instances/view';
import { Field } from '../descriptions/Field';
import { Choose, ShareRowCard } from './ShareRowCard';

export interface GroupProps { group: ShareGroup; x: Sharing; /** Values that the person asked to see, by group and row. */ looked: ReadonlySet<string>; onLook: (row: ShareRow) => void; onChange: (x: Sharing) => void }
const isShown = ({ group: g, x, looked }: Pick<GroupProps, 'group' | 'x' | 'looked'>, r: ShareRow) => isAsked(x, g, r) || (looked.has(`${g.key} ${r.key}`) && !r.each?.why);

/** One connector, input or output that has something to answer: that first, and what is the same behind a button. */
export function ShareGroupCard({ view, ...all }: GroupProps & { view: InstanceView }) {
  const { group: g, x, onChange } = all;
  return (
    <section className="hw-group" aria-label={g.name}>
      <h4>{g.name} <span className="muted">{besideName(g).replace(/, $/, '')}</span></h4>
      {asksOfPart(x, g) && <WhichPart view={view} group={g} x={x} onChange={onChange} />}
      {g.rows.filter((r) => isShown(all, r)).map((r) => <ShareRowCard key={r.key} view={view} group={g} row={r} x={x} onChange={onChange} />)}
      <SameValues {...all} />
    </section>
  );
}

/** Which part of the description it is, where there is one that it could be, and what a connector is called where the LRUs do not agree. */
function WhichPart({ view, group: g, x, onChange }: Pick<GroupProps, 'group' | 'x' | 'onChange'> & { view: InstanceView }) {
  const said = x.parts?.[g.key] ?? {};
  const into = g.there.find((t) => t.id === g.into);
  const modes = typeof said.into === 'object' ? said.into.modes ?? {} : {};
  const refs = otherRefs(g);
  const other = said.ref !== undefined && !refs.includes(said.ref);
  return (
    <>
      {g.there.length > 0 && (
        <Choose
          legend="Is it a part that the description has already?" value={said.into === 'new' ? 'new' : g.into}
          options={[...g.there.map((t) => ({ value: t.id, label: `It is ${t.name}` })), { value: 'new', label: 'It is another one' }]}
          onChange={(v) => onChange(sayPart(x, g.key, { into: v === 'new' ? 'new' : { part: v }, values: {} }))}
        />
      )}
      {into && into.modes.length > 1 && (
        <div className="hw-grid">
          {g.members.map((m) => {
            return <label key={m.device} className="field"><span>Mode of {deviceName(view.design, m.device)}</span><select value={modes[m.device] ?? ''} onChange={(e) => onChange(sayPart(x, g.key, { into: { part: into.id, modes: { ...modes, [m.device]: e.target.value } } }))}><option value="">Choose</option>{into.modes.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}</select></label>;
          })}
        </div>
      )}
      {refs.length > 0 && (
        <Choose
          legend="The LRUs call it differently. What is it called on the unit?" value={other ? 'other' : said.ref}
          options={[...refs.map((r) => ({ value: r, label: r })), { value: 'other', label: 'Another name' }]} onChange={(v) => onChange(sayPart(x, g.key, { ref: v === 'other' ? '' : v }))}
        >
          {other && <label className="field"><span>Name on the unit</span><input type="text" autoComplete="off" value={said.ref} onChange={(e) => onChange(sayPart(x, g.key, { ref: e.target.value }))} /></label>}
        </Choose>
      )}
      {said.modes && <Modes view={view} group={g} x={x} onChange={onChange} />}
    </>
  );
}

function Modes({ view, group: g, x, onChange }: Pick<GroupProps, 'group' | 'x' | 'onChange'> & { view: InstanceView }) {
  const modes = x.parts![g.key].modes!;
  const put = (next: typeof modes | undefined) => onChange(sayPart(x, g.key, { modes: next }));
  return (
    <fieldset className="hw-set">
      <legend>Modes</legend>
      <div className="hw-grid">
        {modes.map((m, i) => <Field key={i} label={`Name of mode ${i + 1}`}>{(about) => <input {...about} type="text" autoComplete="off" placeholder={i ? '5 V' : '10 V'} value={m.name} onChange={(e) => put(modes.map((y, j) => (j === i ? { ...y, name: e.target.value } : y)))} />}</Field>)}
      </div>
      <div className="hw-grid">
        {g.members.map(({ device }) => (
          <label key={device} className="field">
            <span>Mode of {deviceName(view.design, device)}</span>
            <select value={modes.findIndex((m) => m.devices.includes(device))} onChange={(e) => put(modes.map((m, i) => ({ ...m, devices: [...m.devices.filter((id) => id !== device), ...(i === Number(e.target.value) ? [device] : [])] })))}>
              <option value={-1}>Choose</option>{modes.map((m, i) => <option key={i} value={i}>{m.name || `Mode ${i + 1}`}</option>)}
            </select>
          </label>
        ))}
      </div>
      <div className="row">
        <button type="button" className="btn" onClick={() => put([...modes, { name: '', devices: [] }])}>Add a mode</button>
        <button type="button" className="btn" onClick={() => put(undefined)}>One mode for all</button>
      </div>
    </fieldset>
  );
}

/** What is the same, closed, with the name of the part and the way to leave it out. With `head` it stands by itself. */
export function SameValues({ head, ...all }: GroupProps & { head?: boolean }) {
  const { group: g, x, onLook, onChange } = all;
  const said = x.parts?.[g.key] ?? {};
  const joined = g.into !== undefined;
  const rows = g.rows.filter((r) => !isShown(all, r));
  return (
    <details className="hw-more">
      <summary>{head ? <><strong>{g.name}</strong> <span className="muted">{besideName(g)}{plural(rows.length, 'value')}</span></> : `The same in all: ${plural(rows.length, 'value')}. Name and modes`}</summary>
      <div className="hw-body">
        <div className="row" style={{ alignItems: 'flex-end' }}>
          {!joined && <label className="field"><span>Name in the description</span><input type="text" autoComplete="off" placeholder={g.name} value={said.name ?? ''} onChange={(e) => onChange(sayPart(x, g.key, { name: e.target.value }))} /></label>}
          {!joined && g.kind !== 'connector' && !said.modes && g.members.length > 1 && <button type="button" className="btn" title="For units that are set up in two ways, such as 10 V and 5 V" onClick={() => onChange(sayPart(x, g.key, { modes: [{ name: '', devices: [] }, { name: '', devices: [] }] }))}>Make two modes of {g.name}</button>}
          <button type="button" className="btn" onClick={() => onChange(sayPart(x, g.key, { out: true }))}>Do not share {g.name}</button>
        </div>
        {!joined && g.kind !== 'connector' && !said.modes && <p className="muted">All LRUs are in one mode, which is called {FIRST_MODE}.</p>}
        {rows.length > 0 && (
          <div className="scroll-x hw-pins">
            <table className="t" aria-label={`The same at ${g.name}`} style={{ minWidth: 420 }}>
              <thead><tr><th scope="col">Property</th><th scope="col">In the description</th><th scope="col"><span className="sr-only">Change</span></th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key}>
                    <th scope="row">{rowTitle(g, r)}</th>
                    <td>{r.shared ? r.shared.text : <span className="muted">Stays with each LRU. {r.each?.why}</span>}</td>
                    <td>{!joined && !r.each?.why && <button type="button" className="sig-link" aria-label={`Change ${rowTitle(g, r)} of ${g.name}`} onClick={() => onLook(r)}>Change</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </details>
  );
}
