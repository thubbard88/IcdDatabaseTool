import { useId, useRef, useState, type FormEvent } from 'react';
import { setRequirementSettings } from '../../../../core/blocks/requirements';
import type { BlockSettings } from '../../../../core/model/types';
import { patternParts } from '../../../../core/requirementsList/pattern';
import type { RequirementRead } from '../../../../core/requirementsList/report';
import { pagesOf } from '../../../lib/pages';
import { useProject } from '../../../model/store';
import { Paged } from '../../Paged';
import { Editing } from '../../readOnly/Editing';
import { differs, useUnapplied } from '../../Unapplied';
import { Panel } from '../../ui';
import { useRequirementEdit } from './useRequirementEdit';

/** The boxes of the form: one entry for each line. */
interface Fields { files: string; by: 'id' | 'file'; high: string; low: string; blocks: string; retired: string }

const fieldsOf = (s: BlockSettings | undefined): Fields => ({
  files: (s?.requirementFiles ?? []).join('\n'),
  by: s?.requirementLevels?.by ?? 'id',
  high: (s?.requirementLevels?.high ?? []).join('\n'),
  low: (s?.requirementLevels?.low ?? []).join('\n'),
  blocks: (s?.requirementBlocks ?? []).join('\n'),
  retired: (s?.retiredStatuses ?? []).join('\n'),
});

const linesOf = (text: string) => text.split('\n').map((x) => x.trim()).filter(Boolean);
/** So many refused entries are said at the field. */
const REFUSED = 5;

/** Which requirement files are read and how, and what came of reading them. */
export function RequirementSettings({ read }: { read: RequirementRead | undefined }) {
  const { project, opening } = useProject();
  const { act, said } = useRequirementEdit();
  const uid = useId();
  const files = useRef<HTMLTextAreaElement>(null);
  const stored = fieldsOf(project.blockSettings);
  // Only the boxes that were typed in, so that Apply leaves what somebody else changed in the others.
  const [form, setForm] = useState<{ of: object; typed: Partial<Fields> }>({ of: opening, typed: {} });
  const typed = form.of === opening ? form.typed : {};
  const now = { ...stored, ...typed };
  const changed = differs(typed, stored);
  const discard = () => setForm({ of: opening, typed: {} });
  useUnapplied('requirement-files', 'Requirement files', changed, discard);
  const put = (change: Partial<Fields>) => setForm({ of: opening, typed: { ...typed, ...change } });

  const refused = linesOf(now.files).flatMap((entry) => { const parts = patternParts(entry); return typeof parts === 'string' ? [{ entry, why: parts }] : []; });
  const apply = (e: FormEvent) => {
    e.preventDefault();
    if (!changed) return;
    // One that is stored already holds nothing else back.
    if (refused.some((x) => !project.blockSettings?.requirementFiles?.includes(x.entry))) { files.current?.focus(); return; }
    const done = act((p) => {
      const all = { ...fieldsOf(p.blockSettings), ...typed };
      return setRequirementSettings(p, {
        requirementFiles: linesOf(all.files), requirementBlocks: linesOf(all.blocks), requirementLevels: { by: all.by, high: linesOf(all.high), low: linesOf(all.low) },
        retiredStatuses: linesOf(all.retired),
      });
    }, 'Applied.');
    if (done) discard();
  };

  const box = (field: 'files' | 'high' | 'low' | 'blocks' | 'retired', label: string, help: string, example: string, wrong: string[] = []) => (
    <div className="field">
      <span><label htmlFor={`${uid}-${field}`}>{label}</label></span>
      <textarea
        id={`${uid}-${field}`} ref={field === 'files' ? files : undefined} rows={3} spellCheck={false} placeholder={example} value={now[field]} onChange={(e) => put({ [field]: e.target.value })}
        style={wrong.length ? { borderColor: 'var(--error)' } : undefined} aria-invalid={wrong.length > 0} aria-describedby={`${wrong.length ? `${uid}-${field}-wrong ` : ''}${uid}-${field}-help`}
      />
      {wrong.length > 0 && (
        <span id={`${uid}-${field}-wrong`} className="error">
          {wrong.slice(0, REFUSED).map((x, i) => <span key={i} style={{ display: 'block' }}>{x}</span>)}
          {wrong.length > REFUSED && <span style={{ display: 'block' }}>And {wrong.length - REFUSED} more.</span>}
        </span>
      )}
      <span id={`${uid}-${field}-help`}>{help}</span>
    </div>
  );

  return (
    <Panel title="Requirement files" note="The files stay the source. Nothing of them is saved in the project.">
      <form className="stack" aria-label="Requirement files" noValidate onSubmit={apply}>
        <Editing>
          {box('files', 'Files to read, one on each line', 'CSV or StrictDoc files, folders, or patterns with *. For now they have to be inside the project folder: nothing outside it is read.', 'requirements/*.sdoc', refused.map((x) => x.why))}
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
          {box('retired', 'Statuses of a retired requirement, one on each line', 'A requirement with one of these statuses is left out, and counted. Upper and lower case do not matter.', 'Deleted')}
          <div className="row">
            <button type="submit" className="btn primary" aria-disabled={!changed} title={changed ? undefined : 'Nothing is changed.'}>Apply</button>
            {changed && <button type="button" className="btn" onClick={discard}>Discard</button>}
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
