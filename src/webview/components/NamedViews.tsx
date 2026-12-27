import { useEffect, useRef, useState } from 'react';
import { over, sameView, useNamedViews } from '../lib/namedViews';
import { useUnapplied } from './Unapplied';
import './namedViews.css';

const STANDARD = 'Standard';

/**
 * Beside the filters of a table: the views that were named, to open one, or the standard one. A view that has no name yet
 * can be kept; the one that is shown can be renamed or deleted.
 */
export function NamedViews<V extends object>({ table, now, standard, apply }: {
  /** Which table, as the views are kept by it. */
  table: string;
  /** Filters, sorting and columns as they are, all of them, in values that JSON can hold. */
  now: V;
  standard: V;
  apply: (view: V) => void;
}) {
  const [views, keep] = useNamedViews(table);
  const [naming, setNaming] = useState<'keep' | 'rename'>();
  const [name, setName] = useState('');
  const [refused, setRefused] = useState('');
  const select = useRef<HTMLSelectElement>(null);
  /** The button that was used has gone, so the keyboard goes to the list of views. */
  const [done, setDone] = useState(0);
  useEffect(() => { if (done) select.current?.focus(); }, [done]);

  const isStandard = sameView(now, standard);
  // The one that was opened or kept last, should two show the same.
  const [last, setLast] = useState<string>();
  const alike = views.filter((v) => sameView(over(standard, v.value), now));
  const current = alike.find((v) => v.name === last) ?? alike[0];
  // As every form: leaving with a name typed and not kept asks first.
  useUnapplied('view', 'Name of the view', !!naming && name !== (naming === 'rename' ? current?.name : ''), () => setNaming(undefined));

  const open = (to: string) => {
    const view = views.find((v) => v.name === to);
    setLast(view?.name);
    setNaming(undefined);
    apply(view ? over(standard, view.value) : standard);
  };
  const ask = (what: 'keep' | 'rename') => { setNaming(what); setName(what === 'rename' ? current!.name : ''); setRefused(''); };
  const close = () => { setNaming(undefined); setDone((n) => n + 1); };
  const submit = () => {
    const to = name.trim();
    if (!to) return setRefused('Type a name.');
    if (to === STANDARD) return setRefused(`${STANDARD} is the view as it comes.`);
    if (naming === 'rename') {
      if (to !== current!.name && views.some((v) => v.name === to)) return setRefused('Another view has this name.');
      keep(views.map((v) => (v.name === current!.name ? { ...v, name: to } : v)));
    } else {
      // Kept under a name that there is, it takes the place of that one.
      keep([...views.filter((v) => v.name !== to), { name: to, value: now }].sort((a, b) => a.name.localeCompare(b.name)));
    }
    setLast(to);
    close();
  };

  return (
    <div className="named-views" role="group" aria-label="Views">
      <label className="field">
        <span>View</span>
        <select ref={select} value={current ? `=${current.name}` : isStandard ? '' : '?'} onChange={(e) => open(e.target.value.slice(1))}>
          <option value="">{STANDARD}</option>
          {views.map((v) => <option key={v.name} value={`=${v.name}`}>{v.name}</option>)}
          {!current && !isStandard && <option value="?" disabled>Not kept</option>}
        </select>
      </label>
      {naming ? (
        <form className="row" onSubmit={(e) => { e.preventDefault(); submit(); }} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } }}>
          <input type="text" autoFocus aria-label="Name of the view" placeholder="Name of the view" value={name} maxLength={60} onChange={(e) => { setName(e.target.value); setRefused(''); }} />
          <button type="submit" className="btn primary">{naming === 'keep' ? 'Keep' : 'Rename'}</button>
          <button type="button" className="btn" onClick={close}>Cancel</button>
          <span role="status" className="warn">{refused}</span>
        </form>
      ) : current ? (
        <>
          <button type="button" className="btn" onClick={() => ask('rename')}>Rename view</button>
          <button type="button" className="btn" onClick={() => { keep(views.filter((v) => v.name !== current.name)); setDone((n) => n + 1); }}>Delete view</button>
        </>
      ) : !isStandard && (
        <button type="button" className="btn" onClick={() => ask('keep')}>Keep view</button>
      )}
    </div>
  );
}
