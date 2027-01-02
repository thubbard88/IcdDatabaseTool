import { unedited } from '../lib/savedAs';
import { BindingEffect } from '../components/bindings/BindingEffect';
import { Go } from '../lib/router';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import type { ScreenProps } from '../App';
import { executionChanges } from '../../core/blocks/merged';
import { keptToShow } from '../../core/stored/records';
import { DESIGN_KEYS } from '../../core/stored/validate';
import { ImpactPanel } from '../components/ImpactPanel';
import { LostCoverage } from '../components/review/LostCoverage';
import { Paged } from '../components/Paged';
import { ReplacedAttention } from '../components/ReplacedAttention';
import { NameField, useYourName } from '../components/YourName';
import { Columns, Page, PageHead, Panel } from '../components/ui';
import {
  commitChanges, countRows, coupled, designAt, discardChanges, groupChanges, historyOf, markedItems, kindLabel, nextRevision, shownId, showValue,
  type ChangedItem, type ChangedRow, type Coupling,
} from '../../core/changes';
import { eachNamed, kindOf, linesOf, namesFrom, type Line } from '../../core/changeLines';
import type { NameOf } from '../../core/fieldWords';
import { idsOf, ITEM_TONE, joinReplaced, kindOfItem } from '../../core/replacedSignals';
import { comparedOf, pendingOf } from '../../core/shared';
import { designBefore, findRevision, identityOf, labelOf, latestLabel } from '../../core/commits';
import { changeId, same } from '../../core/diff';
import { pagesOf, pageWith, type Slice } from '../lib/pages';
import { cleanName, latest, moment, nameProblem, NOT_RECORDED, standingsIn, standingText } from '../../core/people';
import { markOf, standingSaid } from '../../core/governed';
import { RecordedWith } from '../components/governed/RecordedWith';
import { list, plural } from '../../core/routing';
import { renameNote } from '../../core/rename';
import { useView } from '../lib/useView';
import { useProject } from '../model/store';
import type { Project, Revision } from '../../core/model/types';
import { useUnapplied } from '../components/Unapplied';
import { UntilChecked } from '../components/UntilChecked';
import { Editing, useReadOnly } from '../components/readOnly/Editing';

export { nextRevision };

const heading = { fontSize: 11, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '.06em', marginBottom: 6 } as const;
const when = (iso: string | undefined) => (iso ? moment(iso) : 'date not recorded');

export function Changes({ param }: ScreenProps) {
  const readOnly = useReadOnly();
  const { project, saved, update, settle, saving, review, setReview, source } = useProject();
  const { governed } = source;
  const account = governed?.account;
  // Typing the message makes a new project on every key. What was reviewed did not change, so it is not worked out again.
  const reviewed = useMemo(() => project, [project.committed, project.history, ...DESIGN_KEYS.map((k) => project[k])]);
  const items = pendingOf(reviewed);
  // Kept in the project as it is typed. It is not part of the design, so it is never a pending change itself.
  const message = project.commitDraft;
  const setMessage = (commitDraft: string) => update((p) => (p.commitDraft === commitDraft ? p : { ...p, commitDraft }));
  const you = useYourName();
  const [request, setRequest] = useState('');
  useUnapplied('commit', 'Change request', request.trim() !== '');
  const [wrong, setError] = useState('');
  const [asked, setAsking] = useState<{ how: 'commit' | 'discard'; coupling: Coupling; of: typeof project }>();
  // What has to go together was worked out for these changes. After another edit, or Undo, it may be something else.
  const asking = asked && unedited(asked.of, reviewed) ? asked : undefined;
  // It goes with a word, or a press of Commit would seem to have done something.
  const overtaken = asked && !asking ? `${asked.how === 'commit' ? 'Nothing was committed.' : 'Nothing was discarded.'} The project changed while the question was open. Look at it as it is, and try again.` : '';
  const error = wrong || overtaken;
  const [said, setNotice] = useState<{ text: string; after?: string; committed?: boolean }>();
  // What was said about one commit is not about the next.
  const last = project.history[0]?.id;
  const notice = said && said.after === last ? said.text : '';

  const ids = useMemo(() => [...new Set(items.flatMap((i) => i.changes.map(changeId)))], [items]);
  const unchecked = useMemo(() => new Set(review.unchecked), [review.unchecked]);
  const selected = useMemo(() => ids.filter((id) => !unchecked.has(id)), [ids, unchecked]);
  const ticked = useMemo(() => new Set(selected), [selected]);
  /** Values as they are shown, of which every stored change is ticked. */
  const rowsWith = (all: ReadonlySet<string>) => items.reduce((n, i) => n + i.rows.filter((r) => r.ids.every((id) => all.has(id))).length, 0);
  const count = useMemo(() => rowsWith(ticked), [items, ticked]);
  const total = useMemo(() => countRows(items), [items]);
  const chosen = items.filter((i) => i.changes.some((c) => !unchecked.has(changeId(c))));
  const find = (key: string | undefined) => items.find((i) => i.key === key || (key && (i.id === key || i.label === key || i.name === key || i.replacedBy === key || i.changes.some((c) => c.path.slice(0, 2).join('/') === key))));
  const current = find(review.view) ?? find(param) ?? items[0];
  // The impact is worked out again for each new list, so typing a commit message must not make one.
  const shown = useMemo(() => (current ? [current] : []), [current]);
  const baseRev = latestLabel(project.history);
  const nameOf = useMemo(() => namesFrom(reviewed.committed, reviewed), [reviewed]);
  const [stored, setStored] = useState(false);

  // Whose saved work is waiting here.
  const standings = useMemo(() => { const of = standingsIn(reviewed, saved); return new Map(items.map((i) => [i.key, latest(i.changes.map((c) => of(c.path.slice(0, 2))))])); }, [items, reviewed, saved]);
  const others = [...new Set(chosen.flatMap((i) => standings.get(i.key)?.mark?.by ?? []))].filter((by) => by !== cleanName(you.name));

  const include = (some: string[], on: boolean) => {
    const those = new Set(some);
    setReview({ ...review, unchecked: on ? review.unchecked.filter((id) => !those.has(id)) : [...new Set([...review.unchecked, ...some])] });
    setAsking(undefined);
  };

  const done = (text: string, after = last, committed = false) => {
    setNotice({ text, after, committed });
    setError('');
    setAsking(undefined);
    setReview({ unchecked: review.unchecked.filter((id) => !ticked.has(id)) });
  };
  const commit = (all: string[]) => {
    const info = { message, author: account ?? cleanName(you.name), request, date: new Date().toISOString() };
    // Before it is saved, or the editor asks for the name.
    if (!account) you.remember();
    settle({
      act: 'commit', seen: project, change: (p) => commitChanges(p, all, info),
      done: (how) => {
        if (!how.ok) return setError(how.why);
        setRequest('');
        const [made] = how.project.history;
        done(`Committed ${plural(rowsWith(new Set(all)), 'change')} as ${made.rev}, and saved.`, made.id, true);
      },
    });
  };
  const discard = (all: string[]) => {
    update((p) => discardChanges(p, all));
    done(`Discarded ${plural(rowsWith(new Set(all)), 'change')}.`);
  };
  const ask = (how: 'commit' | 'discard') => {
    if (how === 'commit') {
      if (!message.trim()) { messageBox.current?.focus(); return setError('Enter a change message before committing.'); }
      const problem = !account && (you.name.trim() ? nameProblem(you.name) : 'Enter who is committing.');
      if (problem) { author.current?.querySelector('input')?.focus(); return setError(problem); }
    }
    setError('');
    const coupling = coupled(project, selected, how);
    if (how === 'commit' && !coupling.extra.length) commit(selected);
    else setAsking({ how, coupling, of: reviewed });
  };
  // The focus goes to what opened or to what was done, as the button that had it is off or gone.
  const [line, wayOut, messageBox, author] = [useRef<HTMLDivElement>(null), useRef<HTMLButtonElement>(null), useRef<HTMLTextAreaElement>(null), useRef<HTMLDivElement>(null)];
  const [commitButton, discardButton] = [useRef<HTMLButtonElement>(null), useRef<HTMLButtonElement>(null)];
  useEffect(() => { if (asked) wayOut.current?.focus(); }, [asked]);
  useEffect(() => { if (said) line.current?.focus(); }, [said]);
  const [left, setLeft] = useState<'commit' | 'discard'>();
  useEffect(() => { if (left) { (left === 'commit' ? commitButton : discardButton).current?.focus(); setLeft(undefined); } }, [left]);
  const keep = () => { setLeft(asked?.how); setAsking(undefined); };
  const also = asking ? items.filter((i) => i.changes.some((c) => asking.coupling.extra.includes(changeId(c)))) : [];

  const whole = total > 1 && asking && rowsWith(new Set([...selected, ...asking.coupling.extra])) === total;
  /** Asked right below the button that was pressed. */
  const question = asking && !readOnly && (
    <div className="callout warn" role="alertdialog" aria-label={`Confirm ${asking.how}`} onKeyDown={(e) => { if (e.key === 'Escape') keep(); }}>
      {also.length > 0 && (
        <>
          <p>{asking.how === 'commit' ? 'These have to be committed as well' : 'These have to be discarded as well'}, or the {asking.how === 'commit' ? 'committed' : 'remaining'} design would be broken:</p>
          <ul style={{ margin: '6px 0' }}>{also.map((i) => <li key={i.key}>{kindLabel(i.collection)} {i.name}</li>)}</ul>
          <p className="secondary" style={{ fontSize: 13 }}>{asking.coupling.reasons.slice(0, 4).join(' ')}</p>
        </>
      )}
      <p>{asking.how === 'commit' ? `Commit ${plural(rowsWith(new Set([...selected, ...asking.coupling.extra])), 'change')}?` : `Put ${whole ? 'all ' : ''}${plural(rowsWith(new Set([...selected, ...asking.coupling.extra])), 'change')} back to what was last committed? Undo brings them back until you save.`}</p>
      {asking.how === 'discard' && <BindingEffect before={project} after={discardChanges(project, [...selected, ...asking.coupling.extra])} />}
      <div className="row" style={{ marginTop: 8 }}>
        <UntilChecked><button type="button" className={asking.how === 'commit' ? 'btn primary' : 'btn danger'} disabled={saving} onClick={() => (asking.how === 'commit' ? commit : discard)([...selected, ...asking.coupling.extra])}>
          {asking.how === 'commit' ? 'Commit together' : 'Confirm discard'}
        </button></UntilChecked>
        <button ref={wayOut} type="button" className="btn" onClick={keep}>Keep as they are</button>
      </div>
    </div>
  );

  // A list of one page needs no search. In a longer one the browser finds only what is on the page.
  const long = pagesOf([items.length]).length > 1;
  const [looking, setLooking] = useView('changes/search', '');
  const words = useDeferredValue(long ? looking : '').toLowerCase().split(/\s+/).filter(Boolean);
  const found = words.length ? items.filter((i) => { const text = `${i.name} ${kindOfItem(i)} ${i.replacedBy ?? ''} ${kindLabel(i.collection)} ${i.label} ${standingText(standings.get(i.key)!)}`.toLowerCase(); return words.every((w) => text.includes(w)); }) : items;
  const pages = pagesOf([found.length]);
  // The page that was turned to, until another item is reviewed or the list is another one.
  const [turned, setTurned] = useView<{ of?: string; page: number }>('changes/page', { page: 0 });
  const of = `${words.join(' ')}|${current?.key}`;
  const page = Math.min(pages.length - 1, turned.of === of ? turned.page : current && found.includes(current) ? pageWith(pages, 0, found.indexOf(current)) : 0);
  const [slice] = pages[page];

  const n = items.length;
  return (
    <Page>
      <PageHead
        title={n ? `Review ${n} changed ${n === 1 ? 'item' : 'items'}${total === n ? '' : `, with ${plural(total, 'change')}`}` : 'No pending changes'}
        lede="Everything that differs from the last commit, worked out from the data. Every commit needs a message and records exactly what it changed."
      />
      <div ref={line} tabIndex={-1} role="status" aria-live="polite" className="muted" style={{ minHeight: notice ? undefined : 0 }}>{notice}{notice && said?.committed && <> <Go to="baselines">Baselines</Go></>}</div>
      <Columns
        aside={
          <section className="panel" style={{ padding: 8 }}>
            {n === 0 && <div className="muted" style={{ padding: '10px 12px' }}>{baseRev || project.baselines.length ? <>Nothing pending. Your working copy matches {baseRev ?? 'the last commit'}.</> : 'Nothing pending, and nothing committed yet.'}</div>}
            {long && (
              <label className="field" style={{ padding: '6px 0 10px' }}>
                <span>Find a changed item</span>
                <input type="search" value={looking} placeholder="Name, ID, kind or who saved it" onChange={(e) => setLooking(e.target.value)} />
              </label>
            )}
            {found.length === 0 && n > 0 && <p className="muted" style={{ padding: '4px 12px' }}>No changed item matches. All {n} are still there.</p>}
            <Paged searched what="changed items" pages={pages} page={page} onPage={(x) => setTurned({ of, page: x })}>
            <div role="group" aria-label="Changed items">
              {found.slice(slice.from, slice.to).map((item) => {
                const mine = item.changes.map(changeId);
                const on = mine.filter((id) => ticked.has(id)).length;
                const isCur = item === current;
                return (
                  <div key={item.key} style={{ display: 'flex', gap: 8, padding: '10px 12px', borderRadius: 4, background: isCur ? 'var(--selected)' : undefined }}>
                    <input type="checkbox" checked={on === mine.length} ref={(el) => { if (el) el.indeterminate = on > 0 && on < mine.length; }}
                      onChange={() => include(mine, on < mine.length)} aria-label={`Include ${kindLabel(item.collection)} ${item.name}`} />
                    <button type="button" onClick={() => setReview({ ...review, view: item.key })} aria-pressed={isCur} className="change-pick">
                      <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <span style={{ fontWeight: 500 }}>{item.name}</span>
                        <span className={'mono ' + ITEM_TONE[kindOfItem(item)]}>{kindOfItem(item)}</span>
                      </span>
                      <span className="muted" style={{ display: 'block', marginTop: 2, fontSize: 12 }}>{kindLabel(item.collection)}{shownId(item) && <> <span className="mono">{idsOf(item)}</span></>}</span>
                      <span className="muted" style={{ display: 'block', marginTop: 2, fontSize: 12 }}>{standingSaid(governed, standings.get(item.key)!)}</span>
                    </button>
                  </div>
                );
              })}
            </div>
            </Paged>
            {current && (
              <div className="stack" style={{ gap: 10, padding: '10px 12px', borderTop: '1px solid var(--line)' }}>
                <div><Editing><button ref={discardButton} type="button" className="btn" disabled={!selected.length || !!asking} onClick={() => ask('discard')}>Discard selected</button></Editing></div>
                {asking?.how === 'discard' && question}
              </div>
            )}
          </section>
        }
        main={
          <div className="stack" style={{ gap: 24 }}>
            {current ? (
              <>
                <Panel title={current.replacedBy ? `${current.name} replaced: ${current.label} by ${current.replacedBy}` : `${current.name} · what changed`} note={`${baseRev ?? 'Last commit'} → working copy`} actions={<StoredButton on={stored} set={setStored} />}>
                  {renameNote(current.changes) && <p className="callout warn" style={{ marginBottom: 12 }}>{renameNote(current.changes)}</p>}
                  <ChangeTable rows={current.rows} original={current.stored} stored={stored} nameOf={nameOf} before={baseRev ?? 'Last commit'} after="Working copy" selected={ticked} onInclude={include} />
                  {current.replacedBy && <ReplacedAttention project={reviewed} id={current.id} />}
                </Panel>
                <ImpactPanel key={current.key} project={reviewed} items={shown} title={`Impact of ${current.name}`} />
                <LostCoverage before={reviewed.committed} since={baseRev ?? 'the last commit'} project={reviewed} />
                <HowItRuns project={reviewed} since={baseRev ?? 'the last commit'} />
              </>
            ) : (
              <Panel title="Nothing to review">
                <div className="muted">There are no pending changes. Edits you make elsewhere appear here for review before they are committed.</div>
              </Panel>
            )}
            {current && (
              <Panel title="Commit">
                <div className="stack" style={{ gap: 14 }}>
                  <label className="field">
                    <span>Change message, required: what changed and why</span>
                    <textarea ref={messageBox} rows={3} readOnly={!!readOnly} title={readOnly} value={message} aria-invalid={!!error} aria-describedby={error ? 'commit-error' : undefined}
                      onChange={(e) => { setMessage(e.target.value); setError(''); if (overtaken) setAsking(undefined); }} />
                  </label>
                  <p className="muted" style={{ fontSize: 13 }}>What you type is kept when you save. It does not count as a change to the design.</p>
                  {error && <div id="commit-error" role="alert" className="error">{error}</div>}
                  <div ref={author} className="row" style={{ gap: 14, alignItems: 'flex-end' }}>
                    {account ? <RecordedWith account={account} /> : <NameField label="Author, required" you={you} style={{ flex: '1 1 160px' }} onEdit={() => setError('')} />}
                    <label className="field" style={{ flex: '1 1 160px' }}>
                      <span>Change request, if there is one</span>
                      <input className="mono" readOnly={!!readOnly} title={readOnly} value={request} onChange={(e) => setRequest(e.target.value)} />
                    </label>
                    {!readOnly && <UntilChecked><button type="button" className="btn primary" ref={commitButton} disabled={!selected.length || !!asking || saving} aria-describedby="commit-lasts" onClick={() => ask('commit')}>Commit {plural(count, 'change')}</button></UntilChecked>}
                  </div>
                  <div className="muted" style={{ fontSize: 13 }}>{count === total ? total === 1 ? 'The one change is selected.' : `All ${total} changes selected.` : `${count} of ${total} changes selected.`}{others.length > 0 && ` Includes changes last saved by ${list(others)}.`}</div>
                  {readOnly && <p className="warn" style={{ fontSize: 13 }}>Nothing can be committed or discarded here. {readOnly}</p>}
                  {!readOnly && <p id="commit-lasts" className="muted" style={{ fontSize: 13 }}>Commit saves the project at once, with every unsaved edit in it. It cannot be undone.</p>}
                  {asking?.how === 'commit' && question}
                </div>
              </Panel>
            )}
            <History />
          </div>
        }
      />
    </Page>
  );
}

/** The names and values of the files, for whoever has to find them there. */
const StoredButton = ({ on, set }: { on: boolean; set: (on: boolean) => void }) => <button type="button" className="btn" aria-pressed={on} onClick={() => set(!on)}>Show as stored</button>;
const asStored = (r: ChangedRow): Line => ({ key: r.key, label: r.field, kind: kindOf(r), ...(r.before === undefined ? {} : { before: showValue(r.before) }), ...(r.after === undefined ? {} : { after: showValue(r.after) }), ids: r.ids, span: 1, about: r.field });

function ChangeTable({ rows: told, original = told, stored, nameOf, before, after, selected, onInclude }: { rows: ChangedRow[]; original?: ChangedRow[]; stored: boolean; nameOf?: NameOf; before: string; after: string; selected?: ReadonlySet<string>; onInclude?: (ids: string[], on: boolean) => void }) {
  const rows = stored ? original : told;
  const lines = useMemo(() => rows.flatMap((r) => (stored ? [asStored(r)] : linesOf(r, nameOf))), [rows, stored, nameOf]);
  const value = (v: string | undefined) => (v === undefined ? <span className="muted">(none)</span> : <div className={stored ? 'mono' : undefined} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 260, overflow: 'auto' }}>{v}</div>);
  // One that came or went as a whole has nothing on the other side, which is said once.
  const cell = (l: Line, side: 'before' | 'after') => { const none = l.span !== 1 && l[side] === undefined; return none && !l.span ? null : <td rowSpan={none ? l.span : 1}>{value(l[side])}</td>; };
  return (
    <div style={{ overflowX: 'auto' }}>
      <table className="t" style={{ minWidth: 620 }}>
        <thead>
          <tr>
            {onInclude && <th scope="col" style={{ width: 40 }}><span className="sr-only">Include</span></th>}
            <th scope="col" style={{ width: '26%' }}>Field</th><th scope="col" style={{ width: '16%' }}>Kind</th><th scope="col">{before}</th><th scope="col">{after}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.key}>
              {onInclude && l.span && <td rowSpan={l.span}><input type="checkbox" checked={l.ids.every((id) => selected!.has(id))} onChange={(e) => onInclude(l.ids, e.target.checked)} aria-label={`Include ${l.about}`} /></td>}
              <th scope="row" className={stored ? 'mono' : undefined}>{l.label}</th>
              {l.span && <td rowSpan={l.span}>{l.kind}</td>}
              {cell(l, 'before')}
              {cell(l, 'after')}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const WORKING = 'working';
/** Items named above the commits found. */
const MARKED_SHOWN = 8;
const refOf = (r: Revision | undefined) => (r ? identityOf(r) : WORKING);

/** Past commits, found by item, and any two versions side by side. */
function History() {
  const { project, saved, source } = useProject();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string>();
  const [from, setFrom] = useState(() => refOf(project.history[1] ?? project.history[0]));
  const [to, setTo] = useState(() => refOf(project.history[0]));
  const [comparing, setComparing] = useState(false);
  const shown = historyOf(project, query);
  const marked = useMemo(() => markedItems(project, saved, query), [project, saved, query]);
  const at = (ref: string) => (ref === WORKING ? project : designAt(project, ref));
  const label = (r: Revision) => labelOf(project.history, r);
  const title = (ref: string) => {
    if (ref === WORKING) return 'Working copy';
    const r: Revision | undefined = project.history[findRevision(project.history, ref)];
    return r ? label(r) : 'That revision';
  };
  const [a, b] = comparing ? [at(from), at(to)] : [undefined, undefined];
  const options = (caption: string, value: string, set: (v: string) => void) => (
    <label className="field">
      <span>{caption}</span>
      <select value={value} onChange={(e) => set(e.target.value)}>
        <option value={WORKING}>Working copy</option>
        {project.history.map((h) => <option key={identityOf(h)} value={identityOf(h)}>{label(h)}</option>)}
      </select>
    </label>
  );
  return (
    <>
      <Panel title="History">
        <label className="field" style={{ maxWidth: 320, marginBottom: 12 }}>
          <span>Find commits that touched an item, by name or ID</span>
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        {!source.governed && <p className="muted" style={{ fontSize: 13, marginBottom: 8 }}>Names are recorded as given. Anyone who can edit the files can change them, so they are not proof of identity.</p>}
        {marked.length > 0 && (
          <ul aria-label="Last saved" className="muted" style={{ margin: '0 0 12px', paddingLeft: 18, fontSize: 13 }}>
            {marked.slice(0, MARKED_SHOWN).map((m) => <li key={m.key}>{kindLabel(m.collection)} {m.name}: {standingSaid(source.governed, m.standing)}</li>)}
            {marked.length > MARKED_SHOWN && <li>And {marked.length - MARKED_SHOWN} more. Search for a longer name or an ID.</li>}
          </ul>
        )}
        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {shown.map((h) => (
            <li key={identityOf(h)} style={{ padding: '8px 0', borderTop: '1px solid var(--line)' }}>
              <button type="button" className="btn" aria-expanded={open === identityOf(h)} onClick={() => setOpen(open === identityOf(h) ? undefined : identityOf(h))} style={{ marginRight: 10 }}><span className="mono">{label(h)}</span></button>
              <span>{h.message.split('\n')[0]}</span>
              <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>{h.author || NOT_RECORDED}{source.governed && h.author ? ` ${markOf(source.governed, 'commits', project.history.indexOf(h))}` : ''} · {when(h.date)}{h.request ? ` · ${h.request}` : ''}</div>
              {open === identityOf(h) && <RevisionDetail revision={h} />}
            </li>
          ))}
        </ul>
        {!shown.length && <p className="muted">{project.history.length ? `No recorded commit touched ${query.trim()}.` : 'No commits yet.'}</p>}
        {query.trim() && project.history.some((h) => !h.changes) && <p className="muted" style={{ fontSize: 13, marginTop: 8 }}>Some older commits did not record what they changed, so they cannot be searched.</p>}
      </Panel>
      {project.history.length > 0 && <Panel title="Compare versions">
        <div className="row" style={{ alignItems: 'flex-end' }}>
          {options('From', from, setFrom)}
          {options('To', to, setTo)}
          <button type="button" className="btn" aria-pressed={comparing} onClick={() => setComparing(!comparing)}>{comparing ? 'Hide comparison' : 'Compare'}</button>
        </div>
        {comparing && (!a || !b
          ? <p className="warn" style={{ marginTop: 12 }}>{title(!a ? from : to)} cannot be rebuilt: a later commit did not record what it changed.</p>
          : <ItemList items={comparedOf(a, b)} nameOf={namesFrom(a, b)} before={title(from)} after={title(to)} />)}
      </Panel>}
    </>
  );
}

function RevisionDetail({ revision: h }: { revision: Revision }) {
  const { project } = useProject();
  // Said of the versions on both sides of it. Where those cannot be worked out, as it was recorded.
  const [items, nameOf] = useMemo((): [ChangedItem[], NameOf?] => {
    if (!h.changes) return [[]];
    const [was, is] = [designBefore(keptToShow(project), findRevision(project.history, identityOf(h))), designAt(project, identityOf(h))];
    return was && is ? [joinReplaced(groupChanges(was, is, h.changes, project, h.format ?? 1), was, is), namesFrom(was, is)] : [groupChanges(project.committed, project, h.changes, project, 0), namesFrom(project.committed, project)];
  }, [project, h]);
  return (
    <div style={{ marginTop: 10 }}>
      <p style={{ whiteSpace: 'pre-wrap', marginBottom: 10 }}>{h.message}</p>
      {h.changes?.length === 0 ? <p className="muted">The stored version already held everything this commit changed when the two were combined.</p>
        : h.changes ? <ItemList items={items} nameOf={nameOf} before="Before" after={labelOf(project.history, h)} /> : <p className="muted">What this commit changed was not recorded.</p>}
    </div>
  );
}

function ItemList({ items: given, nameOf, before, after }: { items: ChangedItem[]; nameOf?: NameOf; before: string; after: string }) {
  const items = eachNamed(given);
  const [stored, setStored] = useState(false);
  // The items are made anew each time this is drawn, so what names them tells whether they are others.
  const of = `${before}|${after}|${items.length}`;
  const [turned, setTurned] = useState({ of, page: 0 });
  if (!items.length) return <p className="muted" style={{ marginTop: 12 }}>No differences.</p>;
  const pages = pagesOf(items.map((i) => i.rows.length));
  const page = turned.of === of ? Math.min(turned.page, pages.length - 1) : 0;
  const part = ({ group, from, to }: Slice) => ({ ...items[group], from, rows: items[group].rows.slice(from, to) });
  return (
    <Paged what="changed values" pages={pages} page={page} onPage={(x) => setTurned({ of, page: x })}>
    <div className="stack" style={{ gap: 16, marginTop: 12 }}>
      <div><StoredButton on={stored} set={setStored} /></div>
      {pages[page].map(part).map((i) => (
        <section key={i.key} aria-label={i.name}>
          <h3 style={heading}>{kindLabel(i.collection)} {i.name}{shownId(i) && <> <span className="mono">{idsOf(i)}</span></>} · {kindOfItem(i)}{i.from > 0 && ', continued'}</h3>
          <ChangeTable rows={i.rows} original={i.stored && (i.from > 0 ? [] : i.stored)} stored={stored} nameOf={nameOf} before={before} after={after} />
        </section>
      ))}
    </div>
    </Paged>
  );
}

/** So many are listed before a person asks for all. */
const RUNS_FIRST = 20;
/** What the pending changes do to the order, the rates and the first values of the software blocks. Nothing where no block or type was changed. */
function HowItRuns({ project, since }: { project: Project; since: string }) {
  const { committed, blocks, blockTypes } = project;
  const touched = committed.blocks !== blocks || committed.blockTypes !== blockTypes;
  const found = useMemo(() => (touched && !(same(committed.blocks, blocks) && same(committed.blockTypes, blockTypes)) ? executionChanges(committed, { blocks, blockTypes }) : undefined), [touched, committed, blocks, blockTypes]);
  const [all, setAll] = useState(false);
  if (!found) return null;
  const listed = all ? found : found.slice(0, RUNS_FIRST);
  return (
    <Panel title="How the program runs" note={`Compared with ${since}`}>
      {!found.length && <p className="muted">The blocks run as before.</p>}
      {found.length > 0 && <ul aria-label="How the program runs" style={{ margin: 0, paddingLeft: 18 }}>{listed.map((x, i) => <li key={i}>{x.text}</li>)}</ul>}
      {listed.length < found.length && <button type="button" className="btn" style={{ marginTop: 10 }} onClick={() => setAll(true)}>Show all {found.length}</button>}
    </Panel>
  );
}
