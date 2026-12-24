import { useState, type ReactNode } from 'react';
import type { ScreenProps } from '../App';
import { Columns, Id, Page, PageHead, Panel } from '../components/ui';
import { errorCount, runChecks } from '../lib/checks';
import { plural } from '../lib/routing';
import { Go } from '../lib/router';
import { useProject } from '../model/store';

const CHANGE_TONE = { Added: 'ok', Retired: 'error', Modified: 'warn' } as const;

interface ExportItem {
  key: string;
  title: string;
  detail: ReactNode;
}

export function Baselines(_: ScreenProps) {
  const { project } = useProject();
  const [requested, setRequested] = useState(false);

  const errors = errorCount(runChecks(project));
  const pending = project.changes.length;
  const blocked = errors > 0 || pending > 0;
  const reasons = [
    errors > 0 ? plural(errors, 'error') : '',
    pending > 0 ? `${plural(pending, 'uncommitted change')}` : '',
  ].filter(Boolean);

  const canBus = project.buses.find((b) => b.protocol === 'CAN');
  const a429Bus = project.buses.find((b) => b.protocol === 'ARINC 429');
  const exports: ExportItem[] = [
    { key: 'icd', title: 'ICD document', detail: 'PDF or Word, all interfaces' },
    ...(canBus ? [{ key: 'dbc', title: `${canBus.name} database`, detail: 'DBC' }] : []),
    { key: 'code', title: 'C or C++ headers', detail: <>Structs for each bus, from the <Go to="code">Code page</Go></> },
    ...(a429Bus ? [{ key: 'a429', title: `${a429Bus.name} labels`, detail: 'CSV' }] : []),
    { key: 'pins', title: 'Pin lists', detail: <>CSV, for the harness team, from <Go to="connectors">Connectors</Go></> },
  ];

  return (
    <Page>
      <PageHead
        title="Baselines and export"
        lede="A baseline is a frozen, approved copy of the whole ICD. Exports always come from one, so every team builds from the same revision."
      >
        <button type="button" className="btn" onClick={() => setRequested(true)} disabled={requested}>
          {requested ? 'Approval requested' : 'Request approval'}
        </button>
        <button type="button" className="btn primary" disabled={blocked} aria-describedby="release-reason">
          Release {project.nextRelease}
        </button>
      </PageHead>

      <Columns
        main={
          <>
            <Panel
              title={`Release ${project.nextRelease}`}
              note={
                blocked ? (
                  <span id="release-reason" className="error">
                    {errors > 0 ? `Blocked by ${plural(errors, 'error')}` : `Blocked by ${reasons.join(' and ')}`}
                    {errors > 0 && pending > 0 ? `, and ${plural(pending, 'uncommitted change')}` : ''}
                  </span>
                ) : (
                  <span id="release-reason" className="ok">Ready to release</span>
                )
              }
            >
              <div style={{ overflowX: 'auto' }}>
                <table className="t" style={{ minWidth: 560 }}>
                  <thead>
                    <tr>
                      <th scope="col" style={{ width: '28%' }}>Step</th>
                      <th scope="col" style={{ width: '22%' }}>State</th>
                      <th scope="col" style={{ width: '50%' }}>Detail</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <th scope="row">Commit changes</th>
                      <td>{pending > 0 ? <span className="warn">{pending} waiting</span> : <span className="ok">None waiting</span>}</td>
                      <td>{pending > 0 ? <Go to="changes">Review {plural(pending, 'change')}</Go> : <Go to="changes">Open changes</Go>}</td>
                    </tr>
                    <tr>
                      <th scope="row">Clear errors</th>
                      <td>{errors > 0 ? <span className="error">{errors} open</span> : <span className="ok">Checks pass</span>}</td>
                      <td><Go to="checks">Open checks</Go></td>
                    </tr>
                    {project.approvals.map((a) => (
                      <tr key={a}>
                        <th scope="row">{a}</th>
                        <td><span className={requested ? 'warn' : 'muted'}>{requested ? 'Requested' : 'Not requested'}</span></td>
                        <td>[APPROVER]</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {blocked && (
                <p className="muted" style={{ margin: '10px 0 0', fontSize: 13 }}>
                  Release {project.nextRelease} is unavailable until {reasons.join(' and ')} {reasons.length > 1 || errors === 0 ? 'are' : 'is'} cleared.
                </p>
              )}
            </Panel>

            <Panel title={`Compare · ${project.baseline} to working copy`}>
              <div style={{ overflowX: 'auto' }}>
                <table className="t" style={{ minWidth: 560 }}>
                  <thead>
                    <tr>
                      <th scope="col" style={{ width: '34%' }}>Item</th>
                      <th scope="col" style={{ width: '18%' }}>Change</th>
                      <th scope="col" style={{ width: '48%' }}>What it means</th>
                    </tr>
                  </thead>
                  <tbody>
                    {project.compare.map((r) => (
                      <tr key={r.id}>
                        <th scope="row">
                          <div>{r.name}</div>
                          <div><Id>{r.id}</Id></div>
                        </th>
                        <td><span className={CHANGE_TONE[r.change]}>{r.change}</span></td>
                        <td>{r.meaning}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          </>
        }
        aside={
          <>
            <Panel title="Baselines">
              <dl className="kv">
                <div>
                  <dt>Working copy</dt>
                  <dd>{pending > 0 ? <span className="warn">{plural(pending, 'uncommitted change')}</span> : 'No uncommitted changes'}</dd>
                </div>
                {project.baselines.map((b) => (
                  <div key={b.label}>
                    <dt>{b.label}</dt>
                    <dd>
                      <span className={b.state === 'Released' ? 'ok' : undefined}>{b.state}, {b.date ?? '[DATE]'}</span>
                    </dd>
                  </div>
                ))}
              </dl>
            </Panel>

            <Panel title={`Export from ${project.baseline}`}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
                {exports.map((e) => (
                  <div key={e.key} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                    <div>
                      <div style={{ fontWeight: 500 }}>{e.title}</div>
                      <div className="muted">{e.detail}</div>
                    </div>
                    <button type="button" className="btn" style={{ flex: 'none' }} aria-label={`Export ${e.title}`}>Export</button>
                  </div>
                ))}
              </div>
            </Panel>
          </>
        }
      />
    </Page>
  );
}
