import { NEW_TYPE } from '../../lib/addLru';
import { directionOf } from '../../../core/ports';
import { portText, type ReplaceDraft, type ReplaceReview, type RequirementChanges, type StepId } from '../../lib/replaceLru';
import { list, plural } from '../../../core/routing';
import type { Project } from '../../../core/model/types';
import { someOf } from '../addLru/DeviceStep';
import { EditsPanel, FindingsPanel, OneEdit } from '../guided/ReviewParts';
import { RouteChanges } from '../interfaces/RouteChanges';
import { KeyValue, Panel } from '../ui';
import { StateBadge } from './ConnectionStep';
import { InterfacePanel } from './InterfacePanel';

export function ReviewStep({ draft, review: r, accepted, onAccept, onStep }: { base: Project; draft: ReplaceDraft; review: ReplaceReview; accepted?: string; onAccept: (evidence: string | undefined) => void; onStep: (s: StepId) => void }) {
  const { old, device, type, oldType, inventory: v } = r;
  if (!old || !device || !type || !v) return null;
  const isNew = draft.identity === 'new';
  const [was, now] = [old.sampling?.rateHz, device.sampling?.rateHz];
  const hz = (x: number | undefined) => (x ? `${x} Hz` : 'not known');
  return (
    <div className="as-body two">
      <div className="as-main">
        <Panel title={isNew ? `${old.id} becomes ${device.id}` : device.id} note={isNew ? 'A new LRU in its place' : 'The same LRU with other hardware'}>
          <KeyValue rows={[
            ['Permanent ID', <span className="mono">{isNew ? `${old.uid} leaves, ${device.uid} is new` : `${device.uid}, stays`}</span>],
            ['LRU type', `${oldType?.name ?? 'None'} becomes ${type.name}${type.revision ? `, revision ${type.revision}` : ''}${draft.typeId === NEW_TYPE ? ', a new type' : ''}`],
            ['Reads its inputs', was === now ? hz(now) : `${hz(was)} becomes ${hz(now)}`],
            [isNew ? 'Taken over' : 'Kept', [plural(v.messages.length, 'message'), plural(v.mappings.length, 'software mapping'), plural(v.discretes.length, 'discrete'), plural(v.channels.length, 'analog channel'), plural(v.connectors.length, 'connector')].join(', ')],
          ]} />
          {isNew && <p className="as-gap" style={{ fontSize: 13 }}>{old.id} leaves the working copy. Commits and releases that hold it stay as they are, and its ID is not given out again.</p>}
          {v.others.length > 0 && <p className="as-gap" style={{ fontSize: 13 }}>{someOf(v.others)} {v.others.length === 1 ? 'keeps' : 'keep'} the old hardware. {oldType?.name} is not changed.</p>}
        </Panel>
        {r.fit && <InterfacePanel fit={r.fit} device={device.id} />}
        <Panel title="Connections" note={`${r.mappings.filter((m) => m.state === 'mapped').length} of ${r.mappings.length} mapped`}>
          <div className="scroll-x">
            <table className="t" aria-label="Old and new ports" style={{ minWidth: 640 }}>
              <thead><tr><th scope="col">Old port</th><th scope="col">Bus</th><th scope="col">State</th><th scope="col">New port</th></tr></thead>
              <tbody>
                {r.mappings.map(({ connection: c, chosen, options, state }) => {
                  const port = options.find((o) => o.key === chosen)?.port;
                  return (
                    <tr key={c.key}>
                      <th scope="row">{c.end.name}<div className="muted">{c.end.type ? portText(c.end.type) : directionOf(c.end) ?? 'Not defined'}</div></th>
                      <td>{c.bus}</td><td><StateBadge state={state} /></td>
                      <td>{port ? <>{port.id}<div className="muted">{portText(port)}</div></> : <span className="muted">{state === 'left open' ? 'None. Kept for repair' : 'None'}</span>}</td>
                    </tr>
                  );
                })}
                {!r.mappings.length && <tr><td colSpan={4} className="muted">Nothing was wired.</td></tr>}
              </tbody>
            </table>
          </div>
          <p className="as-hint as-gap">Free on the new hardware: {r.free.length ? list(r.free) : 'nothing'}.</p>
        </Panel>
        <Panel title="Message routes"><RouteChanges changes={r.routes} /></Panel>
        <Panel title="Timing" note="Margin to the end-to-end limit, or the delay where there is none">
          {r.delays.length ? (
            <div className="scroll-x">
              <table className="t" aria-label="Timing margins" style={{ minWidth: 640 }}>
                <thead><tr><th scope="col">Signal</th><th scope="col">Message</th><th scope="col">Receiver</th><th scope="col">Now</th><th scope="col">Afterwards</th></tr></thead>
                <tbody>{r.delays.map((x) => <tr key={x.key}><th scope="row">{x.signal}</th><td>{x.message}</td><td>{x.receiver}</td><td>{x.before}</td><td>{x.after}</td></tr>)}</tbody>
              </table>
            </div>
          ) : <p style={{ fontSize: 13 }}>No delay changes.</p>}
        </Panel>
        <Panel title="Generated descriptions and requirements">
          <ul className="as-list">
            <li>{r.headers.length ? `Different code would be generated for ${list(r.headers)}.` : r.headersOf ? `The generated code of its ${plural(r.headersOf, 'bus', 'buses')} stays the same.` : 'No code is generated for its buses.'}</li>
            <Requirements changes={r.requirements} />
            {v.requirements.length > 0 && <li>Linked and not changed: {list(v.requirements)}.</li>}
          </ul>
        </Panel>
        {r.notes.length > 0 && <Panel title="Stays as it is, to be checked"><ul className="as-list">{r.notes.map((n) => <li key={n}>{n}</li>)}</ul></Panel>}
        <FindingsPanel review={r} accepted={accepted} onAccept={onAccept} onStep={onStep} />
      </div>
      <aside className="as-side" aria-label="About the change">
        <EditsPanel of={r} />
        <OneEdit />
      </aside>
    </div>
  );
}

/** Generated requirements, by ID. Long lists are folded. */
export function Requirements({ changes: c }: { changes: RequirementChanges }) {
  const parts = ([['added', c.added], ['removed', c.removed], ['changed in wording', c.changed]] as const).filter(([, ids]) => ids.length);
  return (
    <>
      {parts.map(([what, ids]) => <li key={what}><details><summary>{plural(ids.length, 'generated requirement')} {what}</summary><span className="mono">{ids.join(', ')}</span></details></li>)}
      <li>{parts.length ? `${plural(c.same, 'generated requirement')} of its signals ${c.same === 1 ? 'stays' : 'stay'} the same.` : 'No generated requirement changes.'}</li>
    </>
  );
}
