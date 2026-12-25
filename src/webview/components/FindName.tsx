import { useMemo } from 'react';
import { searchAll, type Found } from '../lib/bindings/search';
import { Go, href, navigate } from '../lib/router';
import { useProject } from '../model/store';
import { Panel } from './ui';

const SHOWN = 50;

/** The search over all LRUs: from a signal, a name in software or a requirement to its row. */
export function FindName({ search, onSearch, onOpen, onClear }: {
  search: string;
  onSearch: (search: string) => void;
  /** Before the address changes, so that the column of the hit can be shown. */
  onOpen: (found: Found) => void;
  /** Clears the search and the filters of the grid. */
  onClear: () => void;
}) {
  const { project } = useProject();
  const found = useMemo(() => searchAll(project, search), [project, search]);
  const open = (n: Found) => {
    onOpen(n);
    const same = location.hash === href(n.screen, n.param, n.target);
    navigate(n.screen, n.param, n.target);
    // A link to another row is followed by the page. To the one in the address, only the focus has to go back.
    if (same) requestAnimationFrame(() => {
      const cell = `[data-signal="${n.signal.id}"] [data-col="${n.col}"]`;
      const at = n.target?.message;
      (document.querySelector<HTMLElement>(`[data-message~="${at}"]${cell}`) ?? document.querySelector<HTMLElement>(cell))?.focus();
    });
  };
  return (
    <>
      <label className="field" style={{ maxWidth: 560 }}>
        <span>Find in all LRUs</span>
        <input type="search" value={search} placeholder="Signal name or ID, variable path or requirement" onChange={(e) => onSearch(e.target.value)} />
      </label>
      {search.trim() !== '' && (
        <Panel title="Found" note={<span role="status">{found.length > SHOWN ? `${SHOWN} of ${found.length} shown, type to narrow` : `${found.length} found`}</span>}>
          {found.length === 0 ? (
            <div className="stack">
              <p className="muted">Nothing matches “{search.trim()}” in any LRU. Searched: signal names and IDs, variable paths of every target, and requirement IDs.</p>
              <div><button type="button" className="btn" onClick={onClear}>Clear filters</button></div>
            </div>
          ) : (
            <div className="scroll-x" style={{ maxHeight: 360, overflowY: 'auto' }}>
              <table className="t" style={{ minWidth: 680 }} aria-label="Found in all LRUs">
                <thead><tr><th scope="col">Name</th><th scope="col">What it is</th><th scope="col">LRU</th><th scope="col">Signal</th></tr></thead>
                <tbody>
                  {found.slice(0, SHOWN).map((n) => (
                    <tr key={n.key}>
                      <th scope="row"><button type="button" className="sig-link mono" title={n.handled ? 'Go to its row' : 'The LRU does not handle this signal any more. Opens the signal'} onClick={() => open(n)}>{n.text}</button></th>
                      <td>{n.what}</td>
                      <td>{n.where}{!n.handled && <div className="warn">Not routed there any more</div>}</td>
                      <td><Go to="signals" param={n.signal.id}>{n.signal.name}</Go></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}
    </>
  );
}
