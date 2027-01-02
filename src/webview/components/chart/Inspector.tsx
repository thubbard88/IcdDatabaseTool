import { useId, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { stateTree } from '../../../core/blocks/chart/tree';
import {
  confirmAction, confirmCondition, moveState, removeAction, removeStart, renameState, setAction, setCondition, setDescription, setEnds, setStart, setTransitionOrder, WHEN, type When,
} from '../../../core/blocks/chart/edit';
import { chartOf } from '../../../core/blocks/chart/record';
import type { Chart } from '../../../core/blocks/chart/types';
import type { Result } from '../../../core/blocks/edit';
import type { ChartAction, ChartState, ChartTransition, Project, SoftwareBlock } from '../../../core/model/types';
import { Go } from '../../lib/router';
import { useProject } from '../../model/store';
import { useUnapplied } from '../Unapplied';
import { Editing } from '../readOnly/Editing';
import { Panel } from '../ui';
import { checkCondition, checkValue, completions } from './condition';
import { ConditionInput } from './ConditionInput';
import { actionText, alwaysTrue, sortOf } from './layout';

/** The values of the selected state or transition, to read and to change them. Each change is one edit. */

/** What is typed in the inspector and not taken over, for who selects something else. */
export const IN_INSPECTOR = 'chart-inspector';

/** Does an edit and answers why it was refused, or nothing when it was done. */
export type Act = (said: string, edit: (p: Project) => Result) => string | undefined;

export interface Found { id: string; level: string; text: string }

interface Common {
  block: SoftwareBlock;
  chart: Chart;
  act: Act;
  findings: Found[];
  pick: (id: string) => void;
}

const recordOf = (block: SoftwareBlock) => block.chart ?? { states: [], transitions: [] };
const nameIn = (block: SoftwareBlock, id: string) => recordOf(block).states.find((s) => s.id === id)?.name ?? 'a state that is gone';

function Findings({ findings }: { findings: Found[] }) {
  if (!findings.length) return null;
  return (
    <ul aria-label="Findings here">
      {findings.map((f) => <li key={f.id}><strong>! {f.level}</strong> {f.text} <Go to="checks" target={{ finding: f.id }}>Show in Checks</Go></li>)}
    </ul>
  );
}

/** A value that is typed. It is taken over on Enter or when the field is left. */
function Field({ label, value, list, bare, onDo }: { label: string; value: string; list?: string; /** The label is not seen: what stands beside says it. */ bare?: boolean; onDo: (text: string) => string | undefined }) {
  const [draft, setDraft] = useState<string>();
  const [why, setWhy] = useState<string>();
  useUnapplied(IN_INSPECTOR, label.split(',')[0], draft !== undefined && draft !== value, () => { setDraft(undefined); setWhy(undefined); });
  const commit = () => {
    if (draft === undefined) return;
    const refused = draft === value ? undefined : onDo(draft);
    setWhy(refused);
    if (refused === undefined) setDraft(undefined);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter') commit();
    else if (e.key === 'Escape') { setDraft(undefined); setWhy(undefined); }
  };
  return (
    <div className="bk-field">
      <label>{!bare && <span>{label}</span>}<input aria-label={bare ? label : undefined} value={draft ?? value} list={list} spellCheck={false} aria-invalid={why !== undefined || undefined} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={onKeyDown} /></label>
      {why !== undefined && <p className="bk-why" role="alert">{why}</p>}
    </div>
  );
}

/** A choice that takes effect at once. */
function Choice({ label, value, options, onDo }: { label: string; value: string; options: [value: string, text: string][]; onDo: (value: string) => string | undefined }) {
  const [why, setWhy] = useState<string>();
  return (
    <div className="bk-field">
      <label><span>{label}</span><select value={value} onChange={(e) => setWhy(onDo(e.target.value))}>{options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}</select></label>
      {why !== undefined && <p className="bk-why" role="alert">{why}</p>}
    </div>
  );
}

/** What can be given to one out port: its values, and in ports. */
function ValueList({ id, chart, port }: { id: string; chart: Chart; port: string }) {
  const out = chart.ports.find((p) => p.id === port);
  const values = out?.enumeration ? out.enumeration.values.map((v) => `${out.enumeration!.name}::${v.name}`) : out?.type === 'boolean' ? ['true', 'false'] : [];
  return <datalist id={id}>{[...values, ...chart.ports.filter((p) => p.direction === 'in').map((p) => p.name)].map((v) => <option key={v} value={v} />)}</datalist>;
}

function ActionRow({ block, chart, state, when, action, act }: { block: SoftwareBlock; chart: Chart; state: ChartState; when: When; action: ChartAction; act: Act }) {
  const list = useId().replace(/:/g, '');
  const outs = chart.ports.filter((p) => p.direction === 'out');
  const out = outs.find((p) => p.id === action.port);
  const checked = checkValue(action.value, action.unit, out, chart.ports);
  const what = `the ${when} action of state ${state.name}`;
  const set = (change: { port?: string; value?: string }) => act(`Changed ${what}`, (p) => setAction(p, block.id, state.id, when, { id: action.id, port: action.port, value: action.value, ...change }));
  return (
    <li>
      <Editing>
        <div className="ct-action">
          <select aria-label={`Out port of ${what}: ${actionText(block, action)}`} value={action.port} onChange={(e) => set({ port: e.target.value })}>
            {outs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            {!out && <option value={action.port}>a port that is gone</option>}
          </select>
          <span aria-hidden="true">=</span>
          <Field label={`Value of ${out?.name ?? 'a port that is gone'}`} bare value={action.value} list={list} onDo={(value) => set({ value })} />
          <ValueList id={list} chart={chart} port={action.port} />
          <button type="button" className="btn" aria-label={`Remove ${what}: ${actionText(block, action)}`} onClick={() => act(`Removed ${what}`, (p) => removeAction(p, block.id, state.id, action.id))}>Remove</button>
          {checked.problems.map((x) => <p key={x} className="bk-why">{x}</p>)}
          {checked.old.map((x) => <p key={x} className="bk-why">{x}</p>)}
          {checked.notes.map((x) => <p key={x} className="ct-note secondary">{x}</p>)}
          {checked.old.length > 0 && <p><button type="button" className="btn" onClick={() => act(`Confirmed the number of ${what}`, (p) => confirmAction(p, block.id, state.id, action.id))}>The number is right as it is</button></p>}
        </div>
      </Editing>
    </li>
  );
}

function Actions({ block, chart, state, when, act }: { block: SoftwareBlock; chart: Chart; state: ChartState; when: When; act: Act }) {
  const outs = chart.ports.filter((p) => p.direction === 'out');
  const taken = new Set((state[when] ?? []).map((a) => a.port));
  const free = outs.filter((p) => !taken.has(p.id));
  const [chosen, setPort] = useState('');
  const [value, setValue] = useState('');
  const [why, setWhy] = useState<string>();
  useUnapplied(IN_INSPECTOR, `Value of a new ${when} action`, value.trim() !== '', () => { setValue(''); setWhy(undefined); });
  const list = useId().replace(/:/g, '');
  const port = free.some((p) => p.id === chosen) ? chosen : free[0]?.id ?? '';
  const add = () => {
    const refused = act(`Added an ${when} action to state ${state.name}`.replace('an during', 'a during'), (p) => setAction(p, block.id, state.id, when, { port, value }));
    setWhy(refused);
    if (refused === undefined) setValue('');
  };
  const title = `${when[0].toUpperCase()}${when.slice(1)} actions`;
  return (
    <fieldset className="bk-add">
      <legend>{title}</legend>
      {!state[when]?.length && <p className="ct-note secondary">None.</p>}
      <ul className="ct-actions">{(state[when] ?? []).map((a) => <ActionRow key={a.id} block={block} chart={chart} state={state} when={when} action={a} act={act} />)}</ul>
      <Editing>
        {free.length > 0 ? (
          <div className="ct-action">
            <select aria-label={`Out port of a new ${when} action`} value={port} onChange={(e) => setPort(e.target.value)}>{free.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
            <span aria-hidden="true">=</span>
            <input aria-label={`Value of a new ${when} action`} value={value} list={list} spellCheck={false} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} />
            <ValueList id={list} chart={chart} port={port} />
            <button type="button" className="btn" aria-label={`Add ${when} action`} onClick={add}>Add</button>
            {why !== undefined && <p className="bk-why" role="alert">{why}</p>}
          </div>
        ) : <p className="ct-note secondary">{outs.length ? 'Each out port is set here already.' : 'The block has no out port to set.'}</p>}
      </Editing>
    </fieldset>
  );
}

export function StateInspector({ block, chart, state, act, findings, pick, onAddInside, onAddTransition, onRemove }: Common & {
  state: ChartState; onAddInside: () => void; onAddTransition: () => void; onRemove: () => void;
}) {
  const record = recordOf(block);
  const tree = stateTree(chartOf({ blocks: [block] }, block.id));
  const outer = state.outer !== undefined && tree.byId.has(state.outer) ? state.outer : undefined;
  const start = outer === undefined ? record.start : tree.byId.get(outer)!.start;
  const inside = tree.children(state.id);
  const others = record.states.filter((s) => s.id !== state.id && !tree.holds(state.id, s.id)).sort((a, b) => a.name.localeCompare(b.name));
  const touching = record.transitions.filter((t) => t.from === state.id || t.to === state.id).sort((a, b) => Number(b.from === state.id) - Number(a.from === state.id) || a.order - b.order);
  return (
    <section aria-label="Selected state">
      <Panel title={`State ${state.name}`}>
        <div className="ct-form">
          <Findings findings={findings} />
          <Editing>
            <div className="ct-form">
              <Field label="Name of the state" value={state.name} onDo={(name) => act(`Renamed state ${state.name} to ${name.trim()}`, (p) => renameState(p, block.id, state.id, name.trim()))} />
              <Field label="Description" value={state.description ?? ''} onDo={(text) => act(`Changed the description of state ${state.name}`, (p) => setDescription(p, block.id, state.id, text))} />
              <Choice label="Inside" value={state.outer ?? ''} options={[['', 'no state: at the top level'], ...others.map((s): [string, string] => [s.id, s.name])]}
                onDo={(to) => act(to ? `Put state ${state.name} into ${nameIn(block, to)}` : `Put state ${state.name} at the top level`, (p) => moveState(p, block.id, state.id, to || undefined))} />
              <label className="bk-check">
                <input type="checkbox" checked={start === state.id}
                  onChange={(e) => act(e.target.checked ? `The default transition leads to ${state.name}` : 'Removed the default transition',
                    (p) => (e.target.checked ? setStart(p, block.id, state.id) : removeStart(p, block.id, outer)))} />
                {' '}The default transition leads here: {outer === undefined ? 'the chart' : `state ${nameIn(block, outer)}`} starts with it
              </label>
            </div>
          </Editing>
          {inside.length > 0 && <p className="ct-note">Substates: {inside.map((s, i) => <span key={s.id}>{i > 0 && ', '}<button type="button" className="sig-link" onClick={() => pick(s.id)}>{s.name}</button>{s.id === state.start ? ' (first)' : ''}</span>)}</p>}
          {WHEN.map((when) => <Actions key={when} block={block} chart={chart} state={state} when={when} act={act} />)}
          {touching.length > 0 && (
            <div>
              <h3>Transitions here</h3>
              <ul>{touching.map((t) => (
                <li key={t.id}><button type="button" className="sig-link" onClick={() => pick(t.id)}>{t.from === state.id ? (t.to === state.id ? 'to itself' : `to ${nameIn(block, t.to)}`) : `from ${nameIn(block, t.from)}`}</button>{t.condition !== undefined && ` [${t.condition}]`}</li>
              ))}</ul>
            </div>
          )}
          <Editing>
            <div className="row">
              <button type="button" className="btn" onClick={onAddInside}>Add state inside</button>
              <button type="button" className="btn" onClick={onAddTransition}>Add transition from here</button>
              <button type="button" className="btn danger" onClick={onRemove}>Remove state</button>
            </div>
          </Editing>
        </div>
      </Panel>
    </section>
  );
}

/** What a transition does that its line alone may not say, above all where Stateflow does another thing. */
export function meaningOf(block: SoftwareBlock, t: ChartTransition): ReactNode {
  const record = recordOf(block);
  const tree = stateTree(chartOf({ blocks: [block] }, block.id));
  if (!record.states.some((s) => s.id === t.from) || !record.states.some((s) => s.id === t.to)) return 'One of its states is gone.';
  const [from, to] = [nameIn(block, t.from), nameIn(block, t.to)];
  switch (sortOf(tree, t)) {
    case 'self': return `It leaves ${from} and enters it again: exit and entry actions run, and its times start again.`;
    case 'inner': return `An inner transition: it does not leave ${from}. It is looked at only when no transition that leaves ${from} is true, after the during actions of ${from}.`;
    case 'to outer': return `It stays inside ${to}: ${to} is not left, its exit and entry actions do not run and its times go on. ${to} starts again at its default transition. In Stateflow an arrow to the outer edge would leave ${to} too: for that, draw a transition from ${to} to itself.`;
    default: return `It leaves ${from}.${tree.children(t.from).length ? ` It can be taken from each state inside ${from}.` : ''}`;
  }
}

export function TransitionInspector({ block, chart, t, act, findings, conditionRef, onRemove }: Common & { t: ChartTransition; conditionRef: RefObject<HTMLInputElement | null>; onRemove: () => void }) {
  const { project } = useProject();
  const record = recordOf(block);
  const tree = stateTree(chartOf({ blocks: [block] }, block.id));
  const sort = sortOf(tree, t);
  const among = record.transitions.filter((x) => x.from === t.from && (sortOf(tree, x) === 'inner') === (sort === 'inner')).sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));
  const states: [string, string][] = [...record.states].sort((a, b) => a.name.localeCompare(b.name)).map((s) => [s.id, s.name]);
  const gone = (id: string): [string, string][] => (states.some(([v]) => v === id) ? states : [[id, 'a state that is gone'], ...states]);
  const named = `the transition from ${nameIn(block, t.from)} to ${nameIn(block, t.to)}`;
  /** As the numbers would be kept: a number that is typed now is in the unit of its port. */
  const check = (draft: string) => {
    const tried = setCondition(project, block.id, t.id, draft);
    const next = 'refused' in tried ? project : tried.project;
    return checkCondition(draft, chartOf(next, block.id).transitions.find((x) => x.id === t.id)?.units, chart.ports);
  };
  return (
    <section aria-label="Selected transition">
      <Panel title={`Transition from ${nameIn(block, t.from)} to ${nameIn(block, t.to)}`}>
        <div className="ct-form">
          <Findings findings={findings} />
          <p className="ct-note">{meaningOf(block, t)}</p>
          {alwaysTrue(t) && <p className="ct-note"><strong>Always true:</strong> it has no condition, so it is taken as soon as it is looked at.</p>}
          <Editing>
            <div className="ct-form">
              <ConditionInput key={t.id} form={IN_INSPECTOR} name="Condition" inputRef={conditionRef} value={t.condition ?? ''} words={completions(chart)} check={check}
                onDo={(text) => act(`Set the condition of ${named}`, (p) => setCondition(p, block.id, t.id, text))}
                onConfirm={() => act(`Confirmed the numbers of ${named}`, (p) => confirmCondition(p, block.id, t.id))} />
              <Field label="Description" value={t.description ?? ''} onDo={(text) => act(`Changed the description of ${named}`, (p) => setDescription(p, block.id, t.id, text))} />
              <Field label={`Order among the ${sort === 'inner' ? `inner transitions of ${nameIn(block, t.from)}` : `transitions that leave ${nameIn(block, t.from)}`}, of which there ${among.length === 1 ? 'is 1' : `are ${among.length}`}. 1 is looked at first`} value={String(t.order)}
                onDo={(text) => act(`Set the order of ${named}`, (p) => setTransitionOrder(p, block.id, t.id, Number(text)))} />
              <Choice label="From" value={t.from} options={gone(t.from)} onDo={(from) => act(`Moved the start of ${named}`, (p) => setEnds(p, block.id, t.id, { from }))} />
              <Choice label="To" value={t.to} options={gone(t.to)} onDo={(to) => act(`Moved the end of ${named}`, (p) => setEnds(p, block.id, t.id, { to }))} />
              <button type="button" className="btn danger" onClick={onRemove}>Remove transition</button>
            </div>
          </Editing>
        </div>
      </Panel>
    </section>
  );
}
