import { useMemo, type ReactNode } from 'react';
import { sameDesignText } from '../../../core/baselines';
import { filesOf, unsavedEdits, workingRevisions, type ReleaseDraft, type ReleaseReview } from '../../lib/prepareRelease';
import { MANIFEST, packageFolder, type ReleaseFile } from '../../../core/releaseFiles';
import { list, plural } from '../../../core/routing';
import { chooseExportFolder, type ExportFolder } from '../../lib/saveFile';
import type { Project } from '../../../core/model/types';
import type { FileKind } from '../../../core/releasePolicy';
import { policyName } from '../../lib/releasePolicy';
import { DEFAULT_CODEC } from '../../../core/codec/cCodec';
import { ChipGroup, KeyValue, Panel } from '../ui';
import '../narrowRows.css';
import { CodecChoices } from '../WireCodecs';
import { UntilChecked } from '../UntilChecked';
import { UnsavedAccepted } from '../governed/UnsavedAccepted';
import { AT_ONCE } from '../governed/Release';
import { AUDIT_KEPT, missingRoles } from '../../../core/governed';
import type { Governed } from '../../../core/model/governed';

/** How files are made that were not written with the release. */
export const LATER = <>any time later from the baseline, with <code>icd-workbench export</code></>;

interface Props {
  base: Project;
  /** The same with the accepted warnings that the release will hold. */
  recorded?: Project;
  draft: ReleaseDraft;
  edit: (change: (d: ReleaseDraft) => ReleaseDraft) => void;
  review: ReleaseReview;
  files?: ReleaseFile[];
  by: string;
  saved: Project;
  folder?: ExportFolder;
  /** In a plain browser there is no folder to choose. */
  preview: boolean;
  governed?: Governed;
  onFolder: (folder: ExportFolder) => void;
}

export function ConfirmStep({ base, recorded = base, draft, edit, review, files, by, saved, folder, preview, governed, onFolder }: Props) {
  const b = review.baseline;
  const missing = governed ? missingRoles(governed) : [];
  const unsaved = useMemo(() => unsavedEdits(base, saved), [base, saved]);
  const working = useMemo(() => workingRevisions(base), [base]);
  const unchanged = useMemo(() => sameDesignText(recorded), [recorded]);
  const others = unsaved.items.length + unsaved.other.length;
  if (!b || !files) return <div className="as-body"><Panel title="Nothing can be released yet"><p>What stands in the way is listed above. The files are shown here once it is settled.</p></Panel></div>;
  const v = b.validation!;
  const { off, required, options } = filesOf(b, draft);
  const wanted = files.filter((f) => !off.includes(f.key));
  const needs = (...kinds: FileKind[]) => kinds.some((k) => required.includes(k));
  const anyCodec = needs('c-codecs', 'python-codecs', 'wireshark');
  const asks = <span className="as-hint"> The release policy asks for it.</span>;
  const toggle = (key: string, on: boolean) => edit((d) => ({ ...d, off: on ? d.off.filter((k) => k !== key) : [...d.off, key] }));
  const below = packageFolder(b);
  return (
    <div className="as-body">
      <div className="as-main">
        <Panel title={`Baseline ${b.label}`} note={governed ? 'Frozen once it is released' : 'Frozen for good once it is saved'}>
          {unchanged && <p className="callout warn" role="status" style={{ marginBottom: 12 }}>{unchanged}</p>}
          <KeyValue rows={[
            ['Baseline', <span className="mono" style={{ overflowWrap: 'anywhere' }}>{b.id}</span>], ['Revision', <span className="mono">{b.revision}</span>], ['Checksum', <span className="mono" style={{ overflowWrap: 'anywhere' }}>{b.checksum}</span>],
            ['Released by', by], ['Checks', `${v.errors} errors, ${plural(v.warnings, 'open warning')}, ${v.accepted ?? 0} accepted, ${v.unassessed ?? 0} not assessed`],
            ['Approvals', governed ? (missing.length ? <span className="error">Missing, blocks the release: {list(missing)}</span> : `Given: ${list(governed.rules.required)}`) : b.approvals?.missing.length ? <span className="warn">Will be released without {list(b.approvals.missing)}</span> : b.approvals?.given.length ? `Given: ${list(b.approvals.given.map((a) => a.role))}` : 'None asked for'],
            ...(b.policy ? [['Release policy', policyName({ preset: b.policy.effective.preset, number: b.policy.number })] as [string, ReactNode]] : []),
            ...(working.length ? [['Working revisions', <span className="warn">{plural(working.length, 'revision')} in use {working.length === 1 ? 'is' : 'are'} not released. The baseline keeps an exact copy</span>] as [string, ReactNode]] : []),
            ['Earlier baselines', base.baselines.length ? `${list(base.baselines.map((x) => x.label))} ${base.baselines.length === 1 ? 'stays' : 'stay'} as released` : undefined],
          ]} />
          {governed && <UnsavedAccepted project={base} saved={saved} />}
        </Panel>

        <Panel title="Files" note={`${wanted.length} of ${files.length} selected`}>
          {required.length > 0 && <p style={{ fontSize: 13, marginBottom: 12 }}>The release policy asks that the release can give some of these files, and they are ticked. The release does not wait for them to be written: untick what you do not need now. The package counts as complete only with all of them. You can write them {LATER}.</p>}
          <div style={{ marginBottom: 12 }}><div className="as-hint" style={{ marginBottom: 6 }}>Values in the headers</div><ChipGroup label="Values in the headers" options={[{ value: 'values' as const, label: 'Engineering values' }, { value: 'raw' as const, label: 'Raw counts' }]} value={draft.mode} onChange={(mode) => edit((d) => ({ ...d, mode }))} /></div>
          <div className="row" style={{ marginBottom: 12, gap: '12px 28px', alignItems: 'flex-end' }}>
            <label className="as-check"><input type="checkbox" checked={!!options.codecs} onChange={(e) => { const on = e.target.checked; edit(({ noCodecs: _, ...d }) => ({ ...d, codecs: on && !anyCodec ? DEFAULT_CODEC : undefined, ...(on || !anyCodec ? {} : { noCodecs: true }) })); }} /><span>Wire codecs in C, for CAN, CAN FD and ARINC 429{anyCodec && asks}</span></label>
            {options.codecs && <CodecChoices value={options.codecs} words onChange={(codecs) => edit((d) => ({ ...d, codecs: { ...options.codecs!, ...d.codecs, ...codecs } }))} />}
            {options.codecs && ([['python', 'Also in Python', 'python-codecs'], ['wireshark', 'Also Wireshark dissectors, for CAN and CAN FD', 'wireshark']] as const).map(([key, says, kind]) => (
              <label key={key} className="as-check"><input type="checkbox" checked={!!options.codecs?.[key]} onChange={(e) => { const on = e.target.checked; edit((d) => ({ ...d, codecs: { ...options.codecs!, ...d.codecs, [key]: on } })); }} /><span>{says}{needs(kind) && asks}</span></label>
            ))}
            <label className="as-check"><input type="checkbox" checked={!!options.simulink} onChange={(e) => { const simulink = e.target.checked || (needs('simulink') ? false : undefined); edit((d) => ({ ...d, simulink })); }} /><span>MATLAB files for Simulink, one for each bus and each LRU{needs('simulink') && asks}</span></label>
            <label className="as-check"><input type="checkbox" checked={!!options.simulation} onChange={(e) => { const simulation = e.target.checked || (needs('simulation') ? false : undefined); edit((d) => ({ ...d, simulation })); }} /><span>Files for simulation, SIL and HIL: the whole system and each LRU{needs('simulation') && asks}</span></label>
          </div>
          <div className="nr">
            <table className="t" role="table" aria-label="Files to make">
              <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader" style={{ width: '34%' }}>File</th><th scope="col" role="columnheader">Name</th><th scope="col" role="columnheader" style={{ width: '32%' }}>What happens</th></tr></thead>
              <tbody role="rowgroup">
                {files.map((f) => {
                  const on = !off.includes(f.key);
                  return (
                    <tr role="row" key={f.key}>
                      <th scope="row" role="rowheader"><label className="as-check"><input type="checkbox" checked={on} onChange={(e) => toggle(f.key, e.target.checked)} /><span>{f.title}</span></label>{needs(f.kind) && <div className="as-hint">The release policy asks for it.</div>}</th>
                      <td role="cell" className="mono" style={{ overflowWrap: 'anywhere' }}>{f.path}</td>
                      <td role="cell">{!on ? <span className="muted">Left out</span> : f.skip ? <span className="warn">Will be skipped. {f.skip}</span> : 'Will be written'}</td>
                    </tr>
                  );
                })}
                {wanted.length > 0 && <tr role="row"><th scope="row" role="rowheader">List of the files</th><td role="cell" className="mono">{MANIFEST}</td><td role="cell">Written last, with the checksum of each file</td></tr>}
              </tbody>
            </table>
          </div>
          {governed && wanted.length > 0 && <p className="as-hint as-gap">The list of the files also gets the last number of the audit history. {AUDIT_KEPT}</p>}
          {wanted.some((f) => f.skip) && <p className="callout warn as-gap">A header, codec or MATLAB file is only written when it is ready for integration. With a skipped file the package does not count as complete. Leave the file out, or mend the design first.</p>}
        </Panel>

        <Panel title="Where the files go">
          {preview ? <p style={{ fontSize: 13 }}>Your browser downloads each file to its own place for downloads. The extension can write them to one folder.</p> : (
            <div className="row">
              <UntilChecked><button type="button" className="btn" aria-describedby="release-folder" onClick={() => void chooseExportFolder().then((f) => f && onFolder(f))}>{folder ? 'Choose another folder' : 'Choose a folder'}</button></UntilChecked>
              <span id="release-folder" className={folder ? 'mono' : undefined} role="status" style={{ overflowWrap: 'anywhere', fontSize: 13 }}>{folder ? `${folder.path}/${below}/` : <span className="muted">{wanted.length ? 'You can also choose it after the release' : 'Not needed without files'}</span>}</span>
            </div>
          )}
          {!preview && <p className="as-hint as-gap">A file that is there already with other content is never replaced.</p>}
        </Panel>

        <Panel title="What happens when you confirm">
          <ol className="as-list">
            <li>Revision {b.revision} is frozen as {b.label}.</li>
            <li>{governed ? AT_ONCE : `The project is saved${others ? ', together with the unsaved edits listed in step 1' : ''}. From then on the release cannot be taken back.`}</li>
            <li>{wanted.length && !preview && !folder ? 'After that you can choose a folder for the files. Without one, no file is written.' : wanted.length ? 'The files are made from the stored baseline, one after the other. If one fails, you can try it again from the same baseline.' : 'No files are made.'}</li>
          </ol>
        </Panel>
      </div>
    </div>
  );
}
