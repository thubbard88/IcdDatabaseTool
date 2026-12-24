import { useRef, useState } from 'react';
import type { ScreenProps } from '../App';
import { DiscreteEditor } from '../components/DiscreteEditor';
import { Columns, Id, KeyValue, Page, PageHead, Panel } from '../components/ui';
import { readDiscrete } from '../lib/discretes';
import { addDiscrete, nextDiscreteId, notSet } from '../lib/discreteEdit';
import { list } from '../lib/routing';
import { useProject } from '../model/store';

export function Discretes({ param }: ScreenProps) {
  const { project, update } = useProject();
  const links = project.discreteLinks;
  const [selId, setSelId] = useState<string | undefined>(param);
  const [lastParam, setLastParam] = useState(param);
  if (param !== lastParam) {
    setLastParam(param);
    if (param) setSelId(param);
  }
  // A link to this screen names a discrete, or the bus it is on.
  const link = links.find((l) => l.discretes.some((d) => d.id === selId)) ?? links.find((l) => l.bus === selId) ?? links[0];
  const sel = link?.discretes.find((d) => d.id === selId) ?? link?.discretes[0];
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<{ id: string; missing: string[] }>();
  const addButton = useRef<HTMLButtonElement>(null);
  const close = () => { setAdding(false); addButton.current?.focus(); };
  const news = links.flatMap((l) => l.discretes).find((d) => d.id === added?.id);

  return (
    <Page>
      <PageHead
        title="Discretes and analog"
        lede="Single-wire signals that have no message or frame. Each one is defined by its electrical states, and what the receiver concludes from them."
      >
        <button ref={addButton} type="button" className="btn primary" aria-expanded={adding} onClick={() => setAdding(!adding)}>Add discrete</button>
      </PageHead>
      {adding && (
        <DiscreteEditor
          project={project} onCancel={close}
          onCreate={(form) => {
            const id = nextDiscreteId(project);
            setAdded({ id, missing: notSet(project, form) });
            update((p) => addDiscrete(p, form));
            setSelId(id);
            close();
          }}
        />
      )}
      <p role="status" className={news ? `callout ${added!.missing.length ? 'warn' : ''}` : 'sr-only'}>
        {news && `Added ${news.name} as ${news.id}. ${added!.missing.length ? `Not set: ${list(added!.missing)}.` : 'Nothing is left to set.'}`}
      </p>
      <Columns
        main={
          <>
            {links.map((l) => (
              <Panel key={l.bus} title={`${l.bus} · ${l.from} to ${l.to}`} note={<span className="mono muted">{project.buses.find((b) => b.name === l.bus)?.id}</span>}>
                <div className="scroll-x">
                  <table className="t" style={{ minWidth: 640 }}>
                    <thead>
                      <tr>
                        <th scope="col" style={{ width: '30%' }}>Discrete</th>
                        <th scope="col" style={{ width: '18%' }}>Type</th>
                        <th scope="col" style={{ width: '17%' }}>Active state</th>
                        <th scope="col" style={{ width: '18%' }}>Unpowered source</th>
                        <th scope="col" style={{ width: '17%' }}>Pins</th>
                      </tr>
                    </thead>
                    <tbody>
                      {l.discretes.map((d) => {
                        const on = d.id === sel?.id;
                        return (
                          <tr key={d.id} className={on ? 'selected' : undefined}>
                            <th scope="row">
                              <button
                                type="button"
                                aria-pressed={on}
                                onClick={() => setSelId(d.id)}
                                style={{ background: 'none', border: 0, padding: 0, color: 'inherit', font: 'inherit', fontWeight: 500, textAlign: 'left' }}
                              >
                                {d.name}
                              </button>
                              <div><Id>{d.id}</Id></div>
                              {on && <span className="mono" style={{ color: 'var(--accent)' }}>Selected</span>}
                            </th>
                            <td>{d.type}</td>
                            <td>{d.activeState}</td>
                            <td>{d.unpoweredSource}</td>
                            <td>{d.pins || <span className="warn">Not set</span>}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Panel>
            ))}
            {link && sel && (
              <Panel title={`${sel.name} · what the receiver reads`}>
                <div className="scroll-x">
                  <table className="t" style={{ minWidth: 640 }}>
                    <thead>
                      <tr>
                        <th scope="col" style={{ width: '34%' }}>Condition</th>
                        <th scope="col" style={{ width: '18%' }}>Wire</th>
                        <th scope="col" style={{ width: '20%' }}>{link.to} reads</th>
                        <th scope="col" style={{ width: '28%' }}>Safe?</th>
                      </tr>
                    </thead>
                    <tbody>
                      {readDiscrete(sel, link.from).map((r) => (
                        <tr key={r.condition}>
                          <th scope="row">{r.condition}</th>
                          <td>{r.wire}</td>
                          <td><span className={r.safe ? (r.reads ? 'ok' : 'warn') : 'error'}>{r.label}</span></td>
                          <td>{r.safe ? r.verdict : <span className="error">{r.verdict}</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
            )}
            <Panel title="Analog" actions={<button type="button" className="btn">Add analog signal</button>}>
              <div className="muted" style={{ fontSize: 13, lineHeight: 1.5 }}>
                No analog signals yet. Each one records its span, scale, accuracy, source and load impedance, filter and excitation.
              </div>
            </Panel>
          </>
        }
        aside={
          link && (
            <>
              <Panel title={`Source · ${link.from}`}><KeyValue rows={link.source} /></Panel>
              <Panel title={`Receiver · ${link.to}`}><KeyValue rows={link.receiver} /></Panel>
              <Panel title="Used by">
                <KeyValue rows={[[`${link.from} software`, undefined], [`${link.to} software`, undefined]]} />
              </Panel>
            </>
          )
        }
      />
    </Page>
  );
}
