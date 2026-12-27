import { useEffect, useMemo, useRef } from 'react';
import { releaseIn } from '../../lib/prepareRelease';
import { releaseGuide, writeFiles } from '../../lib/prepareReleaseSession';
import { MANIFEST, outcomeOf, packageFolder, releaseFiles, type FileResult } from '../../../core/releaseFiles';
import { chooseExportFolder } from '../../lib/saveFile';
import { AUDIT_KEPT } from '../../../core/governed';
import { useProject } from '../../model/store';
import { leave } from '../guided/Guided';
import type { AnyGuide } from '../../lib/guided/session';
import { KeyValue, Panel } from '../ui';
import { UntilChecked } from '../UntilChecked';

const SAID: Record<FileResult['state'], [text: string, tone: string]> = { written: ['Written', 'ok'], handed: ['Handed to the browser', 'warn'], skipped: ['Skipped', 'warn'], failed: ['Failed', 'error'] };

/** After confirming. The release is stored, and the files are made from what was stored. */
export function Done() {
  const { saved, source, inquire } = useProject();
  const s = releaseGuide.use()!;
  const { draft, results, filesTo: folder, writing, audit } = s;
  const b = releaseIn(saved, draft)!;
  const files = useMemo(() => releaseFiles(b, draft.mode, { codecs: draft.codecs, simulink: draft.simulink, simulation: draft.simulation }), [b, draft.mode, draft.codecs, draft.simulink, draft.simulation]);
  const wanted = files.some((f) => !draft.off.includes(f.key));
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => { head.current?.focus({ preventScroll: true }); }, []);

  const write = () => void writeFiles(b, source.governed && (() => inquire({ about: 'mark', release: { label: b.label, checksum: b.checksum } })));
  // Once by itself. What fails is tried again only when that is asked for.
  useEffect(() => { if (wanted && !results && !writing) write(); }, [b, wanted, results, writing]);

  const outcome = results && !writing ? outcomeOf(files, draft.off, results) : undefined;
  const elsewhere = async () => {
    const next = await chooseExportFolder();
    if (!next) return;
    // Another folder has none of the files yet. Without results they are all written again.
    releaseGuide.patch({ filesTo: next, results: undefined, audit: undefined });
  };
  const rows = [...files.map((f) => ({ key: f.key, title: f.title, path: f.path, off: draft.off.includes(f.key) })), { key: MANIFEST, title: 'List of the files', path: MANIFEST, off: false }];
  return (
    <>
      <div className="page-head"><div>
        <h1 ref={head} tabIndex={-1}>{b.label} is released</h1>
        <p className="lede">{source.governed ? 'A release cannot be withdrawn. A later release takes its place.' : 'It is saved and cannot be changed any more.'}</p>
      </div></div>
      <Panel title={`Baseline ${b.label}`}>
        <KeyValue rows={[['Baseline', <span className="mono" style={{ overflowWrap: 'anywhere' }}>{b.id}</span>], ['Revision', <span className="mono">{b.revision}</span>], ['Checksum', <span className="mono" style={{ overflowWrap: 'anywhere' }}>{b.checksum}</span>]]} />
      </Panel>
      {!wanted ? <p>No files were selected.</p> : (
        <Panel title="Files" note={folder && <span className="mono" style={{ overflowWrap: 'anywhere' }}>{folder.path}/{packageFolder(b)}/</span>}>
          <p role={outcome?.tone === 'error' ? 'alert' : 'status'} className={`callout ${outcome?.tone ?? ''}`} style={{ marginBottom: 12 }}>{outcome?.text ?? 'Writing the files…'}</p>
          <div className="scroll-x">
            <table className="t" aria-label="Results" style={{ minWidth: 620 }}>
              <thead><tr><th scope="col" style={{ width: '26%' }}>File</th><th scope="col">Name</th><th scope="col" style={{ width: '40%' }}>Result</th></tr></thead>
              <tbody>
                {rows.map((f) => {
                  const r = results?.[f.key];
                  const [text, tone] = f.off ? ['Left out', 'muted'] : r ? SAID[r.state] : ['Not made yet', 'muted'];
                  return <tr key={f.key}><th scope="row">{f.title}</th><td className="mono" style={{ overflowWrap: 'anywhere' }}>{f.path}</td><td><span className={tone}>{text}</span>{r && 'why' in r && !f.off && <div>{r.why}</div>}</td></tr>;
                })}
              </tbody>
            </table>
          </div>
          {outcome && audit && results?.[MANIFEST] && 'sum' in results[MANIFEST] && ('missing' in audit
            ? <p className="callout warn as-gap">The number of the audit history is missing in the list of the files, which says so. {audit.missing} {audit.detail} Export the audit history on the page Protection, and keep that file with these.</p>
            : <p className="as-hint as-gap">The list of the files holds the number of the audit history: event {audit.number}. {AUDIT_KEPT}</p>)}
          {outcome && outcome.failed > 0 && (
            <div className="row as-gap">
              <UntilChecked><button type="button" className="btn primary" onClick={write}>Try the failed files again</button></UntilChecked>
              {folder && <UntilChecked><button type="button" className="btn" onClick={() => void elsewhere()}>Write all to another folder</button></UntilChecked>}
              <span className="as-hint">Both use {b.label} as it was released, whatever has been edited since.</span>
            </div>
          )}
        </Panel>
      )}
      <div className="row"><button type="button" className="btn" disabled={writing} onClick={() => leave(releaseGuide as unknown as AnyGuide)}>Close</button></div>
    </>
  );
}
