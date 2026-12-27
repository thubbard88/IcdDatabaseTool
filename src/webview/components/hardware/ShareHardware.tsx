import { useEffect, useMemo, useRef, useState } from 'react';
import { nextLabel } from '../../../core/instances/labels';
import { lrusToShare, shareHardware, sharePlan, type ShareReview, type ShareRow, type Sharing } from '../../../core/instances/shareHardware';
import type { InstanceDesign, InterfaceRevision, NewId } from '../../../core/instances/types';
import { list, plural } from '../../../core/routing';
import { hasQuestions, joinAll, nothingSaid, sayPart, stillOpen } from '../../lib/hardware/share';
import type { InstanceView } from '../../lib/instances/view';
import { applied, leaving } from '../../lib/openEdits';
import { SelectAll } from '../instances/ChooseLrus';
import { Problems } from '../instances/Revisions';
import { Editing } from '../readOnly/Editing';
import { useChanged, useUnapplied } from '../Unapplied';
import { HARDWARE_EDIT } from './PartEditor';
import { ShareGroupCard, SameValues } from './ShareGroupCard';
import { SharePairs } from './SharePairs';
import { ShareResult } from './ShareResult';
import '../guided/guided.css';
import '../instances/installation.css';

/** Open questions that are listed at the button. The rest are counted. */
const LISTED = 5;

/**
 * LRUs with one description and values of their own get those that are the same from the description. What needs an
 * answer comes first, what is the same is closed, and nothing is chosen for the person. Then the result for each LRU,
 * and one edit.
 */
export function ShareHardware({ view, revision: r, onDone, onCancel }: { view: InstanceView; revision: InterfaceRevision; /** Given the revision that says it afterwards. */ onDone: (revision: string, said: string) => void; onCancel: () => void }) {
  const { design: d } = view;
  const [x, setX] = useState<Sharing>(() => nothingSaid(r.id));
  const [looked, setLooked] = useState<ReadonlySet<string>>(new Set());
  const [looking, setLooking] = useState(false);
  const [failed, setFailed] = useState<string[]>([]);
  const head = useRef<HTMLHeadingElement>(null);
  const look = useRef<HTMLButtonElement>(null);
  const title = 'Share hardware data';
  useUnapplied('description/hardware', title, useChanged(x), onCancel);
  useEffect(() => { head.current?.focus(); head.current?.scrollIntoView?.({ block: 'nearest' }); }, []);
  const { lrus, elsewhere, problems } = useMemo(() => lrusToShare(d, r.id), [d, r.id]);
  const plan = useMemo(() => (x.devices.length ? sharePlan(d, x) : undefined), [d, x]);
  const able = lrus.filter((y) => y.own > 0);
  const done = lrus.filter((y) => !y.own && y.shared > 0);
  const bare = lrus.filter((y) => !y.own && !y.shared);
  const change = (next: Sharing) => { setX(next); setFailed([]); };
  const open = plan ? stillOpen(x, plan) : [];
  const shares = plan?.groups.filter((g) => !g.out) ?? [];
  // A part that was asked about stays among those to answer, so that an answer can be seen and changed.
  const asked = shares.filter((g) => hasQuestions(x, g) || g.rows.some((y) => looked.has(`${g.key} ${y.key}`)));
  const same = shares.filter((g) => !asked.includes(g));
  const out = plan?.groups.filter((g) => g.out) ?? [];
  const single = plan ? joinAll(plan) : [];
  const makes = r.state === 'released' && shares.some((g) => g.into === undefined);
  const owner = d.interfaces.find((y) => y.revisions.includes(r));
  const lookAt = (g: string, row: ShareRow) => setLooked(new Set([...looked, `${g} ${row.key}`]));
  const apply = () => {
    let review: ShareReview | undefined;
    const run = view.run((e: InstanceDesign, newId: NewId) => { const y = shareHardware(e, x, newId); review = y.review; return y; });
    if (run.problems.length || !review) return setFailed(run.problems);
    applied(HARDWARE_EDIT);
    onDone(review.revision.id, `${list(review.lrus.map((y) => y.name))} ${review.lrus.length === 1 ? 'uses' : 'use'} ${plural(shares.length, 'part')} of ${review.revision.label} now.${review.revision.made ? ` ${review.revision.label} is a new revision.` : ''} Undo takes it back.`);
  };
  const back = () => { setLooking(false); setFailed([]); };
  // The button that led to the result gets the focus back.
  const was = useRef(false);
  useEffect(() => { if (was.current && !looking) look.current?.focus(); was.current = looking; }, [looking]);
  return (
    <section className="hw-form" aria-label={title} onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing && !e.defaultPrevented) { if (looking) back(); else leaving(onCancel, HARDWARE_EDIT, 'field'); } }}>
      <h3 ref={head} tabIndex={-1}>{title}</h3>
      {problems.length > 0 ? <><Problems title="This cannot be done" problems={problems} /><div><button type="button" className="btn" onClick={onCancel}>Close</button></div></> : <>
        <div hidden={looking}><div className="stack">
          <p>What is the same on all chosen LRUs goes into the description. Wires, signals and far ends stay with each LRU.</p>
          <Editing>
            <fieldset className="inst-set">
              <legend>Which LRUs share</legend>
              {able.map((y) => (
                <label key={y.id} className="inst-tick">
                  <input type="checkbox" checked={x.devices.includes(y.id)} onChange={(e) => change({ ...x, devices: able.map((z) => z.id).filter((id) => (id === y.id ? e.target.checked : x.devices.includes(id))) })} />
                  <span>{y.name} <span className="muted">{plural(y.own, 'own entry', 'own entries')}{y.shared > 0 && `, ${y.shared} shared`}</span></span>
                </label>
              ))}
              {!able.length && <span className="muted">No LRU on {r.label} has a connector, a discrete or an analog channel of its own.</span>}
            </fieldset>
            {able.length > 1 && <div><SelectAll every={able.every((y) => x.devices.includes(y.id))} onChange={(on) => change({ ...x, devices: on ? able.map((y) => y.id) : [] })} /></div>}
          </Editing>
          {done.length > 0 && <p className="muted">{list(done.map((y) => y.name))} {done.length === 1 ? 'shares all it has' : 'share all they have'} already.</p>}
          {bare.length > 0 && able.length > 0 && <p className="muted">{list(bare.map((y) => y.name))} {bare.length === 1 ? 'has' : 'have'} nothing to share yet.</p>}
          {elsewhere.length > 0 && <p className="muted">On another revision, so not in this list: {list(elsewhere.map((y) => `${y.name} (${y.label})`))}. Upgrade {elsewhere.length === 1 ? 'it' : 'them'} to {r.label} first.</p>}
          {plan && <Editing>
            {plan.ask.length > 0 && <SharePairs plan={plan} x={x} onChange={change} />}
            {single.length > 1 && <div><button type="button" className="btn" onClick={() => change(single.reduce((y, k) => sayPart(y, k, { into: { part: plan.groups.find((g) => g.key === k)!.there[0].id } }), x))}>Use the {single.length} parts that the description has already</button></div>}
            {asked.length > 0 && (
              <section className="stack" aria-label="To answer">
                <h4>To answer</h4>
                {asked.map((g) => <ShareGroupCard key={g.key} view={view} group={g} x={x} looked={looked} onLook={(row) => lookAt(g.key, row)} onChange={change} />)}
              </section>
            )}
            {same.length > 0 && (
              <details className="hw-more">
                <summary>The same in all: {plural(same.length, 'part')} <span className="muted">{list(same.slice(0, 6).map((g) => g.name))}{same.length > 6 && ` and ${same.length - 6} more`}</span></summary>
                <div className="hw-body">{same.map((g) => <SameValues key={g.key} group={g} x={x} looked={looked} onLook={(row) => lookAt(g.key, row)} onChange={change} head />)}</div>
              </details>
            )}
            {out.length > 0 && <ul className="edit-list" aria-label="Not shared">{out.map((g) => <li key={g.key}>{g.name} is not shared. Each LRU keeps its data. <button type="button" className="sig-link" onClick={() => change(sayPart(x, g.key, { out: false }))}>Share {g.name} after all</button></li>)}</ul>}
            {plan.left.length > 0 && <details className="hw-more"><summary>Cannot be shared as they are: {plan.left.length}</summary><ul className="edit-list">{plan.left.map((y) => <li key={`${y.device} ${y.title} ${y.text}`}>{y.text}</li>)}</ul></details>}
            {makes && <label className="field" style={{ maxWidth: 260 }}><span>Label of the new revision</span><input type="text" autoComplete="off" placeholder={owner && nextLabel(owner.revisions, r.label)} value={x.label ?? ''} onChange={(e) => change({ ...x, label: e.target.value })} /></label>}
          </Editing>}
          <div className="as-bar">
            <Editing><button ref={look} type="button" className="btn primary" disabled={!plan || open.length > 0 || !shares.length} aria-describedby="hw-share-open" onClick={() => leaving(() => setLooking(true), 'field')}>Look at the result</button></Editing>
            <button type="button" className="btn" onClick={onCancel}>Cancel</button>
            <span id="hw-share-open" role="status">{!plan ? 'Choose the LRUs first.' : open.length ? `${plural(open.length, 'answer')} missing` : shares.length ? 'Nothing is missing.' : 'Nothing would be shared yet.'}</span>
          </div>
          {open.length > 0 && <ul className="edit-list" aria-label="Still to say">{open.slice(0, LISTED).map((t) => <li key={t}>{t}</li>)}{open.length > LISTED && <li className="muted">And {open.length - LISTED} more.</li>}</ul>}
        </div></div>
        {looking && <ShareResult view={view} x={x} failed={failed} onApply={apply} onBack={back} />}
      </>}
    </section>
  );
}
