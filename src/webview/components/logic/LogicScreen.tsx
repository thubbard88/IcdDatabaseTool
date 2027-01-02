import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { blockById, portById } from '../../../core/blocks/find';
import { removePort, type Result } from '../../../core/blocks/edit';
import { addElement, elementsOf, joinLogic, removeElements, removeLogicLine, type End } from '../../../core/blocks/logic/edit';
import { logicOf } from '../../../core/blocks/logic/record';
import { logicFaults, prepare } from '../../../core/blocks/logic/rules';
import { stepTimeOf } from '../../../core/blocks/order';
import { blockChain, shownItem } from '../../../core/targets';
import type { Project, SoftwareBlock } from '../../../core/model/types';
import { cameBack, Go, select as choose } from '../../lib/router';
import { useView } from '../../lib/useView';
import { useProject } from '../../model/store';
import { Columns, Page, PageHead, Panel } from '../ui';
import { Editing, useReadOnly } from '../readOnly/Editing';
import type { Editor } from '../canvas/Canvas';
import { Menu, type MenuItem } from '../canvas/Menu';
import type { Removal } from '../blocks/editing';
import { ConfirmRemoval } from '../blocks/Forms';
import { Properties } from '../blocks/Properties';
import { BlockFields, PortFields } from './BlockForms';
import { LogicCanvas } from './Diagram';
import { drawLogic } from './drawing';
import { type Act, ElementForm } from './ElementForm';
import { LogicLists } from './Lists';
import { Palette } from './Palette';
import { arranged, moved, withPlaces } from './places';
import { type Shown, TryIt } from './TryIt';
import { namesIn, portWords } from './words';
import '../blocks/diagram.css';
import './logic.css';

/**
 * One logic block on the screen Blocks (issue 450): its diagram or lists, the elements to place, the values of what is
 * selected, and "Try it". It knows no element: all comes from the definitions.
 */

const LEDE = 'The logic diagram of one block. Place elements, join them, and try what comes out step by step. Logic blocks use a closed list of elements.';
const NEAR = /^(.*)\.(\d+|out)$/;

export function LogicScreen({ block, item: asked }: { block: SoftwareBlock; item?: string }) {
  const { project, current, update } = useProject();
  const readOnly = useReadOnly();
  const [view, setView] = useView<{ list?: boolean; types?: boolean }>('blocks', {});
  const names = useMemo(() => namesIn(project, block), [project, block]);
  const logic = useMemo(() => logicOf(project, block.id), [project, block.id]);
  const dt = stepTimeOf(project, block.id);
  const faults = useMemo(() => logicFaults(logic, dt), [logic, dt]);
  const marked = useMemo(() => new Map(faults.flatMap((f) => f.about.map((id) => [id, `Error: ${f.text}`] as const))), [faults]);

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
  const [said, setSaid] = useState<{ text: string; refused?: boolean }>();
  const [removal, setRemoval] = useState<Removal>();
  const [menu, setMenu] = useState<{ id: string; at: { x: number; y: number } }>();
  const [move, setMove] = useState<{ ids: string[]; dx: number; dy: number }>();
  const [values, setValues] = useState<ReadonlyMap<string, string>>();
  const [focus, setFocus] = useState<{ id?: string; source?: boolean }>();
  const main = useRef<HTMLDivElement>(null);
  const aside = useRef<HTMLDivElement>(null);
  const here = useRef<HTMLSpanElement>(null);

  useEffect(() => { if (!cameBack()) here.current?.focus(); }, []);
  useEffect(() => {
    if (!focus) return;
    if (focus.source) { aside.current?.querySelector<HTMLElement>('[name="first-source"]')?.focus(); return; }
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
    const done = update((p) => {
      const r = edit(withPlaces(p, block.id));
      if ('refused' in r) { made = { why: r.refused }; return p; }
      made = { id: r.id };
      return r.project;
    });
    if (!done) return { why: 'This change was not made. See the top of the page.' };
    if (made.why === undefined) setSaid({ text: `${what}. Undo takes it back.` });
    return made;
  };
  const act: Act = (what, edit) => make(what, edit).why;
  const tell = (why: string | undefined) => { if (why !== undefined) setSaid({ text: why, refused: true }); };

  const place = (kind: string) => {
    const made = make('Placed an element', (p) => addElement(p, block.id, kind));
    setRefused(made.why);
    if (made.why !== undefined) return;
    setPalette(false);
    selectItem(made.id);
    const name = namesIn(current(), blockById(current(), block.id)!).get(made.id!);
    setSaid({ text: `Placed ${name}. Undo takes it back.` });
    setFocus({ id: made.id });
  };

  const done = () => { setRemoval(undefined); selectItem(undefined); setFocus({}); };
  const carryOut = (r: Removal) => { tell(act(`Removed ${r.what}`, r.edit)); done(); };
  /** Removes an element or a port. Where lines go with it, it asks first. */
  const remove = (id: string) => {
    if (logic.lines.some((l) => l.id === id)) { tell(act('Removed the line', (p) => removeLogicLine(p, block.id, id))); done(); return; }
    const isPort = !!portById(current(), id);
    const edit = (p: Project) => (isPort ? removePort(p, id) : removeElements(p, block.id, [id]));
    const r = edit(current());
    if ('refused' in r) { tell(r.refused); return; }
    const next: Removal = { what: `${isPort ? 'port' : 'element'} ${names.get(id)}`, edit, gone: r.gone ?? [] };
    if (next.gone.some((g) => g.what === 'line')) setRemoval(next); else carryOut(next);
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

  /** To the choice of where the selection comes from. */
  const toSource = (id: string) => { selectItem(id); setFocus({ source: true }); };

  const menuItems = (id: string): MenuItem[] => [
    ...(elements.some((e) => e.id === id) || block.ports.some((x) => x.id === id && x.direction === 'out') ? [{ label: 'Join from…', onDo: () => toSource(id) }] : []),
    { label: logic.lines.some((l) => l.id === id) ? 'Remove line' : block.ports.some((x) => x.id === id) ? 'Remove port' : 'Remove element', onDo: () => remove(id) },
  ];

  const editor: Editor = readOnly ? {} : {
    onMenu: (id, at) => setMenu({ id: NEAR.test(id) && !logic.lines.some((l) => l.id === id) ? NEAR.exec(id)![1] : id, at }),
    onKey: (key, id) => {
      if (key === 'Delete' || key === 'Backspace') remove(id);
      else if (key === 'j' || key === 'J') toSource(id);
      else return false;
      return true;
    },
    movedWith: (id) => (elements.some((e) => e.id === id) ? [id] : undefined),
    onDrag: setMove,
    onDrop: ({ ids, dx, dy }) => {
      tell(act(`Moved ${names.get(ids[0])}`, (p) => ({ project: moved(p, block.id, ids[0], dx, dy) })));
      setFocus({ id: ids[0] });
    },
    onJoin: join,
  };

  const types = view.types !== false;
  const shownNow = useMemo(() => (view.list ? undefined : drawLogic(project, block, { types, values })), [project, block, types, values, view.list]);
  const drawing = shownNow && move
    ? drawLogic(moved(project, block.id, move.ids[0], move.dx, move.dy), block, { types, values }, undefined, shownNow.arrangement)
    : shownNow;

  const shows = useMemo((): Shown[] => {
    const { shapes } = prepare(logic);
    return [
      ...elements.map((e) => ({ label: names.get(e.id)!, source: { element: e.id }, shape: shapes.get(e.id) })),
      ...logic.inputs.map((x) => ({ label: x.name, source: { port: x.id }, shape: x.type })),
    ];
  }, [logic, elements, names]);
  const onValues = useCallback((next: ReadonlyMap<string, string> | undefined) => setValues((was) => (next === undefined && was === undefined ? was : next)), []);

  const way = blockChain(project, block.id);
  let form;
  if (element) form = <ElementForm key={element.id} block={block} element={element} names={names} faults={faults} dt={dt} act={act} onRemove={remove} />;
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
        <div className="row" role="group" aria-label="Change the diagram">
          <Editing>
            <button type="button" className="btn primary" aria-expanded={palette} onClick={() => { setPalette(!palette); setRefused(undefined); }}>Add element</button>
            {elements.length > 0 && <button type="button" className="btn" onClick={() => tell(act('Arranged all elements', (p) => ({ project: arranged(p, block.id) })))}>Arrange</button>}
          </Editing>
          <button type="button" className="btn" onClick={() => selectItem(undefined)}>Block and ports</button>
        </div>
        {said && <p className={said.refused ? 'bk-why' : 'secondary'} role={said.refused ? 'alert' : 'status'}>{said.text}</p>}
      </div>
      {removal && <ConfirmRemoval removal={removal} onClose={() => setRemoval(undefined)} onDo={() => carryOut(removal)} />}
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
                      {drawing!.partly && <p className="callout warn">The diagram cannot show all lines. The list has all of them.</p>}
                      <LogicCanvas drawing={drawing!} item={item} faults={marked} editor={editor} label={`Logic diagram of ${block.name}`} types={types} onShow={(choice) => setView({ ...view, ...choice })} onSelect={pick} />
                    </>
                  )
              )}
              {faults.length > 0 && (
                <Panel title={faults.length === 1 ? '1 error' : `${faults.length} errors`}>
                  <ul>
                    {faults.map((f) => {
                      const at = f.about.find((id) => elements.some((e) => e.id === id) || block.ports.some((x) => x.id === id));
                      return <li key={f.text}>{f.text}{at && <> <button type="button" className="sig-link" onClick={() => { selectItem(at); setFocus({ id: at }); }}>Show {names.get(at)}</button></>}</li>;
                    })}
                  </ul>
                </Panel>
              )}
              <Panel title="Try it">
                {faults.length > 0
                  ? <p className="secondary">It can run when the diagram has no errors.</p>
                  : !elements.length && !block.ports.length
                    ? <p className="secondary">There is nothing to run yet.</p>
                    : <TryIt logic={logic} dt={dt ?? 1} shows={shows} onValues={onValues} />}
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
