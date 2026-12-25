import { publishOnPage, receiverOnPage } from '../../lib/editPlaces';
import type { InstanceDesign } from '../../lib/instances/types';
import { Go } from '../../lib/router';
import { deviceById, devicesWith, roleOf } from '../../lib/lookup';
import type { Project } from '../../model/types';
import { LruLinks } from './LruLinks';

/** Under the matrix of Routing: where the roles of the selected cell or message are changed. */
export function WhereChanged({ project: p, design, messageId, device, name }: { project: Project; design: InstanceDesign; messageId: string; device?: string; /** What the message is called. */ name: string }) {
  const from = 'Routing';
  const senders = devicesWith(p, messageId, 'P').map((x) => x.id);
  if (!device) {
    return senders.length ? <p className="callout">{name} is sent by {senders.map((x, i) => <span key={x}>{i > 0 && ', '}<LruLinks project={p} design={design} name={x} from={from} /></span>)}.</p> : null;
  }
  const role = roleOf(p, messageId, device);
  const uid = deviceById(p, device)?.uid;
  if (receiverOnPage(p, design, messageId, device)) {
    return (
      <p className="callout">
        Whether {device} receives {name} is chosen on its Receives page.{role === 'S' && ' Which paths count is still chosen here, as Receives covers every path.'}{' '}
        <Go to="devices" param={device} target={{ show: 'receives' }} comeBack={{ label: from }}>Open {device} › Receives</Go>
      </p>
    );
  }
  if (uid && publishOnPage(design, messageId, uid)) {
    return <p className="callout">{device} publishes {name} on its own page. <Go to="devices" param={device} target={{ show: 'published' }} comeBack={{ label: from }}>Open {device} › Sends</Go></p>;
  }
  // A cell of an LRU that sends nothing and has no role, for a message that nobody sends.
  return (
    <p className="callout">
      {role !== 'P' && !senders.length && <>Its receiver is chosen here, as no LRU sends {name} yet and Receives does not list it. </>}
      <LruLinks project={p} design={design} name={device} from={from} />
    </p>
  );
}
