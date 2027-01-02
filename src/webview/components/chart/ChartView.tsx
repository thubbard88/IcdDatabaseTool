import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { addState, addTransition, moveState, removeState, removeTransition, renameState, setStart } from '../../../core/blocks/chart/edit';
import { chartOf } from '../../../core/blocks/chart/record';
import { setPlaces, type Result } from '../../../core/blocks/edit';
import { blockById, portsInOrder } from '../../../core/blocks/find';
import { typeOfPort } from '../../../core/blocks/types';
import type { Finding } from '../../../core/checks/types';
import type { Project, SoftwareBlock } from '../../../core/model/types';
import type { BlockItem } from '../../../core/targets';
import { applied, leaving } from '../../lib/openEdits';
import { Go, select } from '../../lib/router';
import { useProject } from '../../model/store';
import { Ask, ConfirmRemoval } from '../blocks/Forms';
import type { Removal } from '../blocks/editing';
import { Properties } from '../blocks/Properties';
import { typeWords } from '../blocks/words';
import type { Editor } from '../canvas/Canvas';
import { Menu, type MenuItem } from '../canvas/Menu';
import { useUnapplied } from '../Unapplied';
import { Editing, useReadOnly } from '../readOnly/Editing';
import { Columns, Panel } from '../ui';
import { checkCondition, completions } from './condition';
import { ConditionInput } from './ConditionInput';
import { ChartDiagram } from './Diagram';
import { IN_INSPECTOR, StateInspector, TransitionInspector, type Act, type Found } from './Inspector';
import { actionText, alwaysTrue, chartPlaces, drawChart, sortOf, type Point } from './layout';
import { stateTree } from '../../../core/blocks/chart/tree';
import { useTryIt } from './TryIt';
import './chart.css';

/** A chart block on the screen Blocks (issue 447): its states and transitions, as a diagram or a list, to read, change and run. */

type Open =
  | { form: 'state'; outer?: string }
  | { form: 'transition'; from?: string }
  | { form: 'rename'; id: string }
  /** `again`: what goes with it is not what was shown before, as the project changed meanwhile. */
  | { form: 'remove'; removal: Removal; again?: boolean };

/** The forms that add something. Only one is open. */
const FORM = 'chart-form';

/** A small form above the chart. It takes the keyboard, and gives it back when it closes. Escape closes it. */
function Box({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>('[name="first"]')?.focus();
    return () => {
      const now = document.activeElement;
      if ((!now || now === document.body) && opener?.isConnected) opener.focus();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div ref={box} className="callout bk-form-box" role="dialog" aria-label={title} onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
      <h3>{title}</h3>
      {children}
    </div>
  );
}

function AddState({ block, outer, onDo, onClose }: { block: SoftwareBlock; outer?: string; onDo: (name: string, outer: string | undefined) => string | undefined; onClose: () => void }) {
  const [name, setName] = useState('');
  const [inside, setInside] = useState(outer ?? '');
  const [why, setWhy] = useState<string>();
  useUnapplied('chart-form', 'Add a state', name !== '' || inside !== (outer ?? ''), onClose);
  const states = [...(block.chart?.states ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const refused = onDo(name.trim(), inside || undefined);
    if (refused === undefined) onClose(); else setWhy(refused);
  };
  return (
    <Box title="Add a state" onClose={onClose}>
      <form className="row" onSubmit={submit}>
        <Editing>
          <label>Name <input name="first" value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label>Inside <select value={inside} onChange={(e) => setInside(e.target.value)}><option value="">no state: at the top level</option>{states.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <button type="submit" className="btn primary">Add</button>
        </Editing>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
      </form>
      {why !== undefined && <p className="bk-why" role="alert">{why}</p>}
    </Box>
  );
}

function AddTransition({ project, block, from, onDo, onClose }: { project: Project; block: SoftwareBlock; from?: string; onDo: (from: string, to: string, condition: string) => string | undefined; onClose: () => void }) {
  const states = [...(block.chart?.states ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  const chart = chartOf(project, block.id);
  const [source, setFrom] = useState(from ?? states[0]?.id ?? '');
  const [first] = useState({ source, target: states.find((s) => s.id !== source)?.id ?? source });
  const [target, setTo] = useState(first.target);
  /** What was typed, also after the field is left. Without it the transition would be always true. */
  const [condition, setCondition] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const [why, setWhy] = useState<string>();
  useUnapplied('chart-form', 'Add a transition', condition !== '' || source !== first.source || target !== first.target, onClose);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const refused = onDo(source, target, input.current?.value ?? condition);
    if (refused === undefined) onClose(); else setWhy(refused);
  };
  const options = states.map((s) => <option key={s.id} value={s.id}>{s.name}</option>);
  return (
    <Box title="Add a transition" onClose={onClose}>
      {/* Enter in the condition adds the transition, as in the other fields. */}
      <form className="ct-form" onSubmit={submit}>
        <Editing>
          <label>From <select name="first" value={source} onChange={(e) => setFrom(e.target.value)}>{options}</select></label>
          <label>To <select value={target} onChange={(e) => setTo(e.target.value)}>{options}</select></label>
          <ConditionInput form={FORM} name="Add a transition" value={condition} words={completions(chart)} inputRef={input} check={(draft) => checkCondition(draft, undefined, chart.ports)}
            onDo={(text) => { setCondition(text.trim()); return undefined; }} />
          <div className="row"><button type="submit" className="btn primary">Add</button><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
        </Editing>
      </form>
      {why !== undefined && <p className="bk-why" role="alert">{why}</p>}
    </Box>
  );
}

const placesOf = (p: Project, blockId: string) => p.blockPlaces?.find((x) => x.id === blockId)?.at ?? {};
const placed = (p: Project, blockId: string, places: Record<string, Point | undefined>): Project => {
  const r = setPlaces(p, blockId, places);
  return 'refused' in r ? p : r.project;
};
const blockIn = (p: Project, blockId: string) => p.blocks!.find((b) => b.id === blockId)!;

/** What goes with a state, to show before it is removed. Nothing when it is not there. */
function removalOf(p: Project, blockId: string, stateId: string): Removal | undefined {
  const name = p.blocks?.find((b) => b.id === blockId)?.chart?.states.find((s) => s.id === stateId)?.name;
  const edit = (q: Project) => removeState(q, blockId, stateId);
  const tried = name === undefined ? undefined : edit(p);
  if (!tried || 'refused' in tried) return undefined;
  return { title: `Remove state ${name}?`, button: 'Remove', said: `Removed state ${name}`, edit, gone: tried.gone ?? [], blocks: [], again: (q) => removalOf(q, blockId, stateId) };
}

/** The first edit inside a chart stores the places of all its states, as they are drawn (section 4 of the design page). */
function withPlaces(p: Project, blockId: string): Project {
  const block = blockIn(p, blockId);
  if (!block.chart?.states.length) return p;
  const stored = placesOf(p, blockId);
  const missing = Object.entries(chartPlaces(p, block)).filter(([id]) => !stored[id]);
  return missing.length ? placed(p, blockId, Object.fromEntries(missing)) : p;
}

/** Where all states stand after one was set down somewhere else. Others give way, and it stays inside the state around it. */
export function movedChart(p: Project, blockId: string, ids: readonly string[], dx: number, dy: number): Project {
  const block = blockIn(p, blockId);
  const now = chartPlaces(p, block);
  const inner = new Set(block.chart?.states.filter((s) => s.outer !== undefined).map((s) => s.id));
  const wanted = { ...now };
  for (const id of ids) if (now[id]) wanted[id] = { x: inner.has(id) ? Math.max(0, now[id].x + dx) : now[id].x + dx, y: inner.has(id) ? Math.max(0, now[id].y + dy) : now[id].y + dy };
  // The moved one is looked at last, so that it is the one that moves on when it was set on another.
  return placed(p, blockId, chartPlaces(p, block, wanted, new Set(ids)));
}

const arranged = (p: Project, blockId: string): Project => {
  const block = blockIn(p, blockId);
  return placed(p, blockId, chartPlaces(p, block, {}));
};

interface Props {
  block: SoftwareBlock;
  /** What the address selects. */
  item?: string;
  /** What the inspector shows when it is not a state or a transition. */
  shown?: BlockItem;
  list: boolean;
  findings: Finding[];
  /** The values of the block or port, to change them, from the screen. */
  panel: ReactNode;
  pick: (id: string) => void;
}

export function ChartView({ block, item, shown, list, findings, panel, pick: pickIt }: Props) {
  const { project, current, update, newStep } = useProject();
  const readOnly = useReadOnly();
  const [form, setForm] = useState<Open>();
  const [menu, setMenu] = useState<{ id: string; at: { x: number; y: number } }>();
  /** `of`: the project that the act made. In another one, "Undo takes it back" is no longer so. */
  const [told, setSaid] = useState<{ text: string; refused?: boolean; of?: Project }>();
  const said = told?.of === undefined || told.of === project ? told : undefined;
  const [move, setMove] = useState<{ ids: string[]; dx: number; dy: number }>();
  const [focus, setFocus] = useState<{ id?: string; condition?: boolean }>();
  const main = useRef<HTMLDivElement>(null);
  const condition = useRef<HTMLInputElement>(null);

  const record = block.chart ?? { states: [], transitions: [] };
  const chart = useMemo(() => chartOf(project, block.id), [project, block.id]);
  const tree = useMemo(() => stateTree(chart), [chart]);
  const { panel: tryIt, lit } = useTryIt(project, block);
  const state = record.states.find((s) => s.id === item);
  const transition = record.transitions.find((t) => t.id === item);
  const nameOf = (id: string) => blockIn(current(), block.id).chart?.states.find((s) => s.id === id)?.name ?? 'a state';

  // The findings at each state and transition, and all of this chart.
  const ofChart = useMemo(() => findings.filter((f) => f.level !== 'Info' && f.rule === 'chart' && f.targets.some((t) => t.screen === 'blocks' && (t.target?.block === block.id || t.target?.item === block.id || t.target?.item?.startsWith(`${block.id}-`)))), [findings, block.id]);
  const at = useMemo(() => {
    const out = new Map<string, Found[]>();
    for (const f of ofChart) {
      for (const id of new Set(f.targets.map((t) => t.target?.item ?? ''))) if (id.startsWith(`${block.id}-`)) out.set(id, [...(out.get(id) ?? []), { id: f.id, level: f.level, text: f.text }]);
    }
    return out;
  }, [ofChart, block.id]);
  const drawing = useMemo(
    () => drawChart(move && !readOnly ? movedChart(project, block.id, move.ids, move.dx, move.dy) : project, block, new Set(at.keys())),
    [project, block, move, readOnly, at],
  );
  const marks = new Map([...at].map(([id, list_]) => [id, { level: list_.some((f) => f.level === 'Error') ? 'Error' : 'Warning' }]));

  useEffect(() => {
    if (!focus) return;
    if (focus.condition) { condition.current?.focus(); return; }
    const found = focus.id === undefined ? undefined
      : main.current?.querySelector<HTMLElement>(`[data-key$=" ${focus.id}"]`) ?? main.current?.querySelector<HTMLElement>(`[data-row="${focus.id}"] button`);
    (found ?? main.current?.querySelector<HTMLElement>('.cv-scroll'))?.focus();
  }, [focus]);
  useEffect(() => { if (form) setSaid(undefined); }, [form]);

  /** One act of a person: one edit, so one step of Undo. */
  const make = (what: string, edit: (p: Project) => Result): { why?: string; id?: string } => {
    const tried = edit(current());
    if ('refused' in tried) return { why: tried.refused };
    if (tried.project === current()) return {};
    let made: { why?: string; id?: string; notes?: string } = {};
    newStep();
    const done = update((p) => {
      const r = edit(withPlaces(p, block.id));
      if ('refused' in r) { made = { why: r.refused }; return p; }
      made = { id: r.id, notes: r.gone?.map((g) => ` ${g.text}`).join('') };
      return r.project;
    });
    if (!done) return { why: 'This change was not made. See the top of the page.' };
    if (made.why === undefined) setSaid({ text: `${what}.${made.notes ?? ''} Undo takes it back.`, of: current() });
    return made;
  };
  const act: Act = (what, edit) => make(what, edit).why;
  const tell = (why: string | undefined) => { if (why !== undefined) setSaid({ text: why, refused: true }); };
  /** Selects something else. What is typed in the inspector and not taken over would be lost by it. */
  const pick = (id: string) => leaving(() => pickIt(id), IN_INSPECTOR);
  const choose = (id: string | undefined, then?: typeof focus) => {
    // What was selected is removed, and what was typed there with it.
    const now = blockById(current(), block.id)?.chart;
    if (item !== undefined && ![...(now?.states ?? []), ...(now?.transitions ?? [])].some((x) => x.id === item)) applied(IN_INSPECTOR);
    const go = () => { select({ block: block.id, ...(id !== undefined && { item: id }) }); if (then) setFocus(then); };
    if (id !== undefined && id === item) go();
    else leaving(go, IN_INSPECTOR);
  };
  const done = (id?: string) => choose(id, { id });
  /** Opens a form in the place of another one. The same form stays as it is. */
  const openForm = (next: Open) => { if (JSON.stringify(next) !== JSON.stringify(form)) leaving(() => setForm(next), FORM); };

  const remove = (id: string) => {
    // A transition goes alone, so there is nothing to show before.
    if (record.transitions.some((t) => t.id === id)) { tell(act('Removed the transition', (p) => removeTransition(p, block.id, id))); done(); return; }
    const removal = removalOf(current(), block.id, id);
    if (removal) openForm({ form: 'remove', removal });
  };
  const confirmed = (removal: Removal) => {
    // No more goes than was shown. Somebody else may have added a transition since.
    const now = removal.again(current());
    if (!now) { setForm(undefined); tell('That is not there any more.'); return; }
    if (now.gone.map((g) => g.text).join('\n') !== removal.gone.map((g) => g.text).join('\n')) { setForm({ form: 'remove', removal: now, again: true }); return; }
    tell(act(now.said, now.edit));
    setForm(undefined);
    done();
  };
  const draw = (from: string, to: string, text = '') => {
    const made = make(`Added a transition from ${nameOf(from)} to ${nameOf(to)}`, (p) => addTransition(p, block.id, { from, to, condition: text }));
    if (made.why === undefined) done(made.id);
    return made.why;
  };
  const startAt = (id: string) => act(`The default transition leads to ${nameOf(id)}`, (p) => setStart(p, block.id, id));

  const menuItems = (id: string): MenuItem[] => {
    if (record.transitions.some((t) => t.id === id)) {
      return [
        { label: 'Edit condition', onDo: () => choose(id, { condition: true }) },
        { label: 'Remove transition', onDo: () => remove(id) },
      ];
    }
    const s = record.states.find((x) => x.id === id);
    if (!s) return [];
    return [
      { label: 'Rename…', onDo: () => openForm({ form: 'rename', id }) },
      { label: 'Add state inside…', onDo: () => openForm({ form: 'state', outer: id }) },
      { label: 'Add transition from it…', onDo: () => openForm({ form: 'transition', from: id }) },
      { label: 'Make it the first state', onDo: () => tell(startAt(id)) },
      ...(s.outer === undefined ? [] : [{ label: 'Take out of outer state', onDo: () => { tell(act(`Took state ${s.name} out`, (p) => moveState(p, block.id, id, tree.byId.get(s.outer!)?.outer))); done(id); } }]),
      { label: 'Remove state', onDo: () => remove(id) },
    ];
  };

  const isState = (id: string) => record.states.some((s) => s.id === id);
  // Without the right to edit, a move that was under way is still put back.
  const editor: Editor = readOnly ? { onDrag: setMove } : {
    movedWith: (id) => (isState(id) ? [id] : undefined),
    onDrag: setMove,
    onDrop: ({ ids, dx, dy }) => {
      // Somebody else may have removed it meanwhile.
      if (!blockIn(current(), block.id).chart?.states.some((s) => s.id === ids[0])) { tell('What was moved is not there any more.'); return; }
      tell(act(`Moved state ${nameOf(ids[0])}`, (p) => ({ project: movedChart(p, block.id, ids, dx, dy) })));
      setFocus({ id: ids[0] });
    },
    onJoin: (a, b) => { if (isState(a) && isState(b)) tell(draw(a, b)); },
    onMenu: (id, where) => setMenu({ id, at: where }),
    onKey: (key, id) => {
      if (key === 'Delete' || key === 'Backspace') remove(id);
      else if (key === 'F2' && isState(id)) openForm({ form: 'rename', id });
      else if ((key === 'j' || key === 'J') && isState(id)) openForm({ form: 'transition', from: id });
      else return false;
      return true;
    },
  };

  let opened: ReactNode;
  if (form?.form === 'state') {
    opened = (
      <AddState key={form.outer} block={block} outer={form.outer} onClose={() => setForm(undefined)} onDo={(name, outer) => {
        const made = make(`Added state ${name}`, (p) => addState(p, block.id, { name, outer }));
        if (made.why === undefined) done(made.id);
        return made.why;
      }} />
    );
  } else if (form?.form === 'transition') {
    opened = <AddTransition key={form.from} project={project} block={block} from={form.from} onClose={() => setForm(undefined)} onDo={draw} />;
  } else if (form?.form === 'rename' && isState(form.id)) {
    const { id } = form;
    opened = (
      <Ask key={id} title={`Rename state ${nameOf(id)}`} label="Name" initial={nameOf(id)} onClose={() => setForm(undefined)} onDo={(text) => {
        const why = act(`Renamed state ${nameOf(id)} to ${text}`, (p) => renameState(p, block.id, id, text));
        if (why === undefined) setFocus({ id });
        return why;
      }} />
    );
  } else if (form?.form === 'remove') {
    opened = <ConfirmRemoval removal={form.removal} again={form.again} onClose={() => setForm(undefined)} onDo={() => confirmed(form.removal)} />;
  }

  const states = [...record.states].sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
  const startOf = (outer: string | undefined) => (outer === undefined ? record.start : tree.byId.get(outer)?.start);
  const row = (id: string) => ({ 'data-row': id, className: id === item ? 'selected' : undefined });
  const button = (id: string, text: string, label?: string) => <button type="button" className="sig-link" aria-current={id === item || undefined} aria-label={label} onClick={() => pick(id)}>{text}</button>;
  const found = (id: string) => at.get(id)?.map((f) => <div key={f.id}><strong>! {f.level}</strong> {f.text} <Go to="checks" target={{ finding: f.id }}>Show in Checks</Go></div>);

  const diagram = record.states.length === 0 ? <p className="secondary">No states yet. {readOnly ? '' : 'Press Add state.'}</p> : (
    <ChartDiagram drawing={drawing} label={`Chart of ${block.name}`} item={item} editor={editor} lit={lit} findings={marks}
      onSelect={(id) => choose(id)} onOpen={(id) => choose(id, { condition: true })} />
  );
  const tables = (
    <>
      <Panel title={`States of ${block.name}`}>
        {states.length === 0 ? <p className="secondary">No states yet.</p> : (
          <div className="scroll-x">
            <table className="t" aria-label={`States of ${block.name}`}>
              <thead><tr><th scope="col">Name</th><th scope="col">Inside</th><th scope="col">First</th><th scope="col">Entry</th><th scope="col">During</th><th scope="col">Exit</th><th scope="col">Findings</th></tr></thead>
              <tbody>
                {states.map((s) => (
                  <tr key={s.id} {...row(s.id)}>
                    <th scope="row">{button(s.id, s.name)}{lit.has(s.id) && <> <strong>active</strong></>}</th>
                    <td>{s.outer === undefined ? 'top level' : tree.byId.get(s.outer)?.name ?? 'a state that is gone'}</td>
                    <td>{startOf(s.outer) === s.id ? 'yes' : 'no'}</td>
                    {(['entry', 'during', 'exit'] as const).map((when) => <td key={when}>{(s[when] ?? []).map((a) => <div key={a.id}>{actionText(block, a)}</div>)}</td>)}
                    <td>{found(s.id)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <Panel title={`Transitions of ${block.name}`}>
        {record.transitions.length === 0 ? <p className="secondary">No transitions yet.</p> : (
          <div className="scroll-x">
            <table className="t" aria-label={`Transitions of ${block.name}`}>
              <thead><tr><th scope="col">From</th><th scope="col">To</th><th scope="col">Order</th><th scope="col">Condition</th><th scope="col">Sort</th><th scope="col">Findings</th></tr></thead>
              <tbody>
                {[...record.transitions].sort((a, b) => (tree.byId.get(a.from)?.name ?? '').localeCompare(tree.byId.get(b.from)?.name ?? '') || a.order - b.order || (a.id < b.id ? -1 : 1)).map((t) => {
                  const [from, to] = [tree.byId.get(t.from)?.name ?? 'a state that is gone', tree.byId.get(t.to)?.name ?? 'a state that is gone'];
                  return (
                    <tr key={t.id} {...row(t.id)}>
                      <th scope="row">{button(t.id, from, `Transition from ${from} to ${to}`)}</th>
                      <td>{to}</td>
                      <td>{t.order}</td>
                      <td>{alwaysTrue(t) ? <strong>always true</strong> : t.condition}</td>
                      <td>{{ leaves: 'leaves its source', self: 'to itself: leaves and enters again', inner: 'inner: does not leave its source', 'to outer': 'to an outer state: stays inside it' }[sortOf(tree, t)]}</td>
                      <td>{found(t.id)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );

  const ports = (direction: 'in' | 'out') => {
    const those = portsInOrder(block).filter((x) => x.direction === direction);
    return (
      <>
        <h3>{direction === 'in' ? 'In ports' : 'Out ports'}</h3>
        {those.length === 0 ? <p className="secondary">None.</p> : (
          <ul>{those.map((x) => <li key={x.id}>{button(x.id, x.name)} <span className="secondary">{x.call ? 'function call' : typeWords(project, typeOfPort(project, x))}</span></li>)}</ul>
        )}
      </>
    );
  };
  const aside = (
    <div className="ct-side">
      {state ? (
        <StateInspector key={state.id} block={block} chart={chart} state={state} act={act} findings={at.get(state.id) ?? []} pick={pick}
          onAddInside={() => openForm({ form: 'state', outer: state.id })} onAddTransition={() => openForm({ form: 'transition', from: state.id })} onRemove={() => remove(state.id)} />
      ) : transition ? (
        <TransitionInspector key={transition.id} block={block} chart={chart} t={transition} act={act} findings={at.get(transition.id) ?? []} pick={pick} conditionRef={condition} onRemove={() => remove(transition.id)} />
      ) : null}
      <section aria-label="Ports of the chart">
        <Panel title="Ports">
          {ports('in')}
          {ports('out')}
          <Editing><button type="button" className="btn" onClick={() => pick(block.id)}>Add a port</button></Editing>
        </Panel>
      </section>
      {tryIt}
      {!state && !transition && shown && <><Properties found={shown} pick={pick} />{panel}</>}
    </div>
  );

  return (
    <div ref={main} className="bk-main">
      <div className="row bk-top" role="group" aria-label="Change the chart">
        <Editing>
          <button type="button" className="btn primary" onClick={() => openForm({ form: 'state' })}>Add state</button>
          <button type="button" className="btn" disabled={!record.states.length} onClick={() => openForm({ form: 'transition', from: state?.id })}>Add transition</button>
          <button type="button" className="btn" disabled={!record.states.length} onClick={() => tell(act('Arranged the chart', (p) => ({ project: arranged(p, block.id) })))}>Arrange</button>
        </Editing>
        {said && <p className={said.refused ? 'bk-why' : 'secondary'} role={said.refused ? 'alert' : 'status'}>{said.text}</p>}
      </div>
      {opened}
      {menu && <Menu label="Actions" at={menu.at} items={menuItems(menu.id)} onClose={() => setMenu(undefined)} />}
      {drawing.leftOut.length > 0 && (
        <div className="callout warn" role="group" aria-label="Not shown as it is">
          The chart cannot show all as it is.
          <ul>{drawing.leftOut.map((words, i) => <li key={i}>{words}</li>)}</ul>
        </div>
      )}
      <Columns
        main={<>
          {list ? tables : diagram}
          {ofChart.length > 0 && (
            <Panel title="Findings of this chart">
              <ul aria-label="Findings of this chart">{ofChart.map((f) => <li key={f.id}><strong>! {f.level}</strong> {f.text} <Go to="checks" target={{ finding: f.id }}>Show in Checks</Go></li>)}</ul>
            </Panel>
          )}
        </>}
        aside={aside}
      />
    </div>
  );
}
