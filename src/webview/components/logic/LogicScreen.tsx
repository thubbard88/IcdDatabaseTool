import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { blockById, portById, portsInOrder } from '../../../core/blocks/find';
import { removePort, type Result } from '../../../core/blocks/edit';
import { addElement, elementsOf, joinLogic, portCount, removeElements, removeLogicLine, type End } from '../../../core/blocks/logic/edit';
import { logicOf } from '../../../core/blocks/logic/record';
import { logicFaults, prepare } from '../../../core/blocks/logic/rules';
import type { DataType, Source } from '../../../core/blocks/logic/types';
import { stepTimeOf } from '../../../core/blocks/order';
import { blockChain, shownItem } from '../../../core/targets';
import type { Project, SoftwareBlock } from '../../../core/model/types';
import { cameBack, Go, select as choose } from '../../lib/router';
import { applied } from '../../lib/openEdits';
import { useView } from '../../lib/useView';
import { useProject } from '../../model/store';
import { Columns, Page, PageHead, Panel } from '../ui';
import { Editing, useReadOnly } from '../readOnly/Editing';
import type { Editor } from '../canvas/Canvas';
import { Menu, type MenuItem } from '../canvas/Menu';
import type { Removal } from '../blocks/editing';
import { ConfirmRemoval } from '../blocks/Forms';
import { Properties } from '../blocks/Properties';
import { FilesSign } from '../blocks/source/BlockSource';
import { BlockFields, PortFields } from './BlockForms';
import { LogicCanvas } from './Diagram';
import { drawLogic } from './drawing';
import { type Act, ElementForm } from './ElementForm';
import { FIELD } from './Field';
import { LogicLists } from './Lists';
import { Palette } from './Palette';
import { arranged, moved, movedIn, withPlaces } from './places';
import { type Shown, TryIt } from './TryIt';
import { elementName, namesIn, portWords, shapeWords } from './words';
import '../blocks/diagram.css';
import './logic.css';

/**
 * One logic block on the screen Blocks (issue 450): its diagram or lists, the elements to place, the values of what is
 * selected, and "Try it". It knows no element: all comes from the definitions.
 */

const LEDE = 'The logic diagram of one block. Place elements, join them, and try what comes out step by step. Logic blocks use a closed list of elements.';
const CHANGE = 'Change';
const NEAR = /^(.*)\.(\d+|out)$/;

export function LogicScreen({ block, item: asked }: { block: SoftwareBlock; item?: string }) {
  const { project, current, update, newStep } = useProject();
  const readOnly = useReadOnly();
  const [view, setView] = useView<{ list?: boolean; types?: boolean }>('blocks', {});
  const names = useMemo(() => namesIn(project, block), [project, block]);
  // The ports in the order of the picture, which means nothing to the evaluator. Made anew only when the block or a type changes, so a move or an edit elsewhere does not begin "Try it" again.
  const { blockTypes } = project;
  const logic = useMemo(() => logicOf({ blocks: [{ ...block, ports: portsInOrder(block) }], blockTypes }, block.id), [block, blockTypes]);
  const dt = stepTimeOf(project, block.id);
  const faults = useMemo(() => logicFaults(logic, dt), [logic, dt]);
  const marked = useMemo(() => {
    const all = new Map<string, string>();
    for (const f of faults) for (const id of f.about) all.set(id, `${all.has(id) ? `${all.get(id)} ` : 'Error: '}${f.text}`);
    return all;
  }, [faults]);

  const elements = elementsOf(block);
  // A line has the ID of the port that it ends at.
  const line = asked === undefined ? undefined : logic.lines.find((l) => l.id === asked);
  const element = elements.find((e) => e.id === asked);
  const port = asked === undefined ? undefined : block.ports.find((x) => x.id === asked && !x.call);
  const item = element || port || line ? asked : undefined;
  // An address can select what another block shows.
  const found = asked === undefined || item !== undefined ? undefined : shownItem(project, asked, block.id);
  const elsewhere = found && found.in !== block.id && found.block.id !== block.id ? found : undefined;

  const [palette, setPalette] = useState(false);
  const [refused, setRefused] = useState<string>();
  /** `of`: the project that the act made. In another one, "Undo takes it back" is no longer so. */
  const [told, setSaid] = useState<{ text: string; refused?: boolean; of?: Project }>();
  const said = told?.of === undefined || told.of === project ? told : undefined;
  /** `again`: what goes with it is not what was shown before, as the project changed meanwhile. */
  const [removal, setRemoval] = useState<{ removal: Removal; again?: boolean }>();
  const [menu, setMenu] = useState<{ id: string; at: { x: number; y: number } }>();
  const [move, setMove] = useState<{ ids: string[]; dx: number; dy: number }>();
  const [values, setValues] = useState<ReadonlyMap<string, string>>();
  /** `source`: the in port whose choice of where it comes from gets the keyboard. */
  const [focus, setFocus] = useState<{ id?: string; source?: number }>();
  const main = useRef<HTMLDivElement>(null);
  const aside = useRef<HTMLDivElement>(null);
  const here = useRef<HTMLSpanElement>(null);

  useEffect(() => { if (!cameBack()) here.current?.focus(); }, []);
  useEffect(() => {
    if (!focus) return;
    if (focus.source) { aside.current?.querySelector<HTMLElement>(`[name="source-${focus.source}"]`)?.focus(); return; }
    const at = main.current;
    const found = focus.id === undefined ? undefined : at?.querySelector<HTMLElement>(`[data-key$=" ${focus.id}"]`);
    (found ?? at?.querySelector<HTMLElement>('.cv-scroll') ?? here.current)?.focus();
  }, [focus]);

  const selectItem = (id: string | undefined) => choose({ block: block.id, ...(id === undefined ? {} : { item: id }) });
  /** A click on the mark of a port means the line there, or else the element. */
  const pick = (id: string | undefined) => {
    const near = id === undefined ? undefined : NEAR.exec(id);
    selectItem(near && !logic.lines.some((l) => l.id === id) ? near[1] : id);
  };

  /** One act of a person: one edit, so one step of Undo. The first one inside the block stores the places too. */
  const make = (what: string, edit: (p: Project) => Result): { why?: string; id?: string } => {
    const tried = edit(current());
    if ('refused' in tried) return { why: tried.refused };
    if (tried.project === current()) return {};
    let made: { why?: string; id?: string } = {};
    newStep();
    const done = update((p) => {
      const r = edit(withPlaces(p, block.id));
      if ('refused' in r) { made = { why: r.refused }; return p; }
      made = { id: r.id };
      return r.project;
    });
    if (!done) return { why: 'This change was not made. See the top of the page.' };
    if (made.why === undefined) setSaid({ text: `${what}. Undo takes it back.`, of: current() });
    return made;
  };
  const act: Act = (what, edit) => make(what, edit).why;
  /** As `act`, but where lines would go with the change, they are shown first. */
  const changeOf = (p: Project, what: string, edit: (q: Project) => Result): Removal | { refused: string } => {
    const r = edit(p);
    if ('refused' in r) return r;
    return {
      title: 'Lines go with this change', button: CHANGE, said: what, edit, gone: r.gone ?? [],
      again: (q) => { const now = changeOf(q, what, edit); return 'refused' in now ? undefined : now; },
    };
  };
  const ask: Act = (what, edit) => {
    const change = changeOf(current(), what, edit);
    if ('refused' in change) return change.refused;
    if (!change.gone.some((g) => g.what === 'line')) return act(what, edit);
    setRemoval({ removal: change });
    return undefined;
  };
  const tell = (why: string | undefined) => { if (why !== undefined) setSaid({ text: why, refused: true }); };

  const place = (kind: string) => {
    const made = make('Placed an element', (p) => addElement(p, block.id, kind));
    setRefused(made.why);
    if (made.why !== undefined) return;
    setPalette(false);
    selectItem(made.id);
    const name = namesIn(current(), blockById(current(), block.id)!).get(made.id!);
    setSaid({ text: `Placed ${name}. Undo takes it back.`, of: current() });
    setFocus({ id: made.id });
  };

  const done = () => {
    // What was typed for something that is removed goes with it, so nothing is asked about it.
    const left = blockById(current(), block.id);
    if (item !== undefined && left && !logicOf(current(), block.id).lines.some((l) => l.id === item) && ![...elementsOf(left), ...left.ports].some((x) => x.id === item)) applied(FIELD);
    setRemoval(undefined); selectItem(undefined); setFocus({});
  };
  /** What removing an element or a port takes with it. Undefined: it is not there any more. */
  const removalOf = (p: Project, id: string): Removal | { refused: string } | undefined => {
    const isPort = !!portById(p, id);
    if (!isPort && !elementsOf(blockById(p, block.id) ?? block).some((e) => e.id === id)) return undefined;
    const edit = (q: Project) => (isPort ? removePort(q, id) : removeElements(q, block.id, [id]));
    const r = edit(p);
    if ('refused' in r) return r;
    const what = `${isPort ? 'port' : 'element'} ${namesIn(p, blockById(p, block.id)!).get(id)}`;
    return {
      title: `Remove ${what}?`, button: 'Remove', said: `Removed ${what}`, edit, gone: r.gone ?? [],
      again: (q) => { const now = removalOf(q, id); return now && !('refused' in now) ? now : undefined; },
    };
  };
  const carryOut = (r: Removal) => {
    // No more goes than was shown. Somebody else may have joined a line to it since.
    const now = r.again(current());
    if (!now) { tell('That is not there any more.'); done(); return; }
    if (now.gone.map((g) => g.text).join('\n') !== r.gone.map((g) => g.text).join('\n')) { setRemoval({ removal: now, again: true }); return; }
    tell(act(now.said, now.edit));
    // A change, unlike a removal, leaves the selection where it is.
    if (now.button === CHANGE) setRemoval(undefined); else done();
  };
  /** Removes a line, an element or a port. Where lines go with it, it asks first. */
  const remove = (id: string) => {
    if (logicOf(current(), block.id).lines.some((l) => l.id === id)) { tell(act('Removed the line', (p) => removeLogicLine(p, block.id, id))); done(); return; }
    const next = removalOf(current(), id);
    if (!next) return;
    if ('refused' in next) { tell(next.refused); return; }
    if (next.gone.some((g) => g.what === 'line')) setRemoval({ removal: next }); else carryOut(next);
  };

  const join = (a: string, b: string) => {
    const source = (x: string) => (x.endsWith('.out') ? x.slice(0, -4) : block.ports.some((y) => y.id === x && y.direction === 'in') ? x : undefined);
    const end = (x: string): End | undefined => {
      const near = /^(.*)\.(\d+)$/.exec(x);
      if (near) return { element: near[1], at: Number(near[2]) };
      return block.ports.some((y) => y.id === x && y.direction === 'out') ? { port: x } : undefined;
    };
    const [from, to] = source(a) !== undefined ? [source(a), end(b)] : [source(b), end(a)];
    if (from === undefined || !to) { tell('A line goes from an in port or an element to a port of an element or an out port.'); return; }
    const toName = 'port' in to ? names.get(to.port) : `${portWords(elements.find((e) => e.id === to.element)!, to.at)} of ${names.get(to.element)}`;
    tell(act(`Joined ${names.get(from)} to ${toName}`, (p) => joinLogic(p, block.id, from, to)));
  };

  /** To the choice of where an element or an out port comes from. For a line: that of the port that it ends at. */
  const toSource = (id: string) => {
    const end = logic.lines.find((l) => l.id === id)?.to;
    const at = end && 'element' in end ? end : { element: id, at: 1 };
    const e = elements.find((x) => x.id === at.element);
    if (e ? !portCount(e) : block.ports.some((x) => x.id === id && x.direction === 'in')) { tell(`${names.get(id)} has no in port, so no line ends there.`); return; }
    selectItem(at.element);
    setFocus({ source: at.at });
  };

  const menuItems = (id: string): MenuItem[] => [
    ...(elements.some((e) => e.id === id && portCount(e)) || block.ports.some((x) => x.id === id && x.direction === 'out') ? [{ label: 'Join from…', onDo: () => toSource(id) }] : []),
    { label: logic.lines.some((l) => l.id === id) ? 'Remove line' : block.ports.some((x) => x.id === id) ? 'Remove port' : 'Remove element', onDo: () => remove(id) },
  ];

  /** A selected line that ends at this element: the keys at the element are for it, and never for the whole element. */
  const meant = (id: string) => (line && line.id.startsWith(`${id}.`) ? line.id : id);

  // Without the right to edit, a move that was under way is still put back.
  const editor: Editor = readOnly ? { onDrag: setMove } : {
    onMenu: (id, at) => setMenu({ id: NEAR.test(id) && !logic.lines.some((l) => l.id === id) ? NEAR.exec(id)![1] : id, at }),
    onKey: (key, id) => {
      if (key === 'Delete' || key === 'Backspace') remove(meant(id));
      else if (key === 'j' || key === 'J') toSource(meant(id));
      else return false;
      return true;
    },
    movedWith: (id) => (elements.some((e) => e.id === id) ? [id] : undefined),
    onDrag: setMove,
    onDrop: ({ ids, dx, dy }) => {
      // Somebody else may have removed it meanwhile.
      if (!elementsOf(blockById(current(), block.id) ?? block).some((e) => e.id === ids[0])) { tell('What was moved is not there any more.'); return; }
      tell(act(`Moved ${names.get(ids[0])}`, (p) => ({ project: moved(p, block.id, ids[0], dx, dy) })));
      setFocus({ id: ids[0] });
    },
    onJoin: join,
  };

  const types = view.types !== false;
  const shownNow = useMemo(() => (view.list ? undefined : drawLogic(project, block, { types, values })), [project, block, types, values, view.list]);
  const drawing = shownNow && move && !readOnly
    ? drawLogic(project, block, { types, values }, movedIn(shownNow, move.ids[0], move.dx, move.dy), shownNow.arrangement)
    : shownNow;

  const shows = useMemo((): Shown[] => {
    // In ports first, then the elements in the order in which they are worked out, then what the block gives.
    const { shapes, elements: inOrder, ends } = prepare(logic);
    const row = (label: string, what: string, source: Source, shape: DataType | undefined): Shown => ({ label, what, source, shape, type: shapeWords(project, shape) });
    return [
      ...logic.inputs.map((x) => row(x.name, 'in port', { port: x.id }, x.type)),
      ...inOrder.map((e) => row(names.get(e.id)!, elementName(e), { element: e.id }, shapes.get(e.id))),
      ...logic.outputs.flatMap((x) => { const from = ends.get(x.id); return from ? [row(x.name, 'out port', from, x.type)] : []; }),
    ];
  }, [logic, names, project]);
  const onValues = useCallback((next: ReadonlyMap<string, string> | undefined) => setValues((was) => (next === undefined && was === undefined ? was : next)), []);

  const way = blockChain(project, block.id);
  let form;
  if (element) form = <ElementForm key={element.id} block={block} element={element} names={names} faults={faults} dt={dt} act={act} ask={ask} onRemove={remove} />;
  else if (port) form = <PortFields key={port.id} block={block} port={port} names={names} faults={faults} act={act} onRemove={remove} />;
  else if (line) {
    const from = 'port' in line.from ? line.from.port : line.from.element;
    const to = 'port' in line.to ? names.get(line.to.port) : `${portWords(elements.find((e) => e.id === (line.to as { element: string }).element)!, (line.to as { at: number }).at)} of ${names.get(line.to.element)}`;
    form = (
      <div className="bk-edit">
        <p>From {names.get(from) ?? 'something that is gone'} to {to}.</p>
        <Editing><button type="button" className="btn danger" onClick={() => remove(line.id)}>Remove line</button></Editing>
      </div>
    );
  } else form = <BlockFields key={block.id} block={block} act={act} />;

  return (
    <Page>
      <PageHead title="Blocks" lede={LEDE}>
        <div className="row" role="group" aria-label="View">
          <button type="button" className="btn" aria-pressed={!view.list} onClick={() => setView({ ...view, list: false })}>Diagram</button>
          <button type="button" className="btn" aria-pressed={!!view.list} onClick={() => setView({ ...view, list: true })}>List</button>
        </div>
      </PageHead>
      {asked !== undefined && item === undefined && !elsewhere && asked !== block.id && <p className="callout warn" role="alert">What this address selects is not in the project any more.</p>}
      {elsewhere && <p className="callout warn">What is selected is not inside {block.name}. <Go to="blocks" target={{ ...(elsewhere.in === undefined ? {} : { block: elsewhere.in }), item: asked! }}>Show where it is</Go></p>}
      <div className="row bk-top">
        <nav aria-label="Blocks above" className="row">
          <Go to="blocks">Root blocks</Go>
          {way.slice(0, -1).map((b) => <Fragment key={b.id}><span aria-hidden="true">›</span><Go to="blocks" target={{ block: b.id }}>{b.name}</Go></Fragment>)}
          <span aria-hidden="true">›</span>
          <span ref={here} tabIndex={-1} aria-current="location"><strong>{block.name}</strong></span>
        </nav>
        <FilesSign blockId={block.id} />
        <div className="row" role="group" aria-label="Change the diagram">
          <Editing>
            <button type="button" className="btn primary" aria-expanded={palette} onClick={() => { setPalette(!palette); setRefused(undefined); }}>Add element</button>
            {elements.length > 0 && <button type="button" className="btn" onClick={() => tell(act('Arranged all elements', (p) => ({ project: arranged(p, block.id) })))}>Arrange</button>}
          </Editing>
          <button type="button" className="btn" onClick={() => selectItem(undefined)}>Block and ports</button>
        </div>
        {said && <p className={said.refused ? 'bk-why' : 'secondary'} role={said.refused ? 'alert' : 'status'}>{said.text}</p>}
      </div>
      {removal && <ConfirmRemoval removal={removal.removal} again={removal.again} onClose={() => setRemoval(undefined)} onDo={() => carryOut(removal.removal)} />}
      {menu && <Menu label={`Actions for ${names.get(menu.id) ?? 'the line'}`} at={menu.at} items={menuItems(menu.id)} onClose={() => setMenu(undefined)} />}
      <div ref={main} className="bk-main">
        <Columns
          main={(
            <>
              {palette && (
                <div onKeyDown={(e) => { if (e.key === 'Escape') { setPalette(false); here.current?.focus(); } }}>
                  <Panel title="Elements"><Palette onPlace={place} why={refused} /></Panel>
                </div>
              )}
              {view.list ? <LogicLists block={block} names={names} faults={faults} item={item} values={values} onSelect={selectItem} /> : (
                !drawing!.elements.length && !drawing!.edges.length
                  ? <p className="secondary">This logic block is empty. Add ports at the right, and elements with "Add element".</p>
                  : (
                    <>
                      {drawing!.partly && <p className="callout warn">The diagram cannot show all ports and lines. The list has all of them.</p>}
                      <LogicCanvas drawing={drawing!} item={item} faults={marked} editor={editor} label={`Logic diagram of ${block.name}`} types={types} onShow={(choice) => setView({ ...view, ...choice })} onSelect={pick} />
                    </>
                  )
              )}
              {faults.length > 0 && (
                <Panel title={faults.length === 1 ? '1 error' : `${faults.length} errors`}>
                  <ul>
                    {faults.map((f, i) => {
                      const at = f.about.find((id) => elements.some((e) => e.id === id) || block.ports.some((x) => x.id === id));
                      return <li key={i}>{f.text}{at && <> <button type="button" className="sig-link" onClick={() => { selectItem(at); setFocus({ id: at }); }}>Show {names.get(at)}</button></>}</li>;
                    })}
                  </ul>
                </Panel>
              )}
              <Panel title="Try it">
                {faults.length > 0
                  ? <p className="secondary">It can run when the diagram has no errors.</p>
                  : !elements.length && !block.ports.length
                    ? <p className="secondary">There is nothing to run yet.</p>
                    : <TryIt logic={logic} dt={dt} shows={shows} onValues={onValues} />}
              </Panel>
            </>
          )}
          aside={(
            <div ref={aside}>
              {!element && !line && <Properties pick={selectItem} found={port ? { kind: 'port', block, port, in: block.id } : { kind: 'block', block, in: block.parent }} />}
              <section aria-label="Change the selection"><Panel title={element ? names.get(element.id)! : line ? 'Line' : 'Change'}>{form}</Panel></section>
            </div>
          )}
        />
      </div>
    </Page>
  );
}
