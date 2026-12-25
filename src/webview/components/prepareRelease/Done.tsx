import { useEffect, useMemo, useRef } from 'react';
import { releaseIn } from '../../lib/prepareRelease';
import { releaseGuide, writeFiles } from '../../lib/prepareReleaseSession';
import { MANIFEST, outcomeOf, packageFolder, releaseFiles, type FileResult } from '../../lib/releaseFiles';
import { navigate } from '../../lib/router';
import { chooseExportFolder } from '../../lib/saveFile';
import { useProject } from '../../model/store';
import { leave } from '../guided/Guided';
import type { AnyGuide } from '../../lib/guided/session';
import { KeyValue, Panel } from '../ui';
import { UntilChecked } from '../UntilChecked';

const SAID: Record<FileResult['state'], [text: string, tone: string]> = { written: ['Written', 'ok'], handed: ['Handed to the browser', 'warn'], skipped: ['Skipped', 'warn'], failed: ['Failed', 'error'] };

/** After confirming: the release is stored first, and only then are files made, from what was stored. */
export function Done() {
  const { project, saved, dirty, save, saving, failed, blocked } = useProject();
  const s = releaseGuide.use()!;
  const { draft, results, filesTo: folder, writing, saveAsked } = s;
  const stored = releaseIn(saved, draft);
  const b = stored ?? releaseIn(project, draft)!;
  const files = useMemo(() => releaseFiles(b, draft.mode, { codecs: draft.codecs, simulink: draft.simulink, simulation: draft.simulation }), [b, draft.mode, draft.codecs, draft.simulink, draft.simulation]);
  const wanted = files.some((f) => !draft.off.includes(f.key));
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => { head.current?.focus({ preventScroll: true }); }, []);

  useEffect(() => {
    if (stored || saveAsked || !dirty || saving || blocked) return;
    releaseGuide.patch({ saveAsked: true });
    save();
  }, [stored, saveAsked, dirty, saving, blocked, save]);
  // Once by itself. What fails is tried again only when that is asked for.
  useEffect(() => { if (stored && wanted && !results && !writing) void writeFiles(stored); }, [stored, wanted, results, writing]);

  const outcome = results && !writing ? outcomeOf(files, draft.off, results) : undefined;
  const elsewhere = async () => {
    const next = await chooseExportFolder();
    if (!next) return;
    // Another folder has none of the files yet. Without results they are all written again.
    releaseGuide.patch({ filesTo: next, results: undefined });
  };
  const rows = [...files.map((f) => ({ key: f.key, title: f.title, path: f.path, off: draft.off.includes(f.key) })), { key: MANIFEST, title: 'List of the files', path: MANIFEST, off: false }];
  return (
    <>
      <div className="page-head"><div>
        <h1 ref={head} tabIndex={-1}>{stored ? `${b.label} is released` : `${b.label} is not stored yet`}</h1>
        <p className="lede">{stored ? 'It is saved and cannot be changed any more.' : 'No file is made before it is.'}</p>
      </div></div>
      {!stored && (
        <div className={`callout ${saving ? '' : 'warn'}`} role="status">
          <p>{saving ? 'Saving…' : blocked ? 'Someone else saved other values in the meantime. Settle that in the bar at the top, then save.' : failed ? `It could not be saved. ${failed}` : 'It is in the working copy only.'}</p>
          {!saving && <div className="row" style={{ marginTop: 8 }}>
            <button type="button" className="btn primary" disabled={blocked} onClick={save}>Save again</button>
            <button type="button" className="btn" onClick={() => navigate('baselines')}>Open Baselines to withdraw it</button>
          </div>}
        </div>
      )}
      <Panel title={`Baseline ${b.label}`}>
        <KeyValue rows={[['Baseline', <span className="mono" style={{ overflowWrap: 'anywhere' }}>{b.id}</span>], ['Revision', <span className="mono">{b.revision}</span>], ['Checksum', <span className="mono" style={{ overflowWrap: 'anywhere' }}>{b.checksum}</span>]]} />
      </Panel>
      {!wanted ? <p>No files were selected.</p> : (
        <Panel title="Files" note={folder && <span className="mono" style={{ overflowWrap: 'anywhere' }}>{folder.path}/{packageFolder(b)}/</span>}>
          <p role={outcome?.tone === 'error' ? 'alert' : 'status'} className={`callout ${outcome?.tone ?? ''}`} style={{ marginBottom: 12 }}>{outcome?.text ?? (writing ? 'Writing the files…' : 'Waiting for the release to be saved.')}</p>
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
          {stored && outcome && outcome.failed > 0 && (
            <div className="row as-gap">
              <UntilChecked><button type="button" className="btn primary" onClick={() => void writeFiles(stored)}>Try the failed files again</button></UntilChecked>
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
