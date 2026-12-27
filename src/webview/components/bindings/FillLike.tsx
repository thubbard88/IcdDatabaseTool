import { useMemo, useState } from 'react';
import { isObserver } from '../../../core/bindings/edit';
import { copied, copyPlan, likeLrus, type CopyAsked } from '../../../core/bindings/like';
import { rowText } from '../../../core/bindings/rows';
import { plural } from '../../../core/routing';
import { useProject } from '../../model/store';
import { useShown, what, type FillOf } from './fillParts';
import { Name } from '../Name';

/** Fill many, from a like LRU: what would be copied and what is left out, before anything changes. */
export function CopyFrom({ column, device, onDone }: FillOf) {
  const { project, update } = useProject();
  const { lrus, why } = useMemo(() => likeLrus(project, device), [project, device]);
  const [from, setFrom] = useState('');
  const [find, setFind] = useState('');
  const [replace, setReplace] = useState('');
  const [otherSource, setOtherSource] = useState(false);
  const like = lrus.includes(from) ? from : lrus[0] ?? '';
  const asked: CopyAsked = { device, like, find, replace, otherSource };
  const plan = useMemo(() => (like ? copyPlan(project, column, { device, like, find, replace, otherSource }) : undefined), [project, column, device, like, find, replace, otherSource]);
  const box = useShown<HTMLElement>();
  const refused = !!plan?.twice.length;
  const n = plan && !refused ? plan.made.length : 0;
  const apply = () => {
    const { done } = copied(project, column, asked);
    update((p) => copied(p, column, asked).project);
    onDone(`Copied ${plural(done, 'variable')} of ${column.name} from ${like} to ${device}. Undo takes ${done === 1 ? 'it' : 'them all'} back.`);
  };
  return (
    <section ref={box} tabIndex={-1} className="stack bd-csv" aria-label="Copy from a like LRU">
      {why && <p role="status" style={{ margin: 0 }}>{why}</p>}
      {plan && (
        <>
          <div className="bd-add">
            <label className="field">Copy from<select value={like} onChange={(e) => setFrom(e.target.value)}>{lrus.map((x) => <option key={x} value={x}>{x}</option>)}</select></label>
            <label className="field">In the names, replace<input type="text" className="bd-in" value={find} placeholder="_L_" onChange={(e) => setFind(e.target.value)} /></label>
            <label className="field">with<input type="text" className="bd-in" value={replace} placeholder="_R_" onChange={(e) => setReplace(e.target.value)} /></label>
          </div>
          <label className="row"><input type="checkbox" checked={otherSource} onChange={(e) => setOtherSource(e.target.checked)} /> Also copy where the same need has another source</label>
          <p role="status" style={{ margin: 0 }}>
            {plan.made.length ? `${plural(plan.made.length, 'variable')} to make` : 'Nothing to copy'}{plan.left.length > 0 && `, ${plan.left.length} left out`}.
            {plan.without > 0 && ` ${plural(plan.without, 'other value')} of ${device} without a name: ${like} has nothing to give there.`} Nothing is changed yet.
          </p>
          {refused && (
            <div className="callout warn" role="alert">
              <p style={{ margin: 0 }}>Refused: {isObserver(project, column.target) ? 'a recorder uses each name once.' : 'two received values would be written into one name.'} Nothing is copied while one would be.</p>
              <ul aria-label="Names that would be there twice">{plan.twice.map((t) => <li key={t.path}><span className="mono">{t.path}</span>: {t.who.join('; ')}</li>)}</ul>
            </div>
          )}
          {!refused && plan.shared.length > 0 && (
            <div className={plan.shared.some((x) => x.both) ? 'callout warn' : 'muted'}>
              <p style={{ margin: 0 }}>One name for several values, which is allowed:</p>
              <ul aria-label="Names for several values">
                {plan.shared.map((x) => <li key={x.path}><span className="mono">{x.path}</span>: {x.who.join('; ')}{x.both && '. It would be both read and written, which Check connections warns of.'}</li>)}
              </ul>
            </div>
          )}
          {plan.made.length > 0 && (
            <div className="scroll-x bd-csv-list">
              <table className="t" aria-label="Variables to make">
                <thead><tr><th scope="col">Signal</th><th scope="col">Name at {device}</th><th scope="col">Type, unit</th></tr></thead>
                <tbody>
                  {plan.made.map((x) => (
                    <tr key={x.row.key}>
                      <th scope="row">{rowText(x.row)}{x.where && <div className="muted">{x.where}</div>}</th>
                      <td><span className="mono"><Name of={x.path} /></span>{x.path !== x.was && <div className="muted">from {x.was}</div>}</td>
                      <td>{what(x)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {plan.left.length > 0 && (
            <div className="scroll-x bd-csv-list">
              <table className="t" aria-label="Left out">
                <thead><tr><th scope="col">Signal at {like}</th><th scope="col">Name</th><th scope="col">Why it is left out</th></tr></thead>
                <tbody>{plan.left.map((x, i) => <tr key={i}><th scope="row">{x.what}</th><td className="mono">{x.path}</td><td>{x.why}</td></tr>)}</tbody>
              </table>
            </div>
          )}
          <p className="muted" style={{ margin: 0 }}>Name, type, unit and a stated conversion are copied. Requirement and note are not.</p>
        </>
      )}
      <div className="row">
        {plan && <button type="button" className={'btn' + (n ? ' primary' : '')} disabled={!n} onClick={apply}>Apply {n ? plural(n, 'variable') : ''}</button>}
      </div>
    </section>
  );
}
