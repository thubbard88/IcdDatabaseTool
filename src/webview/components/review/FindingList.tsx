import type { KeyboardEvent, ReactNode } from 'react';
import type { Disposition, Project } from '../../../core/model/types';
import type { Finding } from '../../../core/checks';
import { signedBy } from '../../../core/dispositions';
import { Level } from '../ui';
import { actionText, TargetLink, type Leave } from './Inspector';
import { Editing } from '../readOnly/Editing';

/** The open findings. One can be selected, with the mouse, Tab and Enter, or the arrow keys. */
export function FindingList({ project, shown, selected, earlier, isReviewed, onSelect, onChoose, onLeave, accepting, onAccept, acceptForm }: {
  project: Project;
  shown: Finding[];
  selected?: string;
  earlier: Map<string, Disposition>;
  isReviewed: (f: Finding) => boolean;
  /** `focus` is set when the keyboard moved the selection to another row. */
  onSelect: (id: string, focus: boolean) => void;
  /** The finding has several targets: show them to choose from. */
  onChoose: (f: Finding) => void;
  onLeave: Leave;
  /** The finding whose reason is being asked for. */
  accepting: string | null;
  onAccept: (id: string) => void;
  acceptForm: (f: Finding) => ReactNode;
}) {
  const move = (e: KeyboardEvent, i: number) => {
    const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: shown.length - 1 }[e.key];
    if (to === undefined || !shown[to]) return;
    e.preventDefault();
    onSelect(shown[to].id, true);
  };
  return (
    <div className="review-list" data-review="list">
      <table className="t">
        <thead>
          <tr>
            <th scope="col" style={{ width: '24%' }}>Item</th>
            <th scope="col" style={{ width: '12%' }}>Level</th>
            <th scope="col" style={{ width: '42%' }}>Problem</th>
            <th scope="col" style={{ width: '22%' }}>Next step</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((f, i) => {
            const was = earlier.get(f.id);
            const [only] = f.targets;
            return (
              <tr
                key={f.id} className={f.id === selected ? 'selected' : undefined}
                onClick={(e) => { if (!(e.target as Element).closest('a, button, form')) onSelect(f.id, false); }}
              >
                <th scope="row">
                  <button type="button" className="review-pick" data-review={`row:${f.id}`} aria-pressed={f.id === selected} onClick={() => onSelect(f.id, false)} onKeyDown={(e) => move(e, i)}>{f.item}</button>
                  {f.record && <div className="mono muted" style={{ fontWeight: 400, fontSize: 12 }}>{f.record}</div>}
                  {f.id === selected && <div className="muted" style={{ fontWeight: 400 }}>Selected</div>}
                </th>
                <td><Level level={f.level} />{isReviewed(f) && <div className="muted">Looked at, still open</div>}</td>
                <td>
                  {f.text}
                  {was && <div className="warn">Reopened: this has changed since it was accepted. Earlier reason: {was.reason} ({signedBy(was)})</div>}
                  {accepting === f.id && acceptForm(f)}
                </td>
                <td>
                  {f.targets.length > 1 && only.way && <div style={{ marginBottom: 6 }}><TargetLink project={project} finding={f} target={only} name={`go:${f.id}`} comeBack="Checks" onLeave={onLeave}>{only.way}</TargetLink></div>}
                  {f.targets.length > 1
                    ? <button type="button" className="btn" data-review={`choose:${f.id}`} aria-label={`Choose from ${f.targets.length} places for ${f.item}`} onClick={() => onChoose(f)}>Choose from {f.targets.length}</button>
                    : only && <TargetLink project={project} finding={f} target={only} name={`go:${f.id}`} comeBack="Checks" onLeave={onLeave}>{actionText(only)}</TargetLink>}
                  {f.level === 'Warning' && accepting !== f.id && (
                    <div>
                      <Editing><button type="button" className="btn" style={{ marginTop: 6 }} data-review={`accept:${f.id}`} aria-label={`Accept warning for ${f.item}`} onClick={() => onAccept(f.id)}>Accept with a reason</button></Editing>
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
