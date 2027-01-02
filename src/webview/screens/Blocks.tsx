import { Fragment, useEffect, useRef, type KeyboardEvent, type MouseEvent } from 'react';
import { lruName, Properties } from '../components/blocks/Properties';
import { endName, KIND, lineType, rateWords, signalName } from '../components/blocks/words';
import { Columns, Page, PageHead, Panel } from '../components/ui';
import { blockById, childrenOf, linesOf } from '../../core/blocks/find';
import { blockChain, blockItem, type BlockItem } from '../../core/targets';
import type { SoftwareBlock } from '../../core/model/types';
import type { Target } from '../../core/places';
import { cameBack, Go, navigate, select } from '../lib/router';
import { useProject } from '../model/store';

/**
 * The software as blocks, as a list of one parent (issue 439). The address says which parent is open, `block`, and what is
 * selected in it, `item`. The drawing of the same parent comes later.
 */

const LEDE = 'The software as blocks. This list shows what is inside one parent block, and the lines there. Open a parent to see inside it, and select a row to read all its values.';

const byName = (a: SoftwareBlock, b: SoftwareBlock) => a.name.localeCompare(b.name);

export function Blocks({ target }: { target?: Target }) {
  const { project } = useProject();
  const { block: asked, item } = target ?? {};
  const found = item === undefined ? undefined : blockItem(project, item, asked);
  // An address with an item alone opens the parent that shows it.
  const openId = asked ?? found?.in;
  const open = openId === undefined ? undefined : blockById(project, openId);
  const way = blockChain(project, open?.id);

  const pick = (id: string) => select({ ...(open ? { block: open.id } : {}), item: id });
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
  const lines = open ? linesOf(project, open.id).map((line) => ({ line, to: endName(project, line.to) })).sort((a, b) => a.to.localeCompare(b.to)) : [];
  // Without a choice, the open parent says its own values, and so its own ports.
  const shown: BlockItem | undefined = found ?? (open ? { kind: 'block', block: open, in: open.parent } : undefined);
  const elsewhere = open && found && found.in !== open.id && found.block.id !== open.id;

  if (!project.blocks?.length) {
    return (
      <Page>
        <PageHead title="Blocks" lede={LEDE} />
        {(asked !== undefined || item !== undefined) && <p className="callout warn" role="alert">What this address names is not in the project any more.</p>}
        <p>
          This project has no blocks. A block is one piece of the software: hand-written code, a chart, a logic diagram, or a
          parent block that holds other blocks. This version only reads blocks. It cannot add them yet.
        </p>
      </Page>
    );
  }

  const row = (id: string) => ({
    className: id === item ? 'selected' : undefined,
    onClick: (e: MouseEvent) => { if (!e.defaultPrevented) pick(id); },
  });
  const name = open ? `inside ${open.name}` : '';

  return (
    <Page>
      <PageHead title="Blocks" lede={LEDE} />
      {asked !== undefined && !open && <p className="callout warn" role="alert">The block that this address opens is not in the project any more. These are the root blocks.</p>}
      {item !== undefined && !found && <p className="callout warn" role="alert">What this address selects is not in the project any more.</p>}
      {elsewhere && <p className="callout warn">What is selected is not inside {open.name}. <Go to="blocks" target={{ ...(found.in === undefined ? {} : { block: found.in }), item: item! }}>Show where it is</Go></p>}
      <nav aria-label="Blocks above" className="row">
        {open && <Go to="blocks">Root blocks</Go>}
        {way.slice(0, -1).map((b) => <Fragment key={b.id}><span aria-hidden="true">›</span><Go to="blocks" target={{ block: b.id }}>{b.name}</Go></Fragment>)}
        {open && <span aria-hidden="true">›</span>}
        <span ref={here} tabIndex={-1} aria-current="location"><strong>{open ? open.name : 'Root blocks'}</strong></span>
      </nav>
      <Columns
        main={(
          <>
            <Panel title={open ? `Blocks ${name}` : 'Root blocks'} note={open ? undefined : 'Each root block is one program. No line joins two of them.'}>
              {blocks.length === 0 ? <p className="secondary">{open && open.kind !== 'parent' ? `A ${KIND[open.kind]} holds no blocks. What is inside it is not shown yet.` : 'No blocks yet.'}</p> : (
                <div className="scroll-x">
                  <table className="t" aria-label={open ? `Blocks ${name}` : 'Root blocks'}>
                    <thead><tr><th scope="col">Name</th><th scope="col">Kind</th><th scope="col">Rate</th><th scope="col" className="num">Ports</th>{!open && <th scope="col">Runs on</th>}</tr></thead>
                    <tbody>
                      {blocks.map((b) => {
                        const parent = b.kind === 'parent';
                        // Enter opens a parent. A click, or Space, selects it.
                        const onKeyDown = (e: KeyboardEvent) => { if (parent && e.key === 'Enter') { e.preventDefault(); enter(b.id); } };
                        return (
                          <tr key={b.id} {...row(b.id)} onDoubleClick={parent ? () => enter(b.id) : undefined}>
                            <th scope="row">
                              <button type="button" className="sig-link" aria-current={b.id === item || undefined} title={parent ? 'Enter opens it. Space shows its values.' : undefined} onKeyDown={onKeyDown}>{b.name}</button>
                              {parent && <> <Go to="blocks" target={{ block: b.id }} aria-label={`Open ${b.name}`}>Open</Go></>}
                            </th>
                            <td>{KIND[b.kind]}</td>
                            <td>{rateWords(b)}</td>
                            <td className="num">{b.ports.length}</td>
                            {!open && <td>{b.lrus?.map((uid) => lruName(project, uid)).join(', ') ?? 'no LRU'}</td>}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
            {open && (
              <Panel title={`Lines ${name}`}>
                {lines.length === 0 ? <p className="secondary">No lines.</p> : (
                  <div className="scroll-x">
                    <table className="t" aria-label={`Lines ${name}`}>
                      <thead><tr><th scope="col">Signal name</th><th scope="col">From</th><th scope="col">To</th><th scope="col">Type</th></tr></thead>
                      <tbody>
                        {lines.map(({ line, to }) => (
                          <tr key={line.id} {...row(line.id)}>
                            <th scope="row">
                              <button type="button" className="sig-link" aria-current={line.id === item || undefined} aria-label={`${signalName(project, line)}, line to ${to}`}>{signalName(project, line)}</button>
                            </th>
                            <td>{endName(project, line.from)}</td>
                            <td>{to}</td>
                            <td>{lineType(project, line)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Panel>
            )}
          </>
        )}
        aside={shown ? <Properties found={shown} pick={pick} /> : <p className="secondary">Select a block to read all its values.</p>}
      />
    </Page>
  );
}
