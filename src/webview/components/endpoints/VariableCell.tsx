import { Fragment, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ICONS, type Cell } from '../../lib/bindings/cells';
import { standingAt } from '../../lib/bindings/configurations';
import { usableHere } from '../../lib/bindings/entry';
import { isObserver } from '../../lib/bindings/edit';
import { isDiscrete, isNoPath, rowText } from '../../lib/bindings/rows';
import type { TableCell } from '../../lib/bindings/table';
import { nameText, type Waiting } from '../../lib/bindings/waiting';
import type { Project } from '../../model/types';
import { DraftInput } from '../bindings/DraftInput';
import { boxAt } from '../bindings/useDrafts';
import { ClosestNames, missingFrom } from './ClosestNames';
import { WaitingNames, type ActOnNames } from '../bindings/WaitingNames';
import { Editing } from '../readOnly/Editing';
import type { VariableEditing } from './useVariableEditing';

/** What the paths of a cell are called in the label of its box: the signal, and which path where it has several and the cell is of one. */
const calledIn = ({ rows, all }: TableCell): string => rowText(rows[0]) + (rows[0].among > 1 && (all.length > rows.length || rows[0].role === 'Receives') ? ` by ${rows[0].where}` : '');

/** Of several paths with one name, the one that has something to say. */
const worstOf = (cells: Cell[]): Cell => cells.find((x) => x.state === 'problem') ?? cells.find((x) => x.state === 'unchecked') ?? cells.find((x) => x.state === 'needed') ?? cells[0];

const NOT_HERE = { hardware: 'is hardware there', off: 'is off there', other: 'runs as another endpoint there' };
/** Why no name is asked for, where the configurations that use the endpoint do not run this LRU as it. */
export function notHere(p: Project, target: string, device: string): string | undefined {
  const lru = p.devices.find((d) => d.id === device);
  const at = standingAt(p, target, lru?.uid ?? device);
  return at === 'runs' || at === 'unused' ? undefined : `${device} ${NOT_HERE[at]}`;
}

/** A long name goes on to the next line after a dot or an underscore, and within a word only where that is not enough. */
const Breaks = ({ of }: { of: string }) => of.split(/(?<=[._])/).map((x, i) => <Fragment key={i}>{i > 0 && <wbr />}{x}</Fragment>);

/** Names that are on no path: which they are, and on demand the paths that each could be for. */
function Waits({ project, waiting, onAct }: { project: Project; waiting: Waiting[]; onAct: ActOnNames }) {
  const [open, setOpen] = useState(false);
  const names = waiting.map((x) => nameText(x.record)).join(', ');
  // Where nothing carries the signal, the name can only go to another one, or away.
  const carried = waiting.some((x) => x.choices.length);
  const act = open ? 'Close' : carried ? 'Assign…' : 'Move or remove…';
  return (
    <div className="ep-waits">
      {open ? <WaitingNames project={project} waiting={waiting} onAct={onAct} inCell />
        : <span className="bd-detail"><span className="mono">{names}</span> {carried ? `${waiting.length === 1 ? 'is' : 'are'} not assigned to a path yet` : `${waiting.length === 1 ? 'waits' : 'wait'}: nothing carries this signal here yet`}</span>}
      <Editing><button type="button" className="jump" aria-expanded={open} aria-label={`${act} ${names}`} onClick={() => setOpen(!open)}>{act}</button></Editing>
    </div>
  );
}

/**
 * The variable that one endpoint has for a signal at an LRU: what the pages of LRUs and those of endpoints both show, and
 * where a name is typed. Its state is that of the cell on Signal bindings.
 */
export function VariableCell({ of, edit }: { of: TableCell; edit: VariableEditing }) {
  const { project: p, open, setOpen } = edit;
  const { column, rows, all } = of;
  const [row] = rows;
  const others = all.filter((x) => !rows.includes(x));
  const field = column.fields[0];
  const cell = worstOf(rows.map((x) => edit.cellOf(x, column)));
  const what = calledIn(of);
  const start = (name: string, seed?: string) => setOpen({ row: row.key, col: column.key, field: name, ...(seed === undefined ? {} : { seed }) });
  const waiting = edit.waitingFor(of);

  if (open?.row === row.key && open.col === column.key) {
    const at = column.fields.find((f) => f.key === open.field)!;
    const isName = at.key === field.key;
    return (
      <DraftInput
        key={at.key} autoFocus className="bd-in mono" aria-label={`${isName ? column.name : `${at.label}, ${column.name}`} for ${what}`} place={boxAt(row.device, row.key, column.key, at.key)}
        list={isName ? undefined : `ep-${at.key}`} value={column.read(p, row, at.key)} seed={open.seed} onFocus={open.seed === undefined ? (e) => e.target.select() : undefined}
        refusal={(v) => (isName ? edit.refusalOf(of, v) : column.write(p, row, at.key, v).refused)}
        onCommit={(v) => (isName ? edit.enter(of, v) : edit.commit(of, at.key, v))}
        onBlurred={() => setOpen(undefined)} onLeave={() => edit.leave(of)}
      />
    );
  }
  // A name that is on no path is said once for a signal that is sent: in the first cell without a name, or in the first of all.
  const first = all.find((x) => !column.read(p, x, field.key)) ?? all[0];
  const isFor = (x: Waiting) => !x.choices.length || (x.free.length ? x.free : x.choices).some((c) => c.key === row.path?.key);
  const waits = row.role === 'Receives' ? waiting.filter(isFor) : first === row ? waiting : [];
  const wait = waits.length > 0 && <Waits project={p} waiting={waits} onAct={edit.act} />;

  if (isNoPath(row)) return wait || <span className="muted">No path yet</span>;
  if (cell.say && !cell.path && isDiscrete(row)) return <span className="muted" title={cell.say}><span aria-hidden="true">{ICONS.unneeded}</span> <span className="bd-note">{cell.note}</span></span>;
  const typing = { onKeyDown: (e: KeyboardEvent) => { if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); start(field.key, e.key); } } };

  if (!cell.path) {
    const from = usableHere(p, row, others, column);
    if (from) {
      const name = column.read(p, from, field.key);
      return (
        <Editing>
          <button type="button" data-too="" className="btn primary ep-too" onClick={() => edit.useToo(from, of)}>Use {name} here too<span className="sr-only">, {column.name} for {what}</span></button>
          <button type="button" className="btn quiet ep-too" onClick={() => start(field.key)} {...typing}>Another name here…<span className="sr-only"> {column.name} for {what}</span></button>
          <span className="bd-detail">{row.device} sends this signal by {all.length === 2 ? 'two' : all.length} paths. Each path has its own name, so say it once.</span>
          {wait}
        </Editing>
      );
    }
    const away = cell.state === 'needed' ? undefined : notHere(p, column.target, row.device);
    return (
      <>
        <Editing>
          <button type="button" className={`ep-name ${cell.state === 'needed' ? 'ep-open' : away ? 'ep-away' : 'ep-add'}`} title={away && `${away}. A name can be typed all the same.`} onClick={() => start(field.key)} {...typing}>
            {away ? <><span aria-hidden="true">{ICONS.unneeded}</span><span className="sr-only">No variable. {away}</span></> : '+ Add variable'}<span className="sr-only">, {column.name} for {what}</span>
          </button>
        </Editing>
        {wait}
        {!away && !wait && <span className="bd-detail">{row.among > 1 && row.role === 'Receives' ? 'A receiver needs a name for each path' : others.length && isObserver(p, column.target) ? 'A recorder needs a name for each path' : `No ${column.name} variable yet`}</span>}
      </>
    );
  }
  const apart = others.length > 0 && others.every((x) => column.read(p, x, field.key));
  const lost = missingFrom(p, column, row);
  const facts: ReactNode[] = isDiscrete(row) ? [] : (['type', 'unit'] as const).filter((f) => column.fields.some((x) => x.key === f)).flatMap((f) => {
    const value = column.read(p, row, f);
    // Flight software without a unit is in that of the ICD.
    if (!value && f === 'unit' && !(column.apart && row.signal.unit)) return [];
    return [<button key={f} type="button" className="ep-fact" title={`Change the ${f}`} onClick={() => start(f)}>{value || `State the ${f}`}<span className="sr-only">, the {f} of {cell.path} in {column.name} for {what}</span></button>];
  });
  if (column.details.includes('requirement') && column.read(p, row, 'requirement')) facts.push(<span key="r" className="mono">{column.read(p, row, 'requirement')}</span>);
  if (rows.length > 1) facts.push(<span key="n">same name on {rows.length === 2 ? 'both' : `all ${rows.length}`} paths</span>);
  else if (apart) facts.push(<span key="n">a name for each path</span>);
  return (
    <>
      <Editing>
        <button type="button" className="ep-name ep-has" onClick={() => start(field.key)} {...typing}>
          <span className={'bd-state ' + cell.state} aria-hidden="true">{ICONS[cell.state]}</span> <span className="mono ep-path"><Breaks of={cell.path} /></span><span className="sr-only">, {column.name} for {what}</span>
        </button>
        {facts.length > 0 && <span className="bd-detail">{facts.map((x, i) => <Fragment key={i}>{i > 0 && ' · '}{x}</Fragment>)}</span>}
      </Editing>
      {cell.note && !cell.note.endsWith('not stated') && <span className={'bd-note ' + cell.state} title={cell.say}>{cell.note}</span>}
      {lost && <ClosestNames key={lost.name} folded list={lost.list} name={lost.name} of={what} onTake={(x) => edit.enter(of, x)} />}
      {wait}
    </>
  );
}
