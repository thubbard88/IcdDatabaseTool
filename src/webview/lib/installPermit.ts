import { editRecords } from './editRecords';
import { nextLabel } from './instances/labels';
import { editInterface, reviseFrom } from './instances/revisions';
import { inTurn } from './instances/sharedEdit';
import type { Edited, InstanceDesign, InterfaceRevision, NewId } from './instances/types';
import { deviceName, interfaceRevision } from './instances/values';
import type { Project } from '../../core/model/types';
import { list, plural } from './routing';

/**
 * While LRUs are installed: the description may let each set the address of a frame of its own, where two of them would
 * have the same on one bus. A draft revision is changed as it is. A released one stays, and a new draft revision takes
 * the change. It is part of the draft of the wizard, so it is made with the LRUs, and Undo takes both back.
 */

/** Marks the outputs, by InterfaceOutput.id. */
const allow = (outputs: string[]) => (x: Omit<InterfaceRevision, 'id' | 'label' | 'state' | 'basedOn'>) =>
  ({ ...x, outputs: x.outputs.map((o) => (outputs.includes(o.id) && !o.configurable.includes('address') ? { ...o, configurable: ['address' as const, ...o.configurable] } : o)) });

const ownerOf = (d: InstanceDesign, revision: string) => d.interfaces.find((x) => x.revisions.some((r) => r.id === revision));

function permit(d: InstanceDesign, revision: string, outputs: string[], newId: NewId): Edited {
  const own = interfaceRevision(d, revision);
  if (own?.state !== 'released') return editInterface(d, revision, allow(outputs), newId);
  return inTurn([
    (so, give) => reviseFrom(so, revision, nextLabel(ownerOf(so, revision)!.revisions, own.label), give),
    (so, give) => editInterface(so, ownerOf(so, revision)!.revisions.at(-1)!.id, allow(outputs), give),
  ])(d, newId);
}

/** The project with it. Where the revision is released, a new one is the last of its description. */
export function permitted(p: Project, d: InstanceDesign, revision: string, outputs: string[]): Project {
  const own = interfaceRevision(d, revision);
  const known = own ? outputs.filter((id) => own.outputs.some((o) => o.id === id)) : [];
  if (!own || !known.length) return p;
  // With a problem the project stays as it is, and the step goes on saying that the address cannot be set.
  return editRecords(p, (now, newId) => permit(now, revision, known, newId)).project;
}

/** What the button changes, before it is pressed. */
export function permitText(d: InstanceDesign, own: InterfaceRevision): string {
  const users = d.devices.filter((x) => x.interfaceRevision === own.id).map((x) => deviceName(d, x.id));
  const who = users.length > 5 ? plural(users.length, 'installed LRU') : list(users);
  if (own.state === 'released') {
    const label = nextLabel(ownerOf(d, own.id)!.revisions, own.label);
    return `${own.name} ${own.label} is released and stays as it is. A new draft revision ${label} is made, and these LRUs are installed from it.${users.length ? ` ${who} ${users.length === 1 ? 'stays' : 'stay'} on ${own.label}.` : ''}`;
  }
  return `It changes the draft revision ${own.name} ${own.label}.${users.length ? ` ${who} ${users.length === 1 ? 'uses' : 'use'} it too: ${users.length === 1 ? 'it' : 'each'} may then set its own, and ${users.length === 1 ? 'keeps the address it has' : 'all keep the addresses they have'}.` : ' No other LRU uses it.'}`;
}
