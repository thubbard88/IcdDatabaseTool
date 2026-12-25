import type { RefObject } from 'react';
import { list, signalById } from '../../lib/routing';
import { givenSource, lostVariables, messageText, sourceOf, type OpenVariable } from '../../lib/sources';
import { Go, type Target } from '../../lib/router';
import { useProject } from '../../model/store';
import type { Message } from '../../model/types';
import { Id, Panel } from '../ui';
import { useArrival } from '../useArrival';
import type { Stands } from './useSaid';
import { Editing } from '../readOnly/Editing';

/**
 * The variables of flight software, and their old simulation names, that no row of the grid shows: the source they are
 * for is gone, or the LRU no longer gets their signal (lib/sources.ts lostVariables). Next to Set aside, which is the
 * same for signal bindings.
 */

const FIELDS = ['variable', 'type', 'requirement', 'simulation'] as const;

/** `fallback` takes the focus once the last one is dealt with, and the section with it. */
export function LostVariables({ device, target, onSaid, fallback }: { device: string; target?: Target; onSaid: (text: string, stands?: Stands) => void; fallback: RefObject<HTMLElement | null> }) {
  const at = useArrival<HTMLElement>(target, target?.show === 'lost');
  const { project, update } = useProject();
  const lost = lostVariables(project, device);
  if (!lost.length) return null;

  const signal = (x: OpenVariable) => signalById(project, x.mapping.signalId)?.name ?? x.mapping.signalId;
  const called = (x: OpenVariable) => x.mapping.variable || `${signal(x)}, without a variable name`;
  const sourceName = (m: Message) => sourceOf(project, m.id) ?? messageText(project, m);
  /** `of` are the mappings that were changed: the message goes when they are back. */
  const say = (text: string, of: OpenVariable[]) => {
    onSaid(text, (p) => of.every((x) => !p.mappings.includes(x.mapping)));
    // The button that was pressed is gone.
    requestAnimationFrame(() => (at.current ?? fallback.current)?.focus());
  };
  const clear = (of: OpenVariable[]) => {
    update((p) => ({ ...p, mappings: p.mappings.filter((m) => !of.some((x) => x.mapping === m)) }));
    say(`${list(of.map(called))} cleared. Undo takes it back.`, of);
  };
  const give = (x: OpenVariable, m: Message) => {
    update((p) => givenSource(p, device, [x], m.id));
    say(`${called(x)} is from ${sourceName(m)}. Undo takes it back.`, [x]);
  };

  return (
    <Editing>
    <section ref={at} tabIndex={-1} aria-label="Variables without a source">
      <Panel title="Variables without a source" note={`Names of flight software and simulation, in the ICD, whose source is gone or whose signal ${device} no longer gets.`}>
        <div style={{ overflowX: 'auto' }}>
          <table className="t" style={{ minWidth: 720 }}>
            <thead>
              <tr>
                <th scope="col">Signal and what to do</th>
                <th scope="col">Software variable</th>
                <th scope="col">Software type</th>
                <th scope="col">Software requirement</th>
                <th scope="col">Simulation signal</th>
              </tr>
            </thead>
            <tbody>
              {lost.map((x, i) => (
                <tr key={i}>
                  <th scope="row">
                    <div><Go to="signals" param={x.mapping.signalId}>{signal(x)}</Go></div>
                    <Id>{x.mapping.signalId}</Id>
                    {/* Under the name, so that no window is too narrow to show them. */}
                    <div className="row" style={{ marginTop: 6 }}>
                      <button type="button" className="btn" aria-label={`Clear: ${called(x)}`} onClick={() => clear([x])}>Clear</button>
                      {x.sources.map((m) => <button key={m.id} type="button" className="btn" aria-label={`Give to ${sourceName(m)}: ${called(x)}`} onClick={() => give(x, m)}>Give to {sourceName(m)}</button>)}
                    </div>
                    {x.sources.length === 0 && <div className="muted" style={{ fontSize: 12, fontWeight: 400 }}>No source can take it.</div>}
                  </th>
                  {FIELDS.map((f) => <td key={f} className="mono">{x.mapping[f]}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {lost.length > 1 && <div className="row"><button type="button" className="btn" onClick={() => clear(lost)}>Clear all</button></div>}
      </Panel>
    </section>
    </Editing>
  );
}
