import { SetAsideLine } from './bindings/SetAsideLine';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { latestLabel } from '../../core/commits';
import { conflictId } from '../../core/diff';
import { BlockConflicts, type Choices } from './blocks/compare/Conflicts';
import { isSoftware } from '../../core/blocks/words';
import { UnfitBlocks } from './blocks/compare/Unfit';
import { clashWords, namesFrom } from '../../core/changeLines';
import { plural } from '../../core/routing';
import { WAITS } from '../lib/saveFile';
import { Go } from '../lib/router';
import { PROTECTION } from '../../core/governed';
import { useIntegrationUnsaved } from './IntegrationUnsaved';
import { NotCommitted, NotCommittedLink } from './NotCommitted';
import { Stopped } from './Stopped';
import { useProject } from '../model/store';
import type { Source } from '../model/source';
import './saveBar.css';

const SLOW_SAVE = 20_000;
const SIGNED_IN = 'Commits, approvals, releases and accepted warnings are recorded with this account. Other changes get the name you gave, which nobody checks.';
/** As after opening wrote paths into names: that is worked out again each time, so there is nothing to take back. */
const NOTHING_OF_YOURS = 'You have made no edit that could be discarded. Save keeps what is unsaved.';

/** One of the three actions. It can be reached while it does nothing, so that the reason is read out too. */
function Action({ name, why, tip, onDo, primary, children }: { name: string; why?: string; tip: string; onDo: () => void; primary?: boolean; children?: ReactNode }) {
  const id = useId();
  return (
    <>
      <button type="button" className={'btn' + (primary ? ' primary' : '')} aria-disabled={why ? true : undefined} aria-describedby={id} title={why ?? tip} onClick={() => { if (!why) onDo(); }}>{children ?? name}</button>
      <span id={id} hidden>{why ?? tip}</span>
    </>
  );
}

/** The whole of it. Where there is no room the bar cuts the part around the name, as two folders can end in the same one: Details and the tip have it all. */
function Place({ source: { folder, name, preview } }: { source: Source }) {
  if (preview) return <>Sample data, not saved</>;
  if (!folder) return <strong>No folder selected</strong>;
  // A path ends in the name, a database label starts with it.
  const at = name ? (folder.startsWith(name) ? 0 : folder.lastIndexOf(name)) : -1;
  const rest = (text: string) => text && <span className="savebar-rest">{text}</span>;
  return at < 0 ? <>{rest(folder)}</> : <>{rest(folder.slice(0, at))}<strong>{name}</strong>{rest(folder.slice(at + name!.length))}</>;
}

/** After where the open page is, which `children` say: which project this is, where Save writes, what is unsaved, and Undo, Discard changes and Save for all of it. Shown on every screen. */
export function SaveBar({ children }: { children?: ReactNode }) {
  const { project, dirty, edits, undo, discard, save, chooseFolder, setName, notice, see, source, saving, failed, blocked, conflicts, opening } = useProject();
  const [open, setOpen] = useState(false);
  /** The opening of the project that the question is about. */
  const [asking, setAsking] = useState<object>();
  const id = useId();
  const bar = useRef<HTMLDivElement>(null);
  const given = useRef<Given>(undefined);
  const integration = useIntegrationUnsaved();
  const homeless = !source.preview && !source.folder;
  // So that a save that gets no answer does not stand there without a word. It is not taken to have failed.
  const [long, setLong] = useState(false);
  useEffect(() => {
    if (!saving) { setLong(false); return; }
    const timer = setTimeout(() => setLong(true), SLOW_SAVE);
    return () => clearTimeout(timer);
  }, [saving]);
  // The question goes when what it asked about has: saved, undone, or another project opened.
  const asks = asking === opening && dirty && !saving && (edits > 0 || blocked);
  useEffect(() => { if (asking && !asks) setAsking(undefined); }, [asking, asks]);

  const unsavable = source.readOnly ? source.readOnly : !dirty ? 'There are no unsaved edits.' : source.unchecked ? WAITS : saving ? 'The save is under way.' : blocked ? 'Settle the conflicts first.' : undefined;
  const store = homeless ? chooseFolder : save;

  // Ctrl/Cmd+S saves. Ctrl/Cmd+Z undoes, except inside a text box, where it undoes typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 's') {
        e.preventDefault();
        if (!unsavable) store();
      } else if (key === 'z' && !e.shiftKey) {
        const el = document.activeElement;
        if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) return;
        e.preventDefault();
        undo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [store, unsavable, undo]);

  const revision = latestLabel(project.history) ?? 'No commits yet';
  const who = source.user ?? 'not set';
  const count = plural(edits, 'unsaved edit');
  const trouble = source.trouble && (source.trouble.offline ? 'Database cannot be reached' : 'Stored data cannot be read');
  const name = !source.preview && (
    <button type="button" className="btn savebar-name" onClick={() => setName()} title="Recorded with every change you save. Press to change it. It is a recorded name, not proof of identity.">
      Your name on changes: {who}
    </button>
  );
  const closeQuestion = () => {
    setAsking(undefined);
    bar.current?.querySelector<HTMLElement>('.savebar-discard button')?.focus();
  };
  const toConflicts = () => {
    const title = document.getElementById('conflict-title');
    title?.scrollIntoView?.({ block: 'center' });
    title?.focus({ preventScroll: true });
  };

  return (
    <>
    <div ref={bar} className={'savebar' + (dirty ? ' dirty' : '')} role="region" aria-label="Project and unsaved changes">
      <div className="savebar-row">
        {children}
        <div className="savebar-info">
          <span role="status" className={dirty ? 'warn' : 'muted'}>
            {saving ? 'Saving…' : dirty ? `Unsaved changes${edits ? ` · ${plural(edits, 'edit')}` : ''}` : 'No unsaved changes'}
          </span>
          {integration.button}
          {blocked && <button type="button" className="btn savebar-conflicts" onClick={toConflicts}>{plural(conflicts.length, 'conflict')} to settle</button>}
          {trouble && <span className="error" role="status">{trouble}</span>}
          {source.unchecked && !trouble && <span role="status" className="warn">Checking the folder<span className="long">. This is how it was last time</span></span>}
          <span className="savebar-place" aria-live="polite" title={source.folder}><span className="sr-only">Project: </span><Place source={source} />{!source.preview && source.folder && !source.stored && <span className="muted"> (nothing stored yet)</span>}</span>
          <Stopped what="The number of changes" of={[project]} instead={<Go to="changes">Review changes</Go>}><NotCommittedLink /></Stopped>
          <span className="savebar-more muted">{revision} · {project.baselineLabel}</span>
        </div>
        <div className="savebar-do">
          {name}
          {source.governed && <span className="muted savebar-name" style={{ alignSelf: 'center' }} title={SIGNED_IN}>Signed in as {source.governed.account}</span>}
          <button type="button" className="btn" aria-expanded={open} aria-controls={`${id}i`} onClick={() => setOpen(!open)}>Details</button>
          <Action name="Undo" why={source.readOnly ?? (edits === 0 ? 'There is nothing to undo.' : undefined)} tip="Takes back the last edit (Ctrl/Cmd+Z)" onDo={undo} />
          <span className="savebar-discard">
            <Action name="Discard changes" why={!dirty ? 'There are no unsaved edits.' : saving ? 'The save is under way.' : !edits && !blocked ? NOTHING_OF_YOURS : undefined} tip="Gives up every unsaved edit. Asks first" onDo={() => setAsking(opening)} />
          </span>
          {source.readOnly ? null : homeless
            ? <Action name="Save to a folder…" primary why={unsavable} tip="Asks for the folder to save this project in (Ctrl/Cmd+S)" onDo={store} />
            : <Action name="Save" primary why={unsavable} tip={source.preview ? 'Keeps the edits in this page only (Ctrl/Cmd+S)' : `Saves to ${source.folder} (Ctrl/Cmd+S)`} onDo={store} />}
        </div>
      </div>
      {integration.list}
      <SetAsideLine />
      {long && <p className="warn" role="status">There is no answer yet. A large project or a slow folder can take this long, and your edits stay here until it comes. If VS Code says that its extensions have stopped, restart them: this tab then says what to do.</p>}
      {failed && <p className="error" role="alert">Not saved. {failed}</p>}
      {notice && <Notice text={notice} see={see} />}
      {asks && <Question name={source.name ?? source.folder ?? 'this project'} count={count} blocked={blocked} onKeep={closeQuestion} onDiscard={() => { discard(); closeQuestion(); }} />}
      <div id={`${id}i`} hidden={!open}>
        {open && (
          <dl className="savebar-details">
            <dt>Project</dt><dd><Place source={source} /></dd>
            <dt>Kept in</dt><dd>{source.preview ? 'This page only. Nothing is stored' : homeless ? 'Memory only, until you save it to a folder' : source.kind === 'postgres' ? 'A database' : 'A folder of files'}</dd>
            {source.unchecked && <><dt>State</dt><dd>How the folder was when it was last open here. {trouble ? 'It could not be read since then.' : 'It is being read now.'} Edits can begin. Save, commit, release and export wait for it.</dd></>}
            {source.trouble && <><dt>Problem</dt><dd className="error">{trouble}. {source.trouble.message} The last version read is shown.</dd></>}
            <dt>Last commit</dt><dd>{revision}. <Stopped what="The number of changes" of={[project]} instead="What is not committed could not be counted"><NotCommitted /></Stopped></dd>
            <dt>Baseline</dt><dd>{project.baselineLabel}</dd>
            {source.readOnly && <><dt>Rights</dt><dd className="warn">Read only. {source.readOnly}</dd></>}
            <dt>Unsaved edits</dt><dd>{edits}</dd>
            <dt>Conflicts</dt><dd>{conflicts.length}</dd>
            {project.integrationNewer !== undefined && <><dt>Endpoints and signal bindings</dt><dd className="warn">Made by a newer version of ICD Workbench. They are not read here, and saving leaves them as they are. Update the extension to see them.</dd></>}
            {!source.preview && <><dt>Your name on changes</dt><dd>{who}. It is recorded as you gave it, and is not a login. <button type="button" className="btn" onClick={() => setName()}>Change it</button></dd></>}
            {source.governed && <><dt>Signed in as</dt><dd>{source.governed.account}. {SIGNED_IN} <Go to="baselines" param={PROTECTION}>Protection, rights and events</Go></dd></>}
          </dl>
        )}
      </div>
    </div>
    {blocked && <Conflicts given={given} onUsed={() => bar.current?.querySelector<HTMLElement>('.savebar-do .primary')?.focus()} />}
    <UnfitBlocks />
    </>
  );
}

/** One line for each thing that is said. */
function Notice({ text, see }: { text: string; see?: { record?: string } }) {
  return (
    <div className="warn savebar-notice" role="alert">
      {text.split('\n').map((line, i) => <p key={i}>{line}{i === 0 && see && <> <Go to="changes" param={see.record}>See what changed</Go></>}</p>)}
    </div>
  );
}

/** Keeping the edits has the focus, so Enter pressed once too often loses nothing. */
function Question({ name, count, blocked, onKeep, onDiscard }: { name: string; count: string; blocked: boolean; onKeep: () => void; onDiscard: () => void }) {
  const id = useId();
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => keep.current?.focus(), []);
  return (
    <div className="callout warn savebar-ask" role="alertdialog" aria-labelledby={`${id}t`} aria-describedby={`${id}d`} onKeyDown={(e) => { if (e.key === 'Escape') onKeep(); }}>
      <h2 id={`${id}t`}>Discard {count} in {name}?</h2>
      <p id={`${id}d`}>This cannot be undone. {blocked ? 'The version stored now is shown instead.' : 'What is saved stays, also where it is not committed yet.'}</p>
      <div className="row">
        <button ref={keep} type="button" className="btn" onClick={onKeep}>Keep editing</button>
        <button type="button" className="btn danger" onClick={onDiscard}>Discard {count}</button>
      </div>
    </div>
  );
}

/** The answers that were used, for when Undo brings the very same questions back. */
interface Given { mine: object; stored: object; choice: Choices; onDiagram: Choices }

/** Values changed both here and in the stored files. Each needs an answer before anything can be saved. */
function Conflicts({ given, onUsed }: { given: RefObject<Given | undefined>; /** The button that was pressed goes with the questions, so the keyboard goes on to Save. */ onUsed: () => void }) {
  const { project, conflicts: every, clash, resolve } = useProject();
  // Those about blocks are asked on the diagram, and the others here as before.
  const blocks = useMemo(() => every.filter(isSoftware), [every]);
  const conflicts = useMemo(() => every.filter((c) => !isSoftware(c)), [every]);
  const again = given.current && given.current.mine === project && given.current.stored === clash?.stored ? given.current : undefined;
  const [onDiagram, setOnDiagram] = useState<Choices>(again?.onDiagram ?? {});
  const nameOf = useMemo(() => namesFrom(project.committed, project), [project]);
  const [choice, setChoice] = useState<Record<string, 'local' | 'disk'>>(again?.choice ?? {});
  const open = conflicts.filter((c) => !choice[conflictId(c)]).length;
  return (
    <section className="panel" role="alertdialog" aria-labelledby="conflict-title" style={{ margin: '12px 28px 0', borderColor: 'var(--warn)' }}>
      <h2 id="conflict-title" tabIndex={-1}>Someone else changed the same {every.length === 1 ? 'value' : 'values'}</h2>
      <p className="secondary" style={{ margin: '6px 0 12px', fontSize: 13 }}>
        Choose which to keep. Everything else, yours and theirs, is kept. Nothing has been overwritten. Discard changes, above, drops all your unsaved edits instead.
      </p>
      {conflicts.length > 0 && <div className="scroll-x" style={{ maxHeight: 360, overflowY: 'auto' }}>
        <table className="t" style={{ minWidth: 760 }}>
          <thead><tr><th scope="col">Value</th><th scope="col">When you loaded it</th><th scope="col">Yours</th><th scope="col">Stored now</th><th scope="col">Keep</th></tr></thead>
          <tbody>
            {conflicts.flatMap((c) => {
              const id = conflictId(c);
              // Where one removed it, a blank says that, and not that there was no value.
              const cell = (v: string | undefined, none = '(none)') => (v === undefined ? <span className="muted">{none}</span> : <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 160, overflow: 'auto' }}>{v}</div>);
              const what = c.answers && (
                <tr key={`what/${id}`}>
                  <td colSpan={5} id={`what/${id}`} style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
                    {c.answers.why}<br /><strong>Mine:</strong> {c.answers.local}<br /><strong>Stored:</strong> {c.answers.disk}
                  </td>
                </tr>
              );
              return [what, ...c.said.map((said, i) => { const { label, text } = clashWords(said.path, nameOf); return (
                <tr key={`${i}/${id}`}>
                  <th scope="row">{label}</th>
                  {[said.base, said.local, said.disk].map((v, n) => <td key={n}>{cell(v === undefined ? undefined : text(v), n > 0 && c.answers ? '(removed)' : undefined)}</td>)}
                  {i === 0 && (
                    <td rowSpan={c.said.length}>
                      <div role="radiogroup" aria-describedby={c.answers ? `what/${id}` : undefined} aria-label={`Keep for ${label}${c.said.length > 1 ? ` and ${c.said.length - 1} more` : ''}`}>
                        <label style={{ display: 'block', whiteSpace: 'nowrap' }}><input type="radio" name={id} checked={choice[id] === 'local'} onChange={() => setChoice({ ...choice, [id]: 'local' })} /> Mine</label>
                        <label style={{ display: 'block', whiteSpace: 'nowrap' }}><input type="radio" name={id} checked={choice[id] === 'disk'} onChange={() => setChoice({ ...choice, [id]: 'disk' })} /> Stored</label>
                      </div>
                    </td>
                  )}
                </tr>
              ); })];
            })}
          </tbody>
        </table>
      </div>}
      {blocks.length === 0 ? (
        <div className="row" style={{ marginTop: 12 }}>
          <button type="button" className="btn primary" disabled={open > 0} onClick={() => resolve(choice)}>Combine</button>
          <span className="muted" role="status">{open ? `${plural(open, 'choice')} left` : 'Ready to combine'}</span>
        </div>
      ) : clash && (
        <BlockConflicts base={clash.base} mine={project} stored={clash.stored} conflicts={blocks} choices={onDiagram}
          onChoose={(key, side) => setOnDiagram((x) => ({ ...x, [key]: side }))} otherChoices={choice} otherOpen={open}
          onUse={(choices) => { given.current = { mine: project, stored: clash.stored, choice, onDiagram }; resolve(choices); onUsed(); }} />
      )}
    </section>
  );
}
