import { useEffect, useRef, useState, type FormEvent } from 'react';
import { allocateRequirement, handOverRequirement, ownRequirement, removeRequirement } from '../../../../core/blocks/requirements';
import { webAddress } from '../../../../core/requirementLinks';
import type { BlockRequirement, SoftwareBlock } from '../../../../core/model/types';
import type { Level } from '../../../../core/requirementsList/types';
import { blockNames } from '../../../lib/blockRequirements';
import { pagesOf } from '../../../lib/pages';
import { useProject } from '../../../model/store';
import { Paged } from '../../Paged';
import { Editing, useReadOnly } from '../../readOnly/Editing';
import { useUnapplied } from '../../Unapplied';
import { ChooseBlock } from './ChooseBlock';
import { useRequirementEdit } from './useRequirementEdit';

interface Draft { id: string; title: string; url: string }
const BLANK: Draft = { id: '', title: '', url: '' };
/** What was typed and not added, by opening of a project and by block. It is there again when the block is selected again. */
const drafts = new WeakMap<object, Map<string, Draft>>();
const draftsOf = (opening: object) => {
  const held = drafts.get(opening) ?? new Map<string, Draft>();
  drafts.set(opening, held);
  return held;
};

const FIELDS: [keyof Draft, string][] = [['id', 'Requirement ID'], ['title', 'Title (optional)'], ['url', 'Web address (optional)']];

const HEADINGS: Record<Level, string> = { low: 'Low-level requirements that it owns', high: 'High-level requirements allocated to it' };

/** The requirements of one block, to read and to change. Give it the ID of the block as key. */
export function BlockRequirements({ block }: { block: SoftwareBlock }) {
  const { opening } = useProject();
  const { act, said } = useRequirementEdit();
  const readOnly = useReadOnly();
  const held = draftsOf(opening);
  const draft = held.get(block.id);
  const [, draw] = useState({});
  const opener = useRef<HTMLButtonElement>(null);
  const first = useRef<HTMLInputElement>(null);
  const opened = useRef(false);
  useEffect(() => { if (draft && opened.current) first.current?.focus(); opened.current = false; }, [draft]);
  const typed = !!draft && Object.values(draft).some((x) => x.trim() !== '');
  const keep = (next: Draft | undefined) => {
    if (next) held.set(block.id, next); else held.delete(block.id);
    draw({});
  };
  useUnapplied('block-requirement', 'Add a requirement', typed, () => keep(undefined));

  const close = () => { keep(undefined); setTimeout(() => opener.current?.focus()); };
  const add = (level: Level) => {
    if (!draft) return;
    const edit = level === 'low' ? ownRequirement : allocateRequirement;
    const entry: BlockRequirement = { id: draft.id };
    if (draft.title.trim()) entry.title = draft.title;
    if (draft.url.trim()) entry.url = draft.url;
    const done = level === 'low' ? `Block ${block.name} owns ${draft.id.trim()} now.` : `Allocated ${draft.id.trim()} to block ${block.name}.`;
    if (act((p) => edit(p, block.id, entry), done)) keep(undefined);
  };
  const submit = (e: FormEvent) => e.preventDefault();

  return (
    <>
      {(['low', 'high'] as const).map((level) => <Held key={level} block={block} level={level} act={act} />)}
      {said}
      {draft ? (
        <form aria-label={`Add a requirement to ${block.name}`} className="stack" noValidate onSubmit={submit} onKeyDown={(e) => { if (e.key === 'Escape') close(); }}>
          <Editing>
            {FIELDS.map(([field, label], i) => (
              <label key={field} className="field">
                <span>{label}</span>
                <input ref={i ? undefined : first} type="text" autoComplete="off" spellCheck={field === 'title'} value={draft[field]} onChange={(e) => keep({ ...draft, [field]: e.target.value })} />
              </label>
            ))}
            <div className="row">
              <button type="button" className="btn" onClick={() => add('low')}>Add as owned (low level)</button>
              <button type="button" className="btn" onClick={() => add('high')}>Add as allocated (high level)</button>
              <button type="button" className="btn" onClick={close}>Cancel</button>
            </div>
          </Editing>
        </form>
      ) : (
        <div>
          <Editing><button ref={opener} type="button" className="btn" title={readOnly} onClick={() => { opened.current = true; keep(BLANK); }}>Add a requirement</button></Editing>
        </div>
      )}
    </>
  );
}

function Held({ block, level, act }: { block: SoftwareBlock; level: Level; act: ReturnType<typeof useRequirementEdit>['act'] }) {
  const { project } = useProject();
  const [page, setPage] = useState(0);
  const [over, setOver] = useState<string>();
  const list = (level === 'low' ? block.lowLevel : block.highLevel) ?? [];
  const pages = pagesOf([list.length]);
  const now = Math.min(page, pages.length - 1);
  const shown = pages[now].flatMap((s) => list.slice(s.from, s.to));
  return (
    <>
      <h3>{HEADINGS[level]}</h3>
      {list.length === 0 ? <p className="secondary">none</p> : (
        <Paged what={`${level}-level requirements`} pages={pages} page={now} onPage={setPage}>
          <ul aria-label={HEADINGS[level]}>
            {shown.map((r, i) => {
              const url = webAddress(r.url ?? '');
              return (
                <li key={`${i} ${r.id}`}>
                  {url ? <a className="mono" href={url} target="_blank" rel="noopener noreferrer" title={url}>{r.id}</a> : <span className="mono">{r.id}</span>}
                  {r.title && ` · ${r.title}`}
                  {r.url && !url && <span className="warn"> Its address is not a web address, so it cannot be opened: {r.url}</span>}{' '}
                  <Editing>
                    <button type="button" className="msg-btn" aria-label={`Take ${r.id} away from ${block.name}`} onClick={() => act((p) => removeRequirement(p, block.id, level, r.id), `Took ${r.id} away from block ${block.name}.`)}>Take away</button>
                    {level === 'low' && <> <button type="button" className="msg-btn" aria-label={`Hand over ${r.id}`} aria-expanded={over === r.id} onClick={() => setOver(over === r.id ? undefined : r.id)}>Hand over</button></>}
                    {over === r.id && level === 'low' && (
                      <ChooseBlock
                        label={`New owner of ${r.id}`} button="Hand it over" names={blockNames(project)} without={[block.id]}
                        onChoose={(to) => { if (act((p) => handOverRequirement(p, r.id, to), `Block ${blockNames(project).get(to)} owns ${r.id} now.`)) setOver(undefined); }}
                      />
                    )}
                  </Editing>
                </li>
              );
            })}
          </ul>
        </Paged>
      )}
    </>
  );
}
