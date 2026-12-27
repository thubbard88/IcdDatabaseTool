import { publishOnPage } from '../../lib/editPlaces';
import type { InstanceDesign } from '../../../core/instances/types';
import { Go } from '../../lib/router';
import { deviceById, devicesWith } from '../../../core/lookup';
import type { Project } from '../../../core/model/types';
import { LruLinks } from './LruLinks';

/** Under the matrix of Routing: the LRUs of the selected cell or message, and a publisher that is set on its own page. */
export function WhereChanged({ project: p, design, messageId, device, name }: { project: Project; design: InstanceDesign; messageId: string; device?: string; /** What the message is called. */ name: string }) {
  const from = 'Routing';
  const senders = devicesWith(p, messageId, 'P').map((x) => x.id);
  if (!device) {
    return senders.length ? <p className="callout">{name} is sent by {senders.map((x, i) => <span key={x}>{i > 0 && ', '}<LruLinks project={p} design={design} name={x} from={from} /></span>)}.</p> : null;
  }
  const uid = deviceById(p, device)?.uid;
  if (uid && publishOnPage(design, messageId, uid)) {
    return <p className="callout">{device} publishes {name} on its own page. <Go to="devices" param={device} target={{ show: 'published' }} comeBack={{ label: from }}>Open {device} › Sends</Go></p>;
  }
  // The head of the column leads to the LRU, so a box with that link alone is not drawn.
  return null;
}
