import { newest, targetOf, titleOf, type Description } from '../../lib/descriptions/list';
import type { Target } from '../../lib/router';
import { list } from '../../lib/routing';

/** LRUs named in a row. The rest are counted. */
const NAMED = 4;
const installedText = (x: Description) => {
  const names = x.installed.map((y) => y.name ?? y.id);
  return !names.length ? 'not installed yet' : `installed as ${names.length > NAMED ? `${names.slice(0, NAMED).join(', ')} and ${names.length - NAMED} more` : list(names)}`;
};

export function DescriptionList({ all, open, onOpen }: { all: Description[]; open?: Description; onOpen: (t: Target) => void }) {
  return (
    <ul>
      {all.map((x) => (
        <li key={x.key}>
          <button type="button" className="desc-item" aria-current={x === open ? 'page' : undefined} onClick={() => onOpen(targetOf(x))}>
            <strong>{titleOf(x)}</strong>
            <span>{x.type ? x.type.partNumber ? `part ${x.type.partNumber}` : 'no part number' : <span className="warn">no hardware</span>}</span>
            {/* Several can share the hardware, and are told apart by what they say of it. */}
            {x.owner ? newest(x.owner).name !== titleOf(x) && <span>{newest(x.owner).name}</span> : <span className="warn">only its ports so far</span>}
            <span>{installedText(x)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
