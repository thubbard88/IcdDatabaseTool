import { useMemo } from 'react';
import { jumpTo } from '../../lib/jump';
import { lruCounts } from '../../../core/lruCounts';
import { plural } from '../../../core/routing';
import type { Device } from '../../../core/model/types';
import { useProject } from '../../model/store';

/** One line under the name of an LRU: what it sends and receives, each with a jump to it, and jumps to its connections and its software variables. */
export function Exchanges({ device }: { device: Device }) {
  const { project } = useProject();
  const c = useMemo(() => lruCounts(project, device), [project, device]);
  // An LRU without a description has one list for both.
  return (
    <p className="lru-counts">
      <button type="button" className="jump" onClick={() => jumpTo('lru-sends')}>{c.sends}</button>, <button type="button" className="jump" onClick={() => jumpTo('lru-receives', 'lru-sends')}>{c.receives}</button>.
      {c.missed > 0 && <span className="warn"> {plural(c.missed, 'message')} to it {c.missed === 1 ? 'is' : 'are'} not delivered.</span>}
      {' '}<button type="button" className="jump" onClick={() => jumpTo('lru-connections')}>See its connections</button>
      {' '}<button type="button" className="jump" onClick={() => jumpTo('lru-variables')}>See its software variables</button>
    </p>
  );
}
