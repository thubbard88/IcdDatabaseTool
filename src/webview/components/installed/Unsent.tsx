import { useState } from 'react';
import { transmit } from '../../../core/instances/installations';
import { deviceName } from '../../../core/instances/values';
import type { InstanceView } from '../../lib/instances/view';
import { Go } from '../../lib/router';
import { unsentOf } from '../../../core/unsent';
import { useInstances } from '../../model/instances';
import type { Run } from '../instances/Installation';
import { Problems } from '../instances/Revisions';
import { Editing } from '../readOnly/Editing';
import { useDone } from '../useDone';

/** That wiring alone sends nothing, for each wired port that stays silent, with what would be sent there. The reader decides. */
export function Unsent({ view, device, run, bus, named }: { view: InstanceView; device: string; run: Run; /** Only on the bus of this name. */ bus?: string; /** The LRU is said, where the page is not its own. */ named?: boolean }) {
  const name = deviceName(view.design, device);
  return unsentOf(view.project, view.design, device).filter((x) => bus === undefined || x.bus.name === bus).map((x) => (
    <div key={x.port} className="row callout" role="group" aria-label={`Nothing is sent by ${name} ${x.port}`}>
      <p>{named ? `${name} ${x.port}` : x.port} is wired to {x.bus.name}, and {name} sends nothing on that bus. Wiring alone sends nothing.</p>
      {x.messages.map((m) => (m.way ? (
        <Editing key={m.id}>
          <button type="button" className="btn" onClick={() => run((d, newId) => transmit(d, m.id, { bus: x.bus.id, ...m.way! }, newId), `${name} sends ${m.name} on ${x.bus.name}.`)}>Put {m.name} on {x.bus.name}</button>
        </Editing>
      ) : <Go key={m.id} to="messages" param={m.id}>Put {m.name} on a bus</Go>))}
    </div>
  ));
}

/** The same for every LRU on one bus, as after a connection was added. */
export function UnsentOn({ bus }: { bus: string }) {
  const view = useInstances();
  const [said, setSaid] = useDone();
  const [failed, setFailed] = useState<string[]>([]);
  const run: Run = (edit, text) => {
    const { problems } = view.run(edit);
    setFailed(problems);
    setSaid(problems.length ? '' : text);
    return !problems.length;
  };
  return (
    <>
      <p role="status" className={said ? 'ok' : 'sr-only'}>{said}</p>
      <Problems title="Nothing was changed" problems={failed} />
      {view.design.devices.map((d) => <Unsent key={d.id} view={view} device={d.id} run={run} bus={bus} named />)}
    </>
  );
}
