import { useMemo, useState } from 'react';
import { executionChanges } from '../../../../core/blocks/merged';
import type { Design, Project } from '../../../../core/model/types';
import { differences } from './describe';
import { Diagrams, firstParent, type Shown } from './Diagrams';
import { PickList } from './PickList';
import './compare.css';

/** Two versions of the blocks on the diagram, for a review. Nothing here changes the project (issue 463). */

type Software = Pick<Design, 'blocks' | 'blockTypes'>;

export function Comparison({ project, before, after, names }: {
  /** Whose places of today are used, also for a baseline, which holds none. */
  project: Project;
  before: Software;
  after: Software;
  names: [string, string];
}) {
  const [was, is] = names;
  const versions = useMemo((): Shown[] => {
    const as = (d: Software): Project => ({ ...project, blocks: d.blocks as Project['blocks'], blockTypes: d.blockTypes as Project['blockTypes'] });
    return [{ name: `Before: ${was}`, project: as(before) }, { name: `After: ${is}`, project: as(after) }];
  }, [project, before, after, was, is]);
  const [a, b] = [versions[0].project!, versions[1].project!];
  const places = useMemo(() => [project], [project]);
  const found = useMemo(() => differences(a, b), [a, b]);
  const runs = useMemo(() => executionChanges(a, b), [a, b]);
  const [shown, setShown] = useState(1);
  const [chosen, setChosen] = useState<string>();
  const [turned, setTurned] = useState<string>();
  const [item, setItem] = useState<string>();
  const parent = turned ?? found.find((x) => `${x.parent} ${x.item}` === chosen)?.parent ?? firstParent([a, b]);
  const pick = (key: string) => {
    const x = found.find((d) => `${d.parent} ${d.item}` === key)!;
    setChosen(key);
    setTurned(x.parent);
    setItem(x.item);
  };
  return (
    <div className="cm-cols">
      <Diagrams versions={versions} places={places} shown={shown} onShow={setShown} parent={parent} onParent={(p) => { setTurned(p); setItem(undefined); }} item={item} onItem={setItem} />
      <div className="cm-side">
        <div>
          <h3>What differs</h3>
          {found.length ? <PickList label="What differs" items={found.map((x) => ({ key: `${x.parent} ${x.item}`, text: x.text }))} at={chosen} onPick={pick} />
            : <p className="muted">The blocks are the same in both.</p>}
        </div>
        <div className="cm-result">
          <h3>How the program runs</h3>
          {runs.length ? <ul aria-label="How the program runs">{runs.map((x, i) => <li key={i}>{x.text}</li>)}</ul> : <p className="muted">The blocks run as before.</p>}
        </div>
      </div>
    </div>
  );
}
