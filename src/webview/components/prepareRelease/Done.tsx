import { useEffect, useMemo, useRef } from 'react';
import { checkedText } from '../../../core/baselines';
import { filesOf, notWritten, releaseIn } from '../../lib/prepareRelease';
import { releaseGuide, writeFiles } from '../../lib/prepareReleaseSession';
import { MANIFEST, outcomeOf, packageFolder, type FileResult } from '../../../core/releaseFiles';
import { chooseExportFolder } from '../../lib/saveFile';
import { AUDIT_KEPT, serverSays } from '../../../core/governed';
import { useProject } from '../../model/store';
import { leave } from '../guided/Guided';
import type { AnyGuide } from '../../lib/guided/session';
import { list } from '../../../core/routing';
import { KeyValue, Panel } from '../ui';
import { LATER } from './ConfirmStep';
import '../narrowRows.css';
import { policyName } from '../../lib/releasePolicy';
import { UntilChecked } from '../UntilChecked';

const SAID: Record<FileResult['state'], [text: string, tone: string]> = { written: ['Written', 'ok'], handed: ['Handed to the browser', 'warn'], skipped: ['Skipped', 'warn'], failed: ['Failed', 'error'] };

/** After confirming. The release is stored, and the files are made from what was stored. */
export function Done() {
  const { saved, source, inquire } = useProject();
  const s = releaseGuide.use()!;
  const { draft, results, filesTo: folder, writing, audit } = s;
  const b = releaseIn(saved, draft)!;
  const { files, off } = useMemo(() => filesOf(b, draft), [b, draft]);
  const wanted = files.some((f) => !off.includes(f.key));
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => { head.current?.focus({ preventScroll: true }); }, []);

  const write = () => void writeFiles(b, source.governed && (() => inquire({ about: 'mark', release: { label: b.label, checksum: b.checksum } })));
  // In a plain browser there is no folder: each file is a download.
  const nowhere = !source.preview && !folder;
  // Once by itself. What fails is tried again only when that is asked for.
  useEffect(() => { if (wanted && !nowhere && !results && !writing) write(); }, [b, wanted, nowhere, results, writing]);
  const lacking = useMemo(() => (writing ? [] : notWritten(b, draft, (key) => { const r = results?.[key]; return !!r && 'sum' in r; })), [b, draft, results, writing]);

  const outcome = results && !writing ? outcomeOf(files, off, results, lacking.length > 0) : undefined;
  const elsewhere = async () => {
    const next = await chooseExportFolder();
    if (!next) return;
    // Another folder has none of the files yet. Without results they are all written again.
    releaseGuide.patch({ filesTo: next, results: undefined, audit: undefined });
    // The button is gone.
    head.current?.focus({ preventScroll: true });
  };
  const rows = [...files.map((f) => ({ key: f.key, title: f.title, path: f.path, off: off.includes(f.key) })), { key: MANIFEST, title: 'List of the files', path: MANIFEST, off: false }];
  return (
    <>
      <div className="page-head"><div>
        <h1 ref={head} tabIndex={-1}>{b.label} is released</h1>
        <p className="lede">{source.governed ? 'A release cannot be withdrawn. A later release takes its place.' : 'It is saved and cannot be changed any more.'}</p>
      </div></div>
      <Panel title={`Baseline ${b.label}`}>
        <KeyValue rows={[['Baseline', <span className="mono" style={{ overflowWrap: 'anywhere' }}>{b.id}</span>], ['Revision', <span className="mono">{b.revision}</span>], ['Checksum', <span className="mono" style={{ overflowWrap: 'anywhere' }}>{b.checksum}</span>], ...(b.policy ? [['Release policy', policyName({ preset: b.policy.effective.preset, number: b.policy.number })] as [string, string]] : []), ...(b.policy || source.governed ? [['Checks', checkedText(b, source.governed && serverSays(source.governed, b))] as [string, string]] : [])]} />
      </Panel>
      {lacking.length > 0 && !nowhere && !outcome?.failed && <p className="callout" role="status">Not written, although the release policy asks for {lacking.length === 1 ? 'it' : 'them'}: {list(lacking)}. You can write {lacking.length === 1 ? 'it' : 'them'} {LATER}.</p>}
      {!wanted ? <p>No files were selected.</p> : nowhere ? (
        <Panel title="Files" note="None written yet">
          <p>Choose a folder to write them now. You can also write them {LATER}.</p>
          <div className="row as-gap"><UntilChecked><button type="button" className="btn primary" onClick={() => void elsewhere()}>Choose a folder</button></UntilChecked></div>
        </Panel>
      ) : (
        <Panel title="Files" note={folder && <span className="mono" style={{ overflowWrap: 'anywhere' }}>{folder.path}/{packageFolder(b)}/</span>}>
          <p role={outcome?.tone === 'error' ? 'alert' : 'status'} className={`callout ${outcome?.tone ?? ''}`} style={{ marginBottom: 12 }}>{outcome?.text ?? 'Writing the files…'}</p>
          <div className="nr">
            <table className="t" role="table" aria-label="Results">
              <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader" style={{ width: '26%' }}>File</th><th scope="col" role="columnheader">Name</th><th scope="col" role="columnheader" style={{ width: '40%' }}>Result</th></tr></thead>
              <tbody role="rowgroup">
                {rows.map((f) => {
                  const r = results?.[f.key];
                  const [text, tone] = f.off ? ['Left out', 'muted'] : r ? SAID[r.state] : ['Not made yet', 'muted'];
                  return <tr role="row" key={f.key}><th scope="row" role="rowheader">{f.title}</th><td role="cell" className="mono" style={{ overflowWrap: 'anywhere' }}>{f.path}</td><td role="cell"><span className={tone}>{text}</span>{r && 'why' in r && !f.off && <div>{r.why}</div>}</td></tr>;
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
