import { availability } from '../../../core/eligibility';
import type { PathRow } from '../../../core/bindings/rows';
import { realizationsOf } from '../../../core/lookup';
import { Go } from '../../lib/router';
import { useProject } from '../../model/store';
import { Mend } from '../installed/Why';

/** Of a signal that nothing carries: the way to the place where a path of it can be made. */
export function PathMaker({ row, tabIndex }: { row: PathRow; tabIndex?: number }) {
  const { project } = useProject();
  const message = row.messages[0];
  // A path that only a fault of the wiring takes away is put right at the LRU.
  if (row.noPath?.missing.length) return <Go to="devices" param={row.device} tabIndex={tabIndex}>Open {row.device}</Go>;
  if (!realizationsOf(project, message.id).length) return <Go to="messages" param={message.id} tabIndex={tabIndex}>Put it on a bus</Go>;
  const reason = row.role === 'Receives' ? availability(project, row.device, message.id).reasons[0] : undefined;
  if (reason) return <Mend project={project} lru={row.device} reason={reason} what={message.name} tabIndex={tabIndex} />;
  // It is sent, and no frame or channel of it carries this signal.
  return <Go to="messages" param={message.id} tabIndex={tabIndex}>Open the message</Go>;
}
