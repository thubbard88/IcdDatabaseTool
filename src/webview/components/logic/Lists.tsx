import { portsInOrder } from '../../../core/blocks/find';
import { elementsOf, portCount, shapeOf } from '../../../core/blocks/logic/edit';
import { logicOf } from '../../../core/blocks/logic/record';
import type { LogicFault } from '../../../core/blocks/logic/rules';
import type { SoftwareBlock } from '../../../core/model/types';
import { useProject } from '../../model/store';
import { Panel } from '../ui';
import { faceWith } from './drawing';
import { elementName, portWords, shapeWords } from './words';

/** All that the diagram shows, as tables: for those who do not see the picture, and for large diagrams. */

export function LogicLists({ block, names, faults, item, values, onSelect }: {
  block: SoftwareBlock;
  names: ReadonlyMap<string, string>;
  faults: readonly LogicFault[];
  item?: string;
  values?: ReadonlyMap<string, string>;
  onSelect: (id: string) => void;
}) {
  const { project } = useProject();
  const logic = logicOf(project, block.id);
  const ports = portsInOrder(block).filter((x) => !x.call);
  const wrong = (id: string) => faults.filter((f) => f.about.includes(id)).map((f, i) => <div key={i}><strong>! Error.</strong> {f.text}</div>);
  const pick = (id: string, label = names.get(id)) => <button type="button" className="sig-link" aria-current={id === item || undefined} onClick={() => onSelect(id)}>{label}</button>;
  const from = (id: string | undefined) => (id === undefined ? 'nothing' : names.get(id) ?? 'something that is gone');
  return (
    <>
      <Panel title={`Elements of ${block.name}`}>
        {!elementsOf(block).length ? <p className="secondary">No elements yet.</p> : (
          <div className="scroll-x">
            <table className="t" aria-label={`Elements of ${block.name}`}>
              <thead><tr><th scope="col">Name</th><th scope="col">Element</th><th scope="col">Shows</th><th scope="col">Comes from</th><th scope="col">Gives</th>{values && <th scope="col">Value</th>}<th scope="col">Errors</th></tr></thead>
              <tbody>
                {/* Damaged data can have an ID twice. */}
                {elementsOf(block).map((e, i) => (
                  <tr key={i} className={e.id === item ? 'selected' : undefined}>
                    <th scope="row">{pick(e.id)}</th>
                    <td>{elementName(e)}</td>
                    <td>{faceWith(project, block.id, e.id)}</td>
                    <td>{Array.from({ length: Math.min(portCount(e) ?? 0, 256) }, (_, i) => <div key={i}>{portWords(e, i + 1)}: {from(e.from?.[i + 1])}</div>)}</td>
                    <td>{shapeWords(project, shapeOf(logic, { element: e.id }))}</td>
                    {values && <td>{values.get(e.id) ?? '–'}</td>}
                    <td>{wrong(e.id)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <Panel title={`Ports of ${block.name}`}>
        {!ports.length ? <p className="secondary">No ports yet.</p> : (
          <div className="scroll-x">
            <table className="t" aria-label={`Ports of ${block.name}`}>
              <thead><tr><th scope="col">Name</th><th scope="col">Direction</th><th scope="col">Type</th><th scope="col">Comes from</th><th scope="col">Errors</th></tr></thead>
              <tbody>
                {ports.map((x, i) => (
                  <tr key={i} className={x.id === item ? 'selected' : undefined}>
                    <th scope="row">{pick(x.id)}</th>
                    <td>{x.direction === 'in' ? 'in port' : 'out port'}</td>
                    <td>{shapeWords(project, logic[x.direction === 'in' ? 'inputs' : 'outputs'].find((y) => y.id === x.id)?.type)}</td>
                    <td>{x.direction === 'out' ? from(x.from) : ''}</td>
                    <td>{wrong(x.id)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );
}
