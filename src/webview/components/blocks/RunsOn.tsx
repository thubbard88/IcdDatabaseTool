import { useState } from 'react';
import { setBlock } from '../../../core/blocks/edit';
import type { SoftwareBlock } from '../../../core/model/types';
import { useProject } from '../../model/store';
import type { Act } from './Fields';
import { lruName } from './Properties';

/** The LRUs that run a root block. Redundant LRUs run one program, so it is a list. */
export function RunsOn({ block, act }: { block: SoftwareBlock; act: Act }) {
  const { project } = useProject();
  const [why, setWhy] = useState<string>();
  const held = block.lrus ?? [];
  const others = project.devices.filter((d) => d.uid !== undefined && !held.includes(d.uid)).sort((a, b) => a.id.localeCompare(b.id));
  const set = (said: string, lrus: string[]) => setWhy(act(said, (p) => setBlock(p, block.id, { lrus })));
  return (
    <fieldset className="bk-add">
      <legend>LRUs that run it</legend>
      {held.length === 0 && <p className="secondary">No LRU.</p>}
      <ul className="bk-choices">
        {held.map((uid) => (
          <li key={uid}>
            {lruName(project, uid)}{' '}
            <button type="button" className="btn" aria-label={`Take away ${lruName(project, uid)}`} onClick={() => set(`Took ${lruName(project, uid)} away from block ${block.name}`, held.filter((x) => x !== uid))}>Take away</button>
          </li>
        ))}
      </ul>
      <label><span>Add an LRU</span>
        <select value="" onChange={(e) => { const uid = e.target.value; if (uid) set(`Added ${lruName(project, uid)} to block ${block.name}`, [...held, uid]); }}>
          <option value="">choose</option>
          {others.map((d) => <option key={d.uid} value={d.uid}>{d.id}</option>)}
        </select>
      </label>
      {why !== undefined && <p className="bk-why" role="alert">{why}</p>}
    </fieldset>
  );
}
