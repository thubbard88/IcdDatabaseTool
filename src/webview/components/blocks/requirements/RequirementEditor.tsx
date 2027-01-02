import { useEffect, useRef, useState } from 'react';
import { allocateRequirement, handOverRequirement, ownRequirement, removeRequirement, type RequirementRow } from '../../../../core/blocks/requirements';
import { addressOf } from '../../../../core/targets';
import type { Level } from '../../../../core/requirementsList/types';
import { pagesOf } from '../../../lib/pages';
import { Go } from '../../../lib/router';
import { useProject } from '../../../model/store';
import { Paged } from '../../Paged';
import { Editing } from '../../readOnly/Editing';
import { Panel } from '../../ui';
import { ChooseBlock } from './ChooseBlock';
import { useRequirementEdit } from './useRequirementEdit';

export function BlockLink({ id, name }: { id: string; name: string }) {
  const { project } = useProject();
  const { param, target } = addressOf(project, 'blocks', id);
  return <Go to="blocks" param={param} target={target}>{name}</Go>;
}

/** Who has one requirement, and the means to change it. Give it another key each time that it is opened: it takes the keyboard then. */
export function RequirementEditor({ row, names, onClose }: { row: RequirementRow; names: ReadonlyMap<string, string>; onClose: () => void }) {
  const { act, said } = useRequirementEdit();
  const [page, setPage] = useState(0);
  const heading = useRef<HTMLSpanElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const { id, owners, allocated } = row;
  // Where the files say one level, the other one is offered only to take away what is there.
  const offered = (level: Level) => !row.levels.length || row.levels.includes(level);
  const pages = pagesOf([allocated.length]);
  const now = Math.min(page, pages.length - 1);
  const nameOf = (block: string) => names.get(block) ?? 'a block that is gone';
  const blocks = (ids: readonly string[], level: Level) => (
    <ul aria-label={level === 'low' ? `Owner of ${id}` : `Blocks that ${id} is allocated to`}>
      {ids.map((block) => (
        <li key={block}>
          <BlockLink id={block} name={nameOf(block)} />{' '}
          <Editing>
            <button type="button" className="msg-btn" aria-label={`Take ${id} away from ${nameOf(block)}`} onClick={() => act((p) => removeRequirement(p, block, level, id), `Took ${id} away from block ${nameOf(block)}.`)}>Take away</button>
          </Editing>
        </li>
      ))}
    </ul>
  );

  return (
    <section aria-label={`Who has ${id}`} onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented) onClose(); }}>
      <Panel title={<span ref={heading} tabIndex={-1}>Who has {id}</span>} actions={<button type="button" className="btn" onClick={onClose}>Close</button>}>
        {row.title && <p className="secondary">{row.title}</p>}
        {said}
        {(offered('low') || owners.length > 0) && (
          <>
            <h3>Owner</h3>
            {owners.length === 0 ? <p className="secondary">No block owns it.</p> : blocks(owners, 'low')}
            {owners.length > 1 && <p className="warn">It has {owners.length} owners, and it can have one. Hand it over to the right one.</p>}
            <Editing>
              {owners.length === 0
                ? <ChooseBlock label={`Block that owns ${id}`} button="Make it the owner" names={names} onChoose={(to) => act((p) => ownRequirement(p, to, { id }), `Block ${nameOf(to)} owns ${id} now.`)} />
                : <ChooseBlock label={`New owner of ${id}`} button="Hand it over" names={names} without={owners.length === 1 ? owners : []} onChoose={(to) => act((p) => handOverRequirement(p, id, to), `Block ${nameOf(to)} owns ${id} now.`)} />}
            </Editing>
          </>
        )}
        {(offered('high') || allocated.length > 0) && (
          <>
            <h3>Allocated to</h3>
            {allocated.length === 0 ? <p className="secondary">It is allocated to no block.</p> : (
              <Paged what="blocks" pages={pages} page={now} onPage={setPage}>{blocks(pages[now].flatMap((s) => allocated.slice(s.from, s.to)), 'high')}</Paged>
            )}
            <Editing>
              <ChooseBlock label={`Block to allocate ${id} to`} button="Allocate" names={names} without={allocated} onChoose={(to) => act((p) => allocateRequirement(p, to, { id }), `Allocated ${id} to block ${nameOf(to)}.`)} />
            </Editing>
          </>
        )}
      </Panel>
    </section>
  );
}
