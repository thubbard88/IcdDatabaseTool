import { useMemo } from 'react';
import { Go, navigate } from '../lib/router';
import { placeOfName, searchNames, whereOf, type SoftwareName } from '../lib/softwareNames';
import { useView } from '../lib/useView';
import { useProject } from '../model/store';
import { Panel } from './ui';

const SHOWN = 50;
const WHAT = { variable: 'Variable', 'software requirement': 'Requirement', 'simulation signal': 'Simulation signal' };

/** From a name in the code or the simulation to its signal, over all LRUs. */
export function FindName() {
  const { project } = useProject();
  const [search, setSearch] = useView('software/find', '');
  const found = useMemo(() => searchNames(project, search), [project, search]);
  const open = (n: SoftwareName) => {
    const { screen, param, target } = placeOfName(n);
    navigate(screen, param, target);
    // The row can be of an LRU that is only shown now.
    requestAnimationFrame(() => {
      const cell = `[data-signal="${n.signal.id}"] [data-col="${n.kind === 'simulation signal' ? 'simulation' : 'fsw'}"]`;
      (document.querySelector<HTMLElement>(`[data-message~="${n.message}"]${cell}`) ?? document.querySelector<HTMLElement>(cell))?.focus();
    });
  };
  return (
    <>
      <label className="field" style={{ maxWidth: 560 }}>
        <span>Find in all LRUs</span>
        <input type="search" value={search} placeholder="Software variable, requirement or simulation signal" onChange={(e) => setSearch(e.target.value)} />
      </label>
      {search.trim() !== '' && (
        <Panel title="Found" note={<span role="status">{found.length > SHOWN ? `${SHOWN} of ${found.length} shown, type to narrow` : `${found.length} found`}</span>}>
          {found.length === 0 ? <p className="muted">No software variable, requirement or simulation signal matches in any LRU.</p> : (
            <div className="scroll-x" style={{ maxHeight: 360, overflowY: 'auto' }}>
              <table className="t" style={{ minWidth: 680 }} aria-label="Found in all LRUs">
                <thead><tr><th scope="col">Name</th><th scope="col">What it is</th><th scope="col">LRU</th><th scope="col">Signal</th></tr></thead>
                <tbody>
                  {found.slice(0, SHOWN).map((n) => (
                    <tr key={`${n.kind}|${n.text}|${n.devices[0]}|${n.signal.id}|${n.mapping.subscriptionId ?? ''}`}>
                      <th scope="row"><button type="button" className="sig-link mono" title={n.handled ? 'Go to its row' : 'The LRU does not handle this signal any more. Opens the signal'} onClick={() => open(n)}>{n.text}</button></th>
                      <td>{WHAT[n.kind]}</td>
                      <td>{whereOf(n)}{!n.handled && <div className="warn">Not routed there any more</div>}</td>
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
