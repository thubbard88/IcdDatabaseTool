import { useState, type FormEvent } from 'react';
import { setRequirementSettings } from '../../../../core/blocks/requirements';
import type { BlockSettings } from '../../../../core/model/types';
import type { RequirementRead } from '../../../../core/requirementsList/report';
import { pagesOf } from '../../../lib/pages';
import { useProject } from '../../../model/store';
import { Paged } from '../../Paged';
import { Editing } from '../../readOnly/Editing';
import { useUnapplied } from '../../Unapplied';
import { Panel } from '../../ui';
import { useRequirementEdit } from './useRequirementEdit';

/** The boxes of the form: one entry for each line. */
interface Fields { files: string; by: 'id' | 'file'; high: string; low: string; blocks: string }

const fieldsOf = (s: BlockSettings | undefined): Fields => ({
  files: (s?.requirementFiles ?? []).join('\n'),
  by: s?.requirementLevels?.by ?? 'id',
  high: (s?.requirementLevels?.high ?? []).join('\n'),
  low: (s?.requirementLevels?.low ?? []).join('\n'),
  blocks: (s?.requirementBlocks ?? []).join('\n'),
});

/** Which requirement files are read and how, and what came of reading them. */
export function RequirementSettings({ read }: { read: RequirementRead | undefined }) {
  const { project } = useProject();
  const { act, said } = useRequirementEdit();
  const stored = fieldsOf(project.blockSettings);
  const [typed, setTyped] = useState<Fields>();
  const now = typed ?? stored;
  const changed = !!typed && JSON.stringify(typed) !== JSON.stringify(stored);
  useUnapplied('requirement-files', 'Requirement files', changed, () => setTyped(undefined));
  const put = (change: Partial<Fields>) => setTyped({ ...now, ...change });

  const apply = (e: FormEvent) => {
    e.preventDefault();
    if (!changed) return;
    const lines = (text: string) => text.split('\n');
    const done = act((p) => setRequirementSettings(p, {
      requirementFiles: lines(now.files), requirementBlocks: lines(now.blocks), requirementLevels: { by: now.by, high: lines(now.high), low: lines(now.low) },
    }), 'Applied.');
    if (done) setTyped(undefined);
  };

  const box = (field: 'files' | 'high' | 'low' | 'blocks', label: string, help: string, example: string) => (
    <label className="field">
      <span>{label}</span>
      <textarea rows={3} spellCheck={false} placeholder={example} value={now[field]} onChange={(e) => put({ [field]: e.target.value })} />
      <span>{help}</span>
    </label>
  );

  return (
    <Panel title="Requirement files" note="The files stay the source. Nothing of them is saved in the project.">
      <form className="stack" aria-label="Requirement files" noValidate onSubmit={apply}>
        <Editing>
          {box('files', 'Files to read, one on each line', 'CSV or StrictDoc files, folders, or patterns with *. For now they have to be inside the project folder: nothing outside it is read.', 'requirements/*.sdoc')}
          <label className="field">
            <span>The level of a requirement follows from</span>
            <select value={now.by} onChange={(e) => put({ by: e.target.value as Fields['by'] })}>
              <option value="id">the start of its ID</option>
              <option value="file">the file or folder it is in</option>
            </select>
          </label>
          {box('high', 'High level, one entry on each line', now.by === 'id' ? 'An entry is the start of an ID. * has no meaning in it.' : 'An entry is a file or a folder.', now.by === 'id' ? 'HLR-' : 'requirements/high')}
          {box('low', 'Low level, one entry on each line', 'The longest entry that fits wins. A level that a file says itself counts before these.', now.by === 'id' ? 'LLR-' : 'requirements/low')}
          {box('blocks', 'More StrictDoc blocks that are requirements, one on each line', 'Beside REQUIREMENT. Without [ ].', 'LOW_LEVEL')}
          <div className="row">
            <button type="submit" className="btn primary" aria-disabled={!changed} title={changed ? undefined : 'Nothing is changed.'}>Apply</button>
            {changed && <button type="button" className="btn" onClick={() => setTyped(undefined)}>Discard</button>}
          </div>
        </Editing>
      </form>
      {said}
      {read && <Reading read={read} />}
    </Panel>
  );
}

function Reading({ read }: { read: RequirementRead }) {
  const [page, setPage] = useState(0);
  const pages = pagesOf([read.problems.length]);
  const now = Math.min(page, pages.length - 1);
  const count = read.problems.reduce((n, x) => n + (x.more ?? 1), 0);
  return (
    <>
      <h3>What was read</h3>
      <p>
        {read.files.length} {read.files.length === 1 ? 'file was' : 'files were'} read
        {read.list && `, with ${read.list.requirements.length} requirements${read.list.retired ? ` and ${read.list.retired} retired ones left out` : ''}`}.
        {read.incomplete && ' Not all that the setting names was read.'}
      </p>
      {read.missing && <p className="warn">{read.missing}</p>}
      {count > 0 && (
        <>
          <p className="warn">{count} {count === 1 ? 'problem' : 'problems'}:</p>
          <Paged what="problems" pages={pages} page={now} onPage={setPage}>
            <ul aria-label="Problems of the requirement files">
              {pages[now].flatMap((s) => read.problems.slice(s.from, s.to)).map((x, i) => (
                <li key={i}>{x.file && <span className="mono">{x.file}{x.line > 0 && `, line ${x.line}`}: </span>}{x.text}</li>
              ))}
            </ul>
          </Paged>
        </>
      )}
    </>
  );
}
