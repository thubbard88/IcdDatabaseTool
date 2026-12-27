import type { useOutcome } from '../../model/analysis';
import { BindingLines } from '../bindings/BindingEffect';
import { plural } from '../../../core/routing';
import { Level } from '../ui';
import './installation.css';

/** More than this many are counted and not listed, so that Apply stays in reach. */
const SHOWN = 20;

/** What an edit that is not made yet brings and settles, of all that Checks shows. */
export function Findings({ of: { bindings, ...of } }: { of: ReturnType<typeof useOutcome> }) {
  return <><BindingLines of={bindings} /><OfChecks {...of} /></>;
}

function OfChecks({ state, outcome, error }: Omit<ReturnType<typeof useOutcome>, 'bindings'>) {
  if (state === 'pending') return <p role="status">Working out the findings…</p>;
  if (!outcome) return <p role="status" className="error">The checks could not be run, so it is not known what is open after this: {error}</p>;
  const { comes, other, stays, goes, open } = outcome;
  // The text often begins with what it is about.
  const words = (x: { item: string; text: string }) => (x.text.includes(x.item) ? x.text : `${x.item}: ${x.text}`);
  const line = (f: (typeof comes)[number]) => <><Level level={f.level} /> {words(f)}</>;
  return (
    <>
      <div className="inst-open"><h4>New after this</h4>{comes.length ? <Some of={comes.map(line)} /> : <p>{open.length ? 'No new findings among what can be judged.' : 'No new findings.'}</p>}</div>
      {other.length > 0 && <div className="inst-open"><h4>Were there before, and read differently now</h4><Some of={other.map(line)} /></div>}
      {open.length > 0 && <div className="inst-open"><h4>Newly not judged</h4><Some of={open.map(words)} /></div>}
      {goes.length > 0 && <div className="inst-open"><h4>Settled by this</h4><Some of={goes.map(words)} /></div>}
      {stays > 0 && <p className="muted">{plural(stays, 'finding was', 'findings were')} there before and {stays === 1 ? 'is' : 'are'} not changed by this.</p>}
    </>
  );
}
const Some = ({ of }: { of: React.ReactNode[] }) => <ul className="edit-list">{of.slice(0, SHOWN).map((x, i) => <li key={i}>{x}</li>)}{of.length > SHOWN && <li className="muted">And {of.length - SHOWN} more.</li>}</ul>;
