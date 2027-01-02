import { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { addBlock, joinPorts, moveBlock, pasteBlocks, removeLine, renameBlock, setOrder, setRate, wrapBlocks, type Copied, type Result } from '../../../core/blocks/edit';
import { blockById, blockOfPort, childrenOf, portById } from '../../../core/blocks/find';
import type { BlockItem } from '../../../core/targets';
import type { Project } from '../../../core/model/types';
import { applied, leaving } from '../../lib/openEdits';
import { navigate, select } from '../../lib/router';
import { askBlocks } from '../../model/blockFiles';
import { useView } from '../../lib/useView';
import { useProject } from '../../model/store';
import { Editing, useReadOnly } from '../readOnly/Editing';
import type { Editor } from '../canvas/Canvas';
import { Menu, type MenuItem } from '../canvas/Menu';
import { draw, type Drawing } from './drawing';
import { EditPanel } from './Edit';
import type { Act } from './Fields';
import { arranged, candidates, destinations, ends, moved, removalOf, starts, takenOut, withPlaces, type Removal } from './editing';
import { AddBlock, Ask, ConfirmRemoval, FORM_KEY, Join, MoveTo } from './Forms';
import { endName, OPENS } from './words';

/** The edits of the screen Blocks: what is open at the moment, and what each act of a person does. */

type Open =
  | { form: 'add' }
  | { form: 'name' | 'rate' | 'order'; id: string }
  /** `again`: what goes with it is not what was shown before, as the project changed meanwhile. */
  | { form: 'remove'; removal: Removal; again?: boolean }
  | { form: 'move'; id: string }
  | { form: 'wrap'; ids: string[] }
  /** `from` or `to` is the end that is chosen. With `block`, the start is one of its out ports. */
  | { form: 'join'; from?: string; to?: string; block?: string };

interface Args {
  /** The open parent. */
  openId?: string;
  item?: string;
  /** What the inspector shows. */
  shown?: BlockItem;
  /** Where the keyboard goes after an edit. */
  main: RefObject<HTMLElement | null>;
}

export interface BlockEditing {
  /** The buttons, and what was said of the last act, which is `status` too. */
  status: ReactNode;
  bar: ReactNode;
  /** The small forms and the menu, above the views. */
  forms: ReactNode;
  /** The values of the selection, to change them. */
  panel: ReactNode;
  marked: ReadonlySet<string>;
  editor: Editor;
  /** The picture while blocks are moved. */
  preview: (drawing: Drawing) => Drawing;
  onSelect: (id: string | undefined, more: boolean) => void;
  /** Copy, paste and duplicate by Ctrl or Command with C, V and D, on the diagram and in a table. */
  onKeyDown: (e: KeyboardEvent) => void;
  /** An edit of what is not on the diagram, such as a type. */
  act: Act;
}

const NONE: ReadonlySet<string> = new Set();

export function useBlockEditing({ openId, item, shown, main }: Args): BlockEditing {
  const { project, current, update, newStep } = useProject();
  const readOnly = useReadOnly();
  const open = openId === undefined ? undefined : blockById(project, openId);
  const parent = open?.kind === 'parent' ? open : undefined;
  const [form, setForm] = useState<Open>();
  /** Another form takes the place of the open one, and the selection moves when it is done. So what is typed elsewhere is asked about first. */
  const openForm = (next: Open) => leaving(() => setForm(next));
  /** A button that opens a form closes it too. */
  const toggle = (next: Open) => leaving(() => setForm(form?.form === next.form ? undefined : next));
  const [menu, setMenu] = useState<{ id: string; at: { x: number; y: number }; line: boolean }>();
  /** `of`: the project that the act made. In another one, "Undo takes it back" is no longer so. */
  const [told, setSaid] = useState<{ text: string; refused?: boolean; of?: Project; also?: string[] }>();
  const [copied, setCopied] = useView<Copied | undefined>('blocks/copied', undefined);
  const said = told?.of === undefined || told.of === project ? told : undefined;
  const [move, setMove] = useState<{ ids: string[]; dx: number; dy: number }>();
  const [several, setSeveral] = useState<{ in?: string; ids: ReadonlySet<string> }>({ ids: NONE });
  // What was said of the last act goes when the next one begins.
  useEffect(() => { if (form) setSaid(undefined); }, [form]);
  // Without what was removed meanwhile.
  const marked = useMemo(() => (several.in === openId && several.ids.size ? new Set([...several.ids].filter((id) => blockById(project, id))) : NONE), [several, openId, project]);
  const mark = (ids: Iterable<string>) => setSeveral({ in: openId, ids: new Set(ids) });
  /** The blocks that an act on this one is for. This one is the first, as the keyboard stays at it. */
  const withMarked = (id: string) => (marked.has(id) ? [id, ...[...marked].filter((x) => x !== id)] : [id]);
  /** A port without a line has no stop of the keyboard on its block. While it is selected, the keys at the block are for it. */
  const meant = (id: string) => (shown?.kind === 'port' && shown.port.id === item && shown.block.id === id && !marked.size ? item : id);

  // After an edit the keyboard goes to what was made or changed, and else to the diagram or the list.
  const [focus, setFocus] = useState<{ id?: string }>();
  useEffect(() => {
    if (!focus) return;
    const at = main.current;
    const found = focus.id === undefined ? undefined
      : at?.querySelector<HTMLElement>(`[data-key$=" ${focus.id}"]`) ?? at?.querySelector<HTMLElement>(`[data-row="${focus.id}"] button`);
    (found ?? at?.querySelector<HTMLElement>('.cv-scroll') ?? at?.querySelector<HTMLElement>('[aria-current="location"]'))?.focus();
  }, [focus, main]);

  /** One act of a person: one edit, so one step of Undo. The first one inside a parent stores the places too. */
  const make = (what: string, edit: (p: Project) => Result): { why?: string; id?: string } => {
    const tried = edit(current());
    if ('refused' in tried) return { why: tried.refused };
    if (tried.project === current()) return {};
    let made: { why?: string; id?: string } = {};
    newStep();
    const done = update((p) => {
      const r = edit(withPlaces(p, openId));
      if ('refused' in r) { made = { why: r.refused }; return p; }
      made = { id: r.id };
      return r.project;
    });
    if (!done) return { why: 'This change was not made. See the top of the page.' };
    if (made.why === undefined) setSaid({ text: `${what}. Undo takes it back.`, of: current() });
    return made;
  };
  const act: Act = (what, edit) => make(what, edit).why;
  /** An act that has no field of its own to say a refusal under. */
  const tell = (why: string | undefined) => { if (why !== undefined) setSaid({ text: why, refused: true }); };

  const selectOne = (id: string | undefined) => {
    const at = { ...(openId === undefined ? {} : { block: openId }), ...(id === undefined ? {} : { item: id }) };
    select(Object.keys(at).length ? at : undefined);
  };
  const onSelect = (id: string | undefined, more: boolean) => leaving(() => {
    if (!more || id === undefined || !blockById(project, id)) {
      mark([]);
      selectOne(id);
      return;
    }
    const next = new Set(marked.size ? marked : item !== undefined && blockById(project, item) ? [item] : []);
    if (next.has(id)) next.delete(id); else next.add(id);
    mark(next);
    selectOne(next.has(id) ? id : [...next][0]);
  });

  const done = (id?: string) => { mark([]); selectOne(id); setFocus({ id }); };

  const blocksWord = (ids: string[]) => (ids.length === 1 ? `block ${blockById(current(), ids[0])?.name}` : `${ids.length} blocks`);
  const copy = (ids: string[]) => {
    if (!ids.length) return;
    setCopied({ from: current(), ids });
    setSaid({ text: `Copied ${blocksWord(ids)}.` });
  };
  /** Pastes what was copied, or copies of these beside them. One edit. */
  const paste = (what: Copied, said: string) => {
    let left: string[] = [];
    let made: string[] = [];
    const why = act(said, (p) => {
      const r = pasteBlocks(p, what);
      if (!('refused' in r)) { left = r.gone?.map((g) => g.text) ?? []; made = r.ids!; }
      return r;
    });
    if (why !== undefined) { tell(why); return; }
    setSaid({ text: `${said}. Undo takes it back.`, of: current(), also: left });
    mark(made.length > 1 ? made : []);
    selectOne(made[0]);
    setFocus({ id: made[0] });
  };
  const pasteHere = () => { if (copied) leaving(() => paste({ ...copied, parent: openId }, 'Pasted the copy')); };
  const duplicate = (ids: string[]) => {
    const first = blockById(current(), ids[0]);
    if (first) leaving(() => paste({ from: current(), ids, parent: first.parent }, `Duplicated ${blocksWord(ids)}`));
  };
  const moveTo = (id: string, to: string) => {
    const name = blockById(current(), id)?.name;
    const why = act(`Moved block ${name}`, (p) => moveBlock(p, id, to || undefined));
    if (why === undefined) { applied(FORM_KEY); done(); }
    return why;
  };

  /** `line`: what was pointed at is a line, which has the ID of the port that keeps it. */
  const remove = (ids: string[], line = false) => leaving(() => {
    // A line goes alone, so there is nothing to show before.
    if (line) {
      tell(act('Removed the line', (p) => removeLine(p, ids[0])));
      done();
      return;
    }
    const removal = removalOf(current(), ids);
    if (removal) setForm({ form: 'remove', removal });
  });
  const confirmed = (removal: Removal) => {
    // No more goes than was shown. Somebody else may have joined a line to it since.
    const now = removal.again(current());
    if (!now) { setForm(undefined); tell('That is not there any more.'); return; }
    if (now.gone.map((g) => g.text).join('\n') !== removal.gone.map((g) => g.text).join('\n')) { setForm({ form: 'remove', removal: now, again: true }); return; }
    const outer = openId === undefined ? undefined : blockById(current(), openId)?.parent;
    const why = act(now.said, now.edit);
    tell(why);
    setForm(undefined);
    if (why !== undefined) return;
    // The open parent itself can go. Then the one around it is opened.
    if (openId !== undefined && !blockById(current(), openId)) navigate('blocks', undefined, outer === undefined ? undefined : { block: outer }, true);
    else done();
  };

  const join = (from: string, to: string, delayed?: boolean): string | undefined => {
    const what = `Joined ${endName(current(), from)} to ${endName(current(), to)}`;
    const why = act(what, (p) => joinPorts(p, from, to, delayed ? { delayed } : {}));
    // A call line is kept at the port that calls.
    if (why === undefined) done(portById(current(), from)?.call ? from : to);
    return why;
  };

  const arrange = (only?: string[]) => {
    tell(act(only ? 'Arranged the selected blocks' : 'Arranged all blocks', (p) => ({ project: arranged(p, openId!, only) })));
  };

  const menuItems = (id: string, line: boolean): MenuItem[] => {
    const block = blockById(project, id);
    if (!block) {
      return [
        ...(parent && !line ? [{ label: 'Join to…', onDo: () => startJoin(id) }] : []),
        { label: line ? 'Remove line' : 'Remove port', onDo: () => remove([id], line) },
      ];
    }
    return [
      ...(OPENS.has(block.kind) ? [{ label: 'Open', onDo: () => navigate('blocks', undefined, { block: id }, true) }] : []),
      ...(block.kind === 'code' && block.source?.path ? [{ label: 'Open source', onDo: () => { selectOne(id); askBlocks({ ask: 'open', block: id }); } }] : []),
      { label: 'Rename…', onDo: () => openForm({ form: 'name', id }) },
      { label: 'Set rate…', onDo: () => openForm({ form: 'rate', id }) },
      ...(block.parent === undefined ? [] : [{ label: 'Set order…', onDo: () => openForm({ form: 'order', id }) }]),
      ...(block.order === undefined ? [] : [{ label: 'Clear order', onDo: () => tell(act(`Cleared the order of block ${block.name}`, (p) => setOrder(p, id, undefined))) }]),
      ...(parent ? [{ label: 'Join a line from it…', onDo: () => openForm({ form: 'join', block: id }) }] : []),
      ...(block.parent !== undefined && blockById(project, block.parent)?.parent !== undefined ? [{ label: 'Take out of parent', onDo: () => leaving(() => {
        const way = takenOut(current(), id);
        if ('refused' in way) tell(way.refused);
        // What is lost is shown first, as for a removal.
        else if (way.gone.length) setForm({ form: 'remove', removal: way });
        else confirmed(way);
      }) }] : []),
      { label: 'Move to…', onDo: () => openForm({ form: 'move', id }) },
      ...(block.parent === undefined ? [] : [{ label: 'Put into a new parent…', onDo: () => openForm({ form: 'wrap', ids: withMarked(id) }) }]),
      { label: 'Copy', onDo: () => copy(withMarked(id)) },
      { label: 'Duplicate', onDo: () => duplicate(withMarked(id)) },
      { label: marked.has(id) && marked.size > 1 ? `Remove ${marked.size} blocks` : 'Remove', onDo: () => remove(withMarked(id)) },
    ];
  };

  /** From a port, whichever end of a line it can be. */
  const startJoin = (id: string) => {
    if (!parent) return;
    if (blockById(current(), id)) openForm({ form: 'join', block: id });
    else if (starts(current(), parent.id).some((x) => x.id === id)) openForm({ form: 'join', from: id });
    else if (portById(current(), id)) openForm({ form: 'join', to: id });
  };

  const onKey = (key: string, id: string, thing: string): boolean => {
    if (key === 'Delete' || key === 'Backspace') remove(meant(id) === id ? withMarked(id) : [meant(id)], thing.startsWith('line '));
    else if (key === 'F2' && blockById(project, id)) openForm({ form: 'name', id });
    else if ((key === 'j' || key === 'J') && parent) startJoin(meant(id));
    else return false;
    return true;
  };

  // Without the right to edit, a move that was under way is still put back.
  const editor: Editor = readOnly ? { onDrag: setMove } : {
    onMenu: (id, at, thing) => setMenu({ id, at, line: !!thing?.startsWith('line ') }),
    onKey,
    ...(parent ? {
      movedWith: (id: string) => (childrenOf(project, parent.id).some((b) => b.id === id) ? withMarked(id) : undefined),
      onDrag: setMove,
      onDrop: ({ ids: all, dx, dy }) => {
        // Somebody else may have removed one meanwhile.
        const ids = all.filter((id) => blockById(current(), id)?.parent === parent.id);
        if (!ids.length) { tell('What was moved is not there any more.'); return; }
        const what = ids.length === 1 ? `block ${blockById(project, ids[0])?.name}` : `${ids.length} blocks`;
        tell(act(`Moved ${what}`, (p) => ({ project: moved(p, parent.id, ids, dx, dy) })));
        setFocus({ id: ids[0] });
      },
      onJoin: (a: string, b: string) => leaving(() => tell(join(...ends(current(), parent.id, a, b)))),
    } : {}),
  };

  const preview = (drawing: Drawing) => (move && parent && !readOnly ? draw(moved(project, parent.id, move.ids, move.dx, move.dy), parent.id, drawing.arrangement) : drawing);

  const named = (id: string) => blockById(project, id)?.name ?? 'a block';
  const chosen = marked.size ? [...marked] : item !== undefined && childrenOf(project, openId).some((b) => b.id === item) ? [item] : [];

  let opened: ReactNode;
  if (form?.form === 'add') {
    opened = (
      <AddBlock where={open ? `inside ${open.name}` : 'as a root block'} onClose={() => setForm(undefined)} onDo={(name, kind) => {
        const made = make(`Added block ${name}`, (p) => addBlock(p, { name, kind, ...(openId === undefined ? {} : { parent: openId }) }));
        if (made.why === undefined) { applied(FORM_KEY); done(made.id); }
        return made.why;
      }} />
    );
  } else if (form?.form === 'remove') {
    opened = <ConfirmRemoval removal={form.removal} again={form.again} onClose={() => setForm(undefined)} onDo={() => confirmed(form.removal)} />;
  } else if (form?.form === 'join' && parent) {
    const from = form.from;
    const to = form.to;
    const targets = from !== undefined ? candidates(project, parent.id, from)
      // The other way round: what each start would say about this end.
      : to !== undefined ? starts(project, parent.id).flatMap((s) => candidates(project, parent.id, s.id, to).map((x) => ({ ...x, id: s.id, text: s.text })))
        : [];
    const chosenEnd = from ?? to;
    opened = (
      <Join
        key={`${from} ${to}`} onClose={() => setForm(undefined)}
        starts={starts(project, parent.id).filter((s) => form.block === undefined || blockOfPort(s.id) === form.block)}
        from={chosenEnd === undefined ? undefined : { id: chosenEnd, text: endName(project, chosenEnd) }} backwards={to !== undefined}
        targets={targets} onFrom={(id) => setForm({ form: 'join', from: id })}
        onDo={(other, delayed) => (from !== undefined ? join(from, other, delayed) : join(other, to!, delayed))}
      />
    );
  } else if (form?.form === 'move' && blockById(project, form.id)) {
    const { id } = form;
    opened = (
      <MoveTo key={id} name={blockById(project, id)!.name} places={destinations(project, id)} onClose={() => setForm(undefined)} onDo={(to) => moveTo(id, to)}
        preview={(to) => { const r = moveBlock(project, id, to || undefined); return 'refused' in r ? { gone: [], why: r.refused } : { gone: r.gone ?? [] }; }} />
    );
  } else if (form?.form === 'wrap') {
    const { ids } = form;
    opened = (
      <Ask title={`Put ${blocksWord(ids)} into a new parent`} label="Name of the new parent block" initial="" onClose={() => setForm(undefined)} onDo={(name) => {
        const made = make(`Put ${blocksWord(ids)} into the new parent ${name}`, (p) => wrapBlocks(p, ids, name));
        if (made.why === undefined) { applied(FORM_KEY); done(made.id); }
        return made.why;
      }} />
    );
  } else if (form && (form.form === 'name' || form.form === 'rate' || form.form === 'order')) {
    const { id } = form;
    const block = blockById(project, id);
    if (block) {
      const asked = form.form === 'name'
        ? { title: `Rename block ${block.name}`, label: 'Name', initial: block.name, edit: (text: string) => (p: Project) => renameBlock(p, id, text), what: (text: string) => `Renamed block ${named(id)} to ${text}` }
        : form.form === 'rate'
          ? { title: `Rate of block ${block.name}`, label: 'Rate in Hz. Empty: that of its parent', initial: String(block.rateHz ?? ''), edit: (text: string) => (p: Project) => setRate(p, id, text ? Number(text) : undefined), what: () => `Set the rate of block ${block.name}` }
          : { title: `Order of block ${block.name}`, label: 'Order. Empty: it follows the data', initial: String(block.order ?? ''), edit: (text: string) => (p: Project) => setOrder(p, id, text ? Number(text) : undefined), what: () => `Set the order of block ${block.name}` };
      opened = (
        <Ask key={`${form.form} ${id}`} title={asked.title} label={asked.label} initial={asked.initial} onClose={() => setForm(undefined)} onDo={(text) => {
          const why = act(asked.what(text), asked.edit(text));
          if (why === undefined) setFocus({ id });
          return why;
        }} />
      );
    }
  }

  const status = (
    <>
      {said && <div role={said.refused ? 'alert' : 'status'}>
        <p className={said.refused ? 'bk-why' : 'secondary'}>{said.text}</p>
        {!!said.also?.length && <div className="secondary">The copy does not have all:<ul>{said.also.slice(0, 8).map((text, i) => <li key={i}>{text}</li>)}{said.also.length > 8 && <li>And {said.also.length - 8} more.</li>}</ul></div>}
      </div>}
    </>
  );
  const bar = (
    <>
      <div className="row" role="group" aria-label="Change the diagram">
        <Editing>
          {(!open || parent) && <button type="button" className="btn primary" aria-expanded={form?.form === 'add'} onClick={() => toggle({ form: 'add' })}>Add block</button>}
          {parent && childrenOf(project, parent.id).length > 0 && (
            <>
              <button type="button" className="btn" onClick={() => arrange()}>Arrange</button>
              <button type="button" className="btn" disabled={!chosen.length} onClick={() => arrange(chosen)}>Arrange selected</button>
            </>
          )}
          {(!open || parent) && !!project.blocks?.length && (
            <>
              {parent && <button type="button" className="btn" disabled={!chosen.length} aria-expanded={form?.form === 'wrap'} onClick={() => toggle({ form: 'wrap', ids: chosen })}>Put into a new parent</button>}
              <button type="button" className="btn" disabled={chosen.length !== 1} title={chosen.length > 1 ? 'Select one block to move it.' : undefined} aria-expanded={form?.form === 'move'} onClick={() => toggle({ form: 'move', id: chosen[0] })}>Move to</button>
              <button type="button" className="btn" disabled={!chosen.length} onClick={() => copy(chosen)}>Copy</button>
              <button type="button" className="btn" disabled={!copied} onClick={pasteHere}>Paste</button>
              <button type="button" className="btn" disabled={!chosen.length} onClick={() => duplicate(chosen)}>Duplicate</button>
            </>
          )}
        </Editing>
        {marked.size > 1 && <span className="secondary">{marked.size} blocks selected</span>}
      </div>
      {status}
    </>
  );
  const forms = (
    <>
      {opened}
      {menu && <Menu label={`Actions for ${blockById(project, menu.id)?.name ?? portById(project, menu.id)?.name ?? 'the selection'}`} at={menu.at} items={menuItems(menu.id, menu.line)} onClose={() => setMenu(undefined)} />}
    </>
  );

  const isStart = parent && shown?.kind === 'port' && starts(project, parent.id).some((x) => x.id === shown.port.id);
  const panel = shown && <EditPanel found={shown} act={act} joinLabel={!parent ? undefined : isStart ? 'Join to…' : 'Join from…'} onJoin={startJoin} onRemove={(id) => remove([id])} />;

  const onKeyDown = (e: KeyboardEvent) => {
    const at = e.target as Element;
    // In a field these keys are for the text.
    if (readOnly || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || /^(INPUT|TEXTAREA|SELECT)$/.test(at.tagName) || !at.closest('.cv-scroll, table')) return;
    const key = e.key.toLowerCase();
    // With the keyboard on a block that is not selected, that block is meant, as for Delete.
    const on = at.closest('[data-key^="block "]')?.getAttribute('data-key')?.slice('block '.length);
    const meant = on === undefined || chosen.includes(on) ? chosen : [on];
    const here = !open || !!parent;
    // Marked text is copied as always.
    if (key === 'c' && meant.length && !String(window.getSelection() ?? '')) copy(meant);
    else if (key === 'v' && copied && here) pasteHere();
    else if (key === 'd' && meant.length && here) duplicate(meant);
    else return;
    e.preventDefault();
  };

  return { bar, status, forms, panel, marked, editor, preview, onSelect, onKeyDown, act };
}
