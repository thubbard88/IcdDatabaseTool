import { editText, type StagedEdit } from '../../lib/guided/hardware';
import type { Project } from '../../../core/model/types';
import { Panel } from '../ui';
import { controlId } from './fields';

/** Hardware that is defined in the draft only, with the way to take each part back. `hardware` is the project with it in. */
export function StagedPanel({ hardware, staged, problems, onRemove }: { hardware: Project; staged: StagedEdit[]; problems: { index: number; text: string }[]; onRemove: (index: number) => void }) {
  return (
    <Panel title="Staged definitions" note="Part of this draft only">
      {staged.length === 0 ? <p className="muted" style={{ fontSize: 13 }}>None. The hardware in the project is used as it is.</p> : (
        <ul className="as-list">
          {staged.map((e, i) => {
            const why = problems.find((x) => x.index === i)?.text;
            return (
              <li key={i} id={controlId(`staged-${i}`)} tabIndex={-1} style={{ marginBottom: 8 }}>
                {editText(hardware, e)}. <button type="button" className="sig-link" aria-label={`Take back: ${editText(hardware, e)}`} onClick={() => onRemove(i)}>Take back</button>
                {why && <p className="as-error">{why}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
