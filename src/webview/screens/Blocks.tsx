import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { BlockDiagram } from '../components/blocks/Diagram';
import { ChartView } from '../components/chart/ChartView';
import { AGAINST, drawingOf, NO_WAY } from '../components/blocks/drawing';
import { FindingList } from '../components/blocks/FindingList';
import { placeFindings, saysOrder, type Marks } from '../components/blocks/findings';
import { lruName, Properties } from '../components/blocks/Properties';
import { endName, FORM, KIND, lineFacts, lineType, OPENS, rateWords, signalName, typeWords } from '../components/blocks/words';
import { typeOfPort } from '../../core/blocks/types';
import { Paged } from '../components/Paged';
import { Columns, Page, PageHead, Panel } from '../components/ui';
import { blockById, childrenOf, linesOf, portsInOrder } from '../../core/blocks/find';
import { blockChain, blocksWithoutRoot, shownItem, type BlockItem } from '../../core/targets';
import type { SoftwareBlock } from '../../core/model/types';
import type { Target } from '../../core/places';
import { cameBack, Go, navigate } from '../lib/router';
import { pagesOf, pageWith } from '../lib/pages';
import { leaving } from '../lib/openEdits';
import { useView } from '../lib/useView';
import { sortFindings } from '../../core/dispositions';
import { useAnalysis } from '../model/analysis';
import { Types } from '../components/blocks/Types';
import { useBlockEditing } from '../components/blocks/useBlockEditing';
import { FilesSign } from '../components/blocks/source/BlockSource';
import { filesSign } from '../lib/blockSigns';
import { useBlockFiles } from '../model/blockFiles';
import { LogicScreen } from '../components/logic/LogicScreen';
import { useProject } from '../model/store';

/**
 * The software as blocks, as a diagram or a list of one parent (issues 439 and 441). The address says which parent is open,
 * `block`, and what is selected in it, `item`. Both views use the same address, and the list says all that the diagram does.
 */

const LEDE = 'The software as blocks. This screen shows what is inside one parent block, and the lines there, as a diagram or as a list. Open a parent to see inside it, and select a block or a line to read all its values.';

const portNames = (b: SoftwareBlock, direction: 'in' | 'out') => portsInOrder(b).filter((x) => x.direction === direction).map((x) => x.name).join(', ') || 'none';
const byName = (a: SoftwareBlock, b: SoftwareBlock) => a.name.localeCompare(b.name);

type Row = (id: string) => { 'data-row': string; className?: string; onClick: (e: MouseEvent) => void };

/** One page of a long list. What is selected is on the page that is shown, until another page is turned to. */
function Turned<T>({ what, rows, at, item, children }: { what: string; rows: T[]; at: number; item?: string; children: (rows: T[]) => ReactNode }) {
  const pages = pagesOf([rows.length]);
  const [page, setPage] = useState(() => (at < 0 ? 0 : pageWith(pages, 0, at)));
  const [followed, setFollowed] = useState(item);
  if (followed !== item) {
    setFollowed(item);
    if (at >= 0) setPage(pageWith(pages, 0, at));
  }
  const now = Math.min(page, pages.length - 1);
  return <Paged what={what} pages={pages} page={now} onPage={setPage}>{children(pages[now].flatMap((s) => rows.slice(s.from, s.to)))}</Paged>;
}

function BlockTable({ label, blocks, item, row, enter, numbers, marks }: { label: string; blocks: SoftwareBlock[]; item?: string; row: Row; enter: (id: string) => void; numbers?: ReadonlyMap<string, string>; marks: Marks }) {
  const { project } = useProject();
  const blockFiles = useBlockFiles();
  const roots = blocks.some((b) => b.parent === undefined);
  const found = blocks.some((b) => marks.has(b.id));
  return (
    <Turned what="blocks" rows={blocks} at={blocks.findIndex((b) => b.id === item)} item={item}>{(shown) => (
      <div className="scroll-x">
        <table className="t" aria-label={label}>
          <thead><tr><th scope="col">Name</th><th scope="col">Kind</th>{numbers && <th scope="col">Number</th>}<th scope="col">Rate</th><th scope="col">In ports</th><th scope="col">Out ports</th>{roots && <th scope="col">Runs on</th>}{found && <th scope="col">Findings</th>}</tr></thead>
          <tbody>
            {shown.map((b) => {
              const opens = OPENS.has(b.kind);
              // Enter opens a parent, a chart or a logic block. A click, or Space, selects it.
              const onKeyDown = (e: KeyboardEvent) => { if (opens && e.key === 'Enter') { e.preventDefault(); enter(b.id); } };
              return (
                <tr key={b.id} {...row(b.id)} onDoubleClick={opens ? () => enter(b.id) : undefined}>
                  <th scope="row">
                    <button type="button" className="sig-link" aria-current={b.id === item || undefined} title={opens ? 'Enter opens it. Space shows its values.' : undefined} onKeyDown={onKeyDown}>{b.name}</button>
                    {opens && <> <Go to="blocks" target={{ block: b.id }} aria-label={`Open ${b.name}`}>Open</Go></>}
                    {filesSign(project, blockFiles, b.id) && <div className="warn">{filesSign(project, blockFiles, b.id)}</div>}
                  </th>
                  <td>{KIND[b.kind]}</td>
                  {numbers && <td>{numbers.get(b.id)}</td>}
                  <td>{rateWords(project, b)}</td>
                  <td>{portNames(b, 'in')}</td>
                  <td>{portNames(b, 'out')}</td>
                  {roots && <td>{b.lrus?.map((uid) => lruName(project, uid)).join(', ') ?? 'no LRU'}</td>}
                  {found && <td><FindingList marks={marks.get(b.id)} /></td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    )}</Turned>
  );
}

export function Blocks({ target }: { target?: Target }) {
  const { project } = useProject();
  const [view, setView] = useView<{ list?: boolean; editTypes?: boolean; types?: boolean; numbers?: boolean }>('blocks', {});
  const { state, results } = useAnalysis(true);
  // Findings of an earlier version are not shown.
  const findings = useMemo(() => (state === 'current' && results ? sortFindings(results.report, project.dispositions).open : []), [state, results, project.dispositions]);
  const { block: asked, item } = target ?? {};
  const found = item === undefined ? undefined : shownItem(project, item, asked);
  // An address with an item alone opens the parent that shows it.
  const openId = asked ?? found?.in;
  const open = openId === undefined ? undefined : blockById(project, openId);
  const way = blockChain(project, open?.id);

  const enter = (id: string) => navigate('blocks', undefined, { block: id }, true);

  // A parent that was opened is read from its name on. Back puts the keyboard where it was.
  const here = useRef<HTMLSpanElement>(null);
  const was = useRef(open?.id);
  useEffect(() => {
    if (was.current === open?.id) return;
    was.current = open?.id;
    if (!cameBack()) here.current?.focus();
  }, [open?.id]);

  const inside = childrenOf(project, open?.id);
  const blocks = [...inside].sort(byName);
  const chart = open?.kind === 'chart' && !inside.length ? open : undefined;
  const lost = open ? [] : [...blocksWithoutRoot(project.blocks ?? [])].sort(byName);
  const lines = open ? linesOf(project, open.id).map((line) => ({ line, to: endName(project, line.to) })).sort((a, b) => a.to.localeCompare(b.to)) : [];
  const opened = useMemo(() => new Set((project.blocks ?? []).filter((b) => OPENS.has(b.kind)).map((b) => b.id)), [project.blocks]);
  // What is inside a chart or a logic block is no block, and is not drawn yet.
  const drawable = !open || open.kind === 'parent' || inside.length > 0;
  const drawing = drawable && project.blocks?.length ? drawingOf(project, open?.id) : undefined;
  const { blocks: marks, lines: ofLines, items } = useMemo(() => placeFindings(project, findings, open?.id, drawing), [project, findings, open?.id, drawing]);
  const numbers = new Map(drawing?.boxes.map((b) => [b.id, `${b.number ?? ''}${b.against && !saysOrder(marks.get(b.id), true) ? `. Warning: ${AGAINST}` : ''}`]));
  const unclean = new Set(drawing?.lines.filter((l) => !l.clean).map((l) => l.id));
  const ports = open ? portsInOrder(open) : [];
  // Without a choice, the open parent says its own values, and so its own ports.
  const shown: BlockItem | undefined = found ?? (open ? { kind: 'block', block: open, in: open.parent } : undefined);
  const elsewhere = open && found && found.in !== open.id && found.block.id !== open.id;
  const main = useRef<HTMLDivElement>(null);
  const edit = useBlockEditing({ openId: open?.id, item, shown, main });
  const pick = (id: string) => edit.onSelect(id, false);

  // There in each state of the screen: a type can be made before the first block.
  const typesButton = <button type="button" className="btn" aria-pressed={!!view.editTypes} onClick={() => leaving(() => setView({ ...view, editTypes: !view.editTypes }))}>Types</button>;
  if (view.editTypes) {
    return (
      <Page>
        <PageHead title="Blocks" lede={LEDE}>
          <div className="row" role="group" aria-label="View">{typesButton}</div>
        </PageHead>
        {edit.status}
        <Types act={edit.act} />
      </Page>
    );
  }
  if (open?.kind === 'logic' && !inside.length) return <LogicScreen key={open.id} block={open} item={item} />;

  if (!project.blocks?.length) {
    return (
      <Page>
        <PageHead title="Blocks" lede={LEDE}>
          <div className="row" role="group" aria-label="View">{typesButton}</div>
        </PageHead>
        <div ref={main} className="bk-main" onKeyDown={edit.onKeyDown}>
          {(asked !== undefined || item !== undefined) && <p className="callout warn" role="alert">What this address names is not in the project any more.</p>}
          <p>
            This project has no blocks. A block is one piece of the software: hand-written code, a chart, a logic diagram, or a
            parent block that holds other blocks.
          </p>
          <div className="row bk-top">{edit.bar}</div>
          {edit.forms}
          <span ref={here} tabIndex={-1} aria-current="location" />
        </div>
      </Page>
    );
  }

  const row: Row = (id) => ({
    'data-row': id,
    className: id === item || edit.marked.has(id) ? 'selected' : undefined,
    onClick: (e) => { if (!e.defaultPrevented) edit.onSelect(id, e.shiftKey || e.ctrlKey || e.metaKey); },
  });
  const name = open ? `inside ${open.name}` : '';
  const emptyWords = open && open.kind !== 'parent' ? `A ${KIND[open.kind]} holds no blocks. What is inside it is not shown yet.` : open ? 'No blocks yet.' : 'No root blocks.';
  // Beside the diagram too: these are on no diagram.
  const lostPanel = lost.length > 0 && (
    <Panel title="Blocks without a root block" note="Their parent block is gone, or they are inside each other. A merge of two versions can leave that.">
      <BlockTable label="Blocks without a root block" blocks={lost} item={item} row={row} enter={enter} marks={marks} />
    </Panel>
  );

  return (
    <Page>
      <PageHead title="Blocks" lede={LEDE}>
        <div className="row" role="group" aria-label="View">
          <button type="button" className="btn" aria-pressed={!view.list} onClick={() => setView({ ...view, list: false })}>Diagram</button>
          <button type="button" className="btn" aria-pressed={!!view.list} onClick={() => setView({ ...view, list: true })}>List</button>
          {typesButton}
        </div>
      </PageHead>
      {asked !== undefined && !open && <p className="callout warn" role="alert">The block that this address opens is not in the project any more. These are the root blocks.</p>}
      {item !== undefined && !found && <p className="callout warn" role="alert">What this address selects is not in the project any more.</p>}
      {elsewhere && <p className="callout warn">What is selected is not inside {open.name}. <Go to="blocks" target={{ ...(found.in === undefined ? {} : { block: found.in }), item: item! }}>Show where it is</Go></p>}
      {!!drawing?.leftOut.length && (
        <div className="callout warn" role="group" aria-label="Not shown as it is">
          The diagram cannot show all as it is.
          <ul>{drawing.leftOut.map((words, i) => <li key={i}>{words}</li>)}</ul>
        </div>
      )}
      {unclean.size > 0 && <p className="callout warn">{unclean.size === 1 ? 'One line has' : `${unclean.size} lines have`} the sign ⚠. {NO_WAY}</p>}
      <div className="row bk-top">
        <nav aria-label="Blocks above" className="row">
          {open && <Go to="blocks">Root blocks</Go>}
          {way.slice(0, -1).map((b) => <Fragment key={b.id}><span aria-hidden="true">›</span><Go to="blocks" target={{ block: b.id }}>{b.name}</Go></Fragment>)}
          {open && <span aria-hidden="true">›</span>}
          <span ref={here} tabIndex={-1} aria-current="location"><strong>{open ? open.name : 'Root blocks'}</strong></span>
        </nav>
        {open && <FilesSign blockId={open.id} />}
        {edit.bar}
      </div>
      {edit.forms}
      {/* A chart has keys of its own. */}
      <div ref={main} className="bk-main" onKeyDown={chart ? undefined : edit.onKeyDown}>
      {chart ? <ChartView key={chart.id} block={chart} item={item} shown={shown} list={!!view.list} findings={findings} panel={edit.panel} pick={pick} /> : <Columns
        main={!view.list ? (
          <>
            {drawing && (drawing.boxes.length > 0 || drawing.edges.length > 0) ? (
              <BlockDiagram
                key={open?.id ?? ''} drawing={edit.preview(drawing)} item={item} marked={edit.marked} editor={edit.editor} label={open ? `Diagram of ${open.name}` : 'Diagram of the root blocks'}
                findings={marks} lineFindings={ofLines} opened={opened} onOpen={enter}
                types={!!view.types} numbers={view.numbers !== false} onShow={(choice) => setView({ ...view, ...choice })}
                onFinding={(id) => navigate('checks', undefined, { finding: id }, true)} onSelect={edit.onSelect}
              />
            ) : <p className="secondary">{emptyWords}</p>}
            {lostPanel}
          </>
        ) : (
          <>
            <Panel title={open ? `Blocks ${name}` : 'Root blocks'} note={open ? undefined : 'Each root block is one program. No line joins two of them.'}>
              {blocks.length === 0 ? <p className="secondary">{emptyWords}</p> : (
                <BlockTable key={open?.id ?? ''} label={open ? `Blocks ${name}` : 'Root blocks'} blocks={blocks} item={item} row={row} enter={enter} marks={marks} numbers={open ? numbers : undefined} />
              )}
            </Panel>
            {lostPanel}
            {open && ports.length > 0 && (
              <Panel title={`Ports of ${open.name}`}>
                <div className="scroll-x">
                  <table className="t" aria-label={`Ports of ${open.name}`}>
                    <thead><tr><th scope="col">Name</th><th scope="col">Direction</th><th scope="col">Type</th></tr></thead>
                    <tbody>
                      {ports.map((port) => (
                        <tr key={port.id} {...row(port.id)}>
                          <th scope="row"><button type="button" className="sig-link" aria-current={port.id === item || undefined}>{port.name}</button></th>
                          <td>{port.direction === 'in' ? 'in port' : 'out port'}</td>
                          <td>{port.call ? 'function call' : typeWords(project, typeOfPort(project, port))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
            )}
            {open && (
              <Panel title={`Lines ${name}`}>
                {lines.length === 0 ? <p className="secondary">No lines.</p> : (
                  <Turned key={open.id} what="lines" rows={lines} at={lines.findIndex((x) => x.line.id === item)} item={item}>{(shownLines) => (
                    <div className="scroll-x">
                      <table className="t" aria-label={`Lines ${name}`}>
                        <thead><tr><th scope="col">Signal name</th><th scope="col">From</th><th scope="col">To</th><th scope="col">Type</th><th scope="col">Drawn as</th><th scope="col">Marks</th></tr></thead>
                        <tbody>
                          {shownLines.map(({ line, to }) => { const facts = lineFacts(project, line); return (
                            <tr key={line.id} {...row(line.id)}>
                              <th scope="row">
                                <button type="button" className="sig-link" aria-current={line.id === item || undefined} aria-label={`${signalName(project, line)}, line to ${to}`}>{signalName(project, line)}</button>
                                {unclean.has(line.id) && <div>⚠ {NO_WAY}</div>}
                              </th>
                              <td>{endName(project, line.from)}</td>
                              <td>{to}</td>
                              <td>{lineType(project, line)}</td>
                              <td>{FORM[facts.kind]}</td>
                              <td>
                                {facts.marks.map((m) => <div key={m.text}>{m.text}</div>)}
                                {facts.wrong && <div><strong>! {facts.wrong.word}.</strong> {facts.wrong.text}</div>}
                                <FindingList marks={ofLines.get(line.id)} said={facts.wrong?.text} />
                              </td>
                            </tr>
                          ); })}
                        </tbody>
                      </table>
                    </div>
                  )}</Turned>
                )}
              </Panel>
            )}
          </>
        )}
        aside={shown
          ? <><Properties found={shown} pick={pick} marks={shown.kind === 'block' ? marks.get(shown.block.id) : items.get(item!)} />{edit.panel}</>
          : <p className="secondary">Select a block to read all its values.</p>}
      />}
      </div>
    </Page>
  );
}
