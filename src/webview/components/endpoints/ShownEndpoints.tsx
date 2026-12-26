import type { Column } from '../../lib/bindings/columns';
import { ChooseEndpoints } from './ChooseEndpoints';
import { AddEndpoint } from './AddEndpoint';

/** Which endpoints the table shows: a chip for each, with the button that takes it off the page. That changes no name. */
export function ShownEndpoints({ all, shown, onShown }: { all: Column[]; shown: Column[]; onShown: (targets: string[]) => void }) {
  return (
    <div className="ep-shown" role="group" aria-label="Software endpoints shown">
      <span className="muted">Software endpoints shown, {shown.length} of {all.length}</span>
      {shown.map((c) => (
        <span key={c.key} className="ep-chip">
          {c.name} {!c.apart && <span className="bd-mark">in the ICD</span>}
          <button type="button" aria-label={`Take ${c.name} off this page`} title="Take it off this page. Its variables stay." onClick={() => onShown(shown.filter((x) => x !== c).map((x) => x.target))}>×</button>
        </span>
      ))}
      <ChooseEndpoints all={all} shown={shown} onShown={onShown} />
      <AddEndpoint onAdded={(targets) => onShown([...shown.map((x) => x.target), ...targets])} />
    </div>
  );
}
