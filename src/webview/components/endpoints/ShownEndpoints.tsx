import { useState } from 'react';
import type { Column } from '../../../core/bindings/columns';
import { list } from '../../../core/routing';
import { ChooseEndpoints } from './ChooseEndpoints';
import { AddEndpoint } from './AddEndpoint';
import type { useShownEndpoints } from './useShownEndpoints';

/** Which endpoints the table shows: a chip for each, with the button that takes it off the page. That changes no name. */
export function ShownEndpoints({ device, of: { all, shown, setShown, show, madeRoom } }: { /** The LRU by name. */ device: string; of: ReturnType<typeof useShownEndpoints> }) {
  const [adding, setAdding] = useState(false);
  return (
    <>
      <div className="ep-shown" role="group" aria-label="Software endpoints shown">
        <span className="muted">Software endpoints shown, {shown.length} of {all.length}</span>
        {shown.map((c) => (
          <span key={c.key} className="ep-chip">
            {c.name} {!c.apart && <span className="bd-mark">in the ICD</span>}
            <button type="button" aria-label={`Take ${c.name} off this page`} title="Take it off this page. Its variables stay." onClick={() => setShown(shown.filter((x) => x !== c).map((x) => x.target))}>×</button>
          </span>
        ))}
        <ChooseEndpoints device={device} all={all} shown={shown} onShown={setShown} onAdd={() => setAdding(true)} />
        <AddEndpoint open={adding} setOpen={setAdding} onAdded={show} />
      </div>
      <div role="status" className="ep-live">{madeRoom && <MadeRoomSays all={all} {...madeRoom} />}</div>
    </>
  );
}

/** Said when four were shown already. Nothing is said once what was added is gone again, as after Undo. */
function MadeRoomSays({ all, added, out, left }: { all: Column[]; added: string[]; out: string[]; left: string[] }) {
  const names = (ids: string[]) => ids.flatMap((id) => all.find((c) => c.target === id)?.name ?? []);
  const [on, off, no] = [names(added), names(out), names(left)];
  if (!on.length) return null;
  const are = (x: string[]) => `${list(x)} ${x.length === 1 ? 'is' : 'are'}`;
  return (
    <p className="ep-note-room">
      {are(on)} shown now. Four fit side by side{off.length > 0 && <>, so {are(off)} not shown any more</>}.{no.length > 0 && <> {are(no)} not shown.</>} No variable is lost. Choose endpoints shows others.
    </p>
  );
}
