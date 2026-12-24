import { useState } from 'react';
import type { ScreenProps } from '../App';
import { Columns, Id, KeyValue, Page, PageHead, Panel } from '../components/ui';
import { position } from '../lib/layout';
import { Go } from '../lib/router';
import { useProject } from '../model/store';
import type { Project, Signal } from '../model/types';

const DEFAULT_SELECTION = 'ICD-SIG-0618';
const ENUM_FALLBACK = '[Source Select]';
const OWNER_PLACEHOLDER = '[OWNER]';

const num = (v: number | undefined, unit: string) => (v === undefined ? undefined : `${v} ${unit}`);

/** Where a signal sits on each bus, from the realizations of every message that carries it. */
function realizationsOf(project: Project, signalId: string) {
  const out: { key: string; bus: string; where: string }[] = [];
  for (const r of project.realizations) {
    const message = project.messages.find((m) => m.id === r.messageId);
    if (!message?.signalIds.includes(signalId)) continue;
    const labels = r.frames.filter((f) => f.label && f.signalIds?.includes(signalId)).map((f) => `label ${f.label}`);
    const field = r.layout?.fields.find((f) => f.signalId === signalId);
    const where = labels.length ? labels.join(', ') : field && r.layout ? position(r.layout, field) : 'Carried in the message';
    out.push({ key: r.id, bus: r.bus, where });
  }
  return out;
}

export function Signals({ param }: ScreenProps) {
  const { project } = useProject();
  const [selectedId, setSelectedId] = useState(param ?? DEFAULT_SELECTION);
  const selected = project.signals.find((s) => s.id === selectedId);
  const enumSignal = selected?.enumValues ? selected : project.signals.find((s) => s.name === ENUM_FALLBACK && s.enumValues);

  const usedBy = (s: Signal) => project.messages.filter((m) => m.signalIds.includes(s.id));
  const nameOf = (id: string) => project.signals.find((s) => s.id === id)?.name ?? id;

  return (
    <Page>
      <PageHead
        title="Signal catalogue"
        lede="Every signal, defined once and shared by every message, bus and device that uses it. A specification is fixed; changing it creates a new signal and retires the old one."
      >
        <button type="button" className="btn primary">New signal</button>
      </PageHead>
      <Columns
        main={
          <>
            <Panel title="Signals" note={`${project.signals.length} signals`}>
              <div style={{ overflowX: 'auto' }}>
                <table className="t" style={{ minWidth: 720 }}>
                  <thead>
                    <tr>
                      <th scope="col" style={{ width: '28%' }}>Signal</th>
                      <th scope="col" style={{ width: '9%' }}>Type</th>
                      <th scope="col" style={{ width: '8%' }}>Unit</th>
                      <th scope="col" style={{ width: '20%' }}>Range</th>
                      <th scope="col" style={{ width: '12%' }}>Resolution</th>
                      <th scope="col" style={{ width: '23%' }}>Used by</th>
                    </tr>
                  </thead>
                  <tbody>
                    {project.signals.map((s) => {
                      const isSel = s.id === selectedId;
                      const retired = !!s.retiredBy;
                      const messages = usedBy(s);
                      return (
                        <tr key={s.id} className={isSel ? 'selected' : undefined}>
                          <th scope="row">
                            <button
                              type="button"
                              className={retired ? 'muted' : undefined}
                              style={{ background: 'none', border: 0, padding: 0, color: 'inherit', font: 'inherit', textAlign: 'left' }}
                              aria-pressed={isSel}
                              onClick={() => setSelectedId(s.id)}
                            >
                              {s.name}
                            </button>
                            <div><Id>{s.id}</Id></div>
                            {isSel && <span className="mono" style={{ color: 'var(--accent)' }}>Selected</span>}
                          </th>
                          <td>{s.type}</td>
                          <td>{s.unit}</td>
                          <td>{s.range ?? <span className="warn">Not set</span>}</td>
                          <td>{s.resolution}</td>
                          <td>
                            {retired ? (
                              <span className="warn">Retired, see {s.retiredBy!.replace(/^ICD-SIG-/, '')}</span>
                            ) : (
                              messages.map((m) => m.name).join(', ')
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Panel>
            {enumSignal?.enumValues && (
              <Panel title={`Enum values · ${enumSignal.name}`}>
                <div style={{ overflowX: 'auto' }}>
                  <table className="t" style={{ minWidth: 480 }}>
                    <thead>
                      <tr>
                        <th scope="col" style={{ width: '20%' }}>Raw value</th>
                        <th scope="col" style={{ width: '25%' }}>Name</th>
                        <th scope="col" style={{ width: '55%' }}>Meaning</th>
                      </tr>
                    </thead>
                    <tbody>
                      {enumSignal.enumValues.map((e) => (
                        <tr key={e.value}>
                          <th scope="row"><span className="mono">{e.value}</span></th>
                          <td>{e.reserved ? <span className="muted">{e.name}</span> : e.name}</td>
                          <td>{e.meaning}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
            )}
          </>
        }
        aside={selected ? <SignalAside signal={selected} nameOf={nameOf} /> : <Panel title="No signal selected"><p className="muted">No signal has the ID {selectedId}.</p></Panel>}
      />
    </Page>
  );

  function SignalAside({ signal, nameOf }: { signal: Signal; nameOf: (id: string) => string }) {
    const messages = usedBy(signal);
    const where = realizationsOf(project, signal.id);
    const subscribers = [
      ...new Set(messages.flatMap((m) => Object.entries(project.roles[m.id] ?? {}).filter(([, r]) => r === 'S').map(([d]) => d))),
    ];
    const lineage: { id: string; note: string; current?: boolean }[] = [];
    const prev = signal.replaces ? project.signals.find((s) => s.id === signal.replaces) : undefined;
    const next = signal.retiredBy ? project.signals.find((s) => s.id === signal.retiredBy) : undefined;
    const describe = (s: Signal, state: string) => `${[s.resolution, s.unit].filter(Boolean).join(' ')}${s.resolution || s.unit ? ', ' : ''}${state}`;
    if (prev) lineage.push({ id: prev.id, note: describe(prev, 'retired') });
    lineage.push({ id: signal.id, note: describe(signal, signal.retiredBy ? 'retired' : 'current'), current: !signal.retiredBy });
    if (next) lineage.push({ id: next.id, note: describe(next, 'current'), current: true });

    return (
      <>
        <Panel title={signal.name}>
          <KeyValue
            rows={[
              ['ID', <span className="mono">{signal.id}</span>],
              ['Update rate', signal.onChange ? 'On change' : num(signal.rateHz, 'Hz')],
              ['Max latency', num(signal.latencyMs, 'ms')],
              ['Bandwidth', num(signal.bandwidthHz, 'Hz')],
              ['Owner', signal.owner ?? OWNER_PLACEHOLDER],
            ]}
          />
        </Panel>
        <Panel title="Validity and loss">
          <KeyValue
            rows={[
              ['Valid when', signal.validWhen],
              ['Stale after', signal.staleAfter],
              ['Value on loss', signal.valueOnLoss],
              ['Positive direction', signal.positiveDirection],
            ]}
          />
          <p className="muted" style={{ marginTop: 12, fontSize: 13, lineHeight: 1.5 }}>
            Every receiver uses these rules, so a lost signal is handled the same way in each device.
          </p>
        </Panel>
        <Panel title="Where used">
          <KeyValue
            rows={[
              ...where.map((w): [string, string] => [w.bus, w.where]),
              ...subscribers.map((d): [string, React.ReactNode | undefined] => {
                const mapping = project.mappings.find((m) => m.device === d && m.signalId === signal.id);
                return [`${d} software`, mapping ? <span className="mono">{mapping.variable}</span> : <span className="warn">Not mapped</span>];
              }),
            ]}
          />
          {messages.length > 0 && (
            <p style={{ marginTop: 12, fontSize: 13, lineHeight: 1.5 }}>
              {messages.map((m) => (
                <span key={m.id} style={{ display: 'block' }}>
                  <Go to="messages" param={m.id}>Open {m.name}</Go>
                </span>
              ))}
            </p>
          )}
        </Panel>
        {lineage.length > 1 && (
          <Panel title="Lineage">
            <KeyValue
              rows={lineage.map((l): [string, React.ReactNode] => [
                l.id,
                <span className={l.current ? 'ok' : undefined} title={nameOf(l.id)}>{l.note}</span>,
              ])}
            />
          </Panel>
        )}
      </>
    );
  }
}
