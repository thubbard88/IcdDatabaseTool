import { newest, targetOf, titleOf, type Description } from '../../../core/descriptions/list';
import { useEffect, useRef, useState } from 'react';
import type { Target } from '../../../core/places';
import { list } from '../../../core/routing';

/** LRUs named in a row. The rest are counted. */
const NAMED = 4;
const installedText = (x: Description) => {
  const names = x.installed.map((y) => y.name ?? y.id);
  return !names.length ? 'not installed yet' : `installed as ${names.length > NAMED ? `${names.slice(0, NAMED).join(', ')} and ${names.length - NAMED} more` : list(names)}`;
};

/** With more than this, the list is searched. */
const SEARCHED = 8;

/** Every word typed, in the title, the part number, the name of its specification or an LRU installed from it. */
const found = (x: Description, words: string[]) => {
  const text = [titleOf(x), x.type?.partNumber, x.owner && newest(x.owner).name, ...x.installed.map((y) => y.name ?? y.id)].filter(Boolean).join('\n').toLowerCase();
  return words.every((w) => text.includes(w));
};

export function DescriptionList({ all, open, onOpen }: { all: Description[]; open?: Description; onOpen: (t: Target) => void }) {
  const [search, setSearch] = useState('');
  const words = all.length > SEARCHED ? search.toLowerCase().split(/\s+/).filter(Boolean) : [];
  const shown = words.length ? all.filter((x) => found(x, words)) : all;
  const box = useRef<HTMLUListElement>(null);
  // The one that is open is brought into the list's own box, without moving the page.
  useEffect(() => {
    const list = box.current, at = list?.querySelector<HTMLElement>('[aria-current]');
    if (list && at && (at.offsetTop < list.scrollTop || at.offsetTop + at.offsetHeight > list.scrollTop + list.clientHeight)) list.scrollTop = at.offsetTop;
  }, [open?.key]);
  return (
    <>
      {all.length > SEARCHED && <input type="search" aria-label="Search descriptions" placeholder="Name, part number or LRU" value={search} onChange={(e) => setSearch(e.target.value)} />}
      <ul ref={box}>
        {shown.map((x) => (
          <li key={x.key}>
            <button type="button" className="desc-item" aria-current={x === open ? 'page' : undefined} onClick={() => onOpen(targetOf(x))}>
              <strong>{titleOf(x)}</strong>
              {x.type?.partNumber && <span>part {x.type.partNumber}</span>}
              {!x.type && <span className="warn">no hardware</span>}
              {/* Several can share the hardware, and are told apart by what they say of it. */}
              {x.owner ? newest(x.owner).name !== titleOf(x) && <span>{newest(x.owner).name}</span> : <span className="warn">only its ports so far</span>}
              <span>{installedText(x)}</span>
            </button>
          </li>
        ))}
      </ul>
      {!shown.length && <p className="muted" role="status">No description has these words.</p>}
    </>
  );
}
