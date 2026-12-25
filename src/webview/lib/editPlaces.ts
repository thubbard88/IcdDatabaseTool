import { sentOf } from './instances/installed';
import { stepFor } from './instances/roles';
import type { InstanceDesign } from './instances/types';
import { configurable, deviceName, deviceOf, interfaceRevision, messageOf, setHere } from './instances/values';
import { deviceById, devicesWith, roleOf } from './lookup';
import type { Target } from './router';
import type { Project, Role } from '../model/types';

/**
 * Which edits of Signals, Messages and Routing are made on the page of an installed LRU instead (issue 307), record by
 * record. Where this says no, the edit stays where it was, so that none is out of reach and none is offered twice.
 */

/** Whether Receives of an LRU, by the name that the project has for it, can make and remove its subscription to a message. */
export function receiverOnPage(p: Project, d: InstanceDesign, messageId: string, name: string): boolean {
  const x = deviceById(p, name);
  if (!x || !d.devices.some((y) => y.id === x.uid)) return false;
  const role = roleOf(p, messageId, name);
  // As Receives lists it: nothing that the LRU sends itself, and else what some other LRU sends or what it reads already.
  return role !== 'P' && (role === 'S' || devicesWith(p, messageId, 'P').some((y) => y !== x));
}

/** Whether the page of an LRU has "Publish" for what a role of publisher would add. `device` is InstalledDevice.id. */
export function publishOnPage(d: InstanceDesign, messageId: string, device: string): boolean {
  const definition = messageOf(d, messageId)?.definition;
  return deviceOf(d, device)?.interfaceRevision !== undefined && stepFor(d, { messageId, device }, 'P').kind === 'own'
    && sentOf(d, device).some((r) => !r.message && r.output!.definition === definition);
}

/** Why a role cannot be set in the matrix because it is set on the page of the LRU, or undefined where it is set there. */
export function setOnPage(p: Project, d: InstanceDesign, messageId: string, name: string, role: Role): string | undefined {
  const now = roleOf(p, messageId, name);
  if (now === role) return undefined;
  if ((role === 'S' || (role === '' && now === 'S')) && receiverOnPage(p, d, messageId, name)) return `Receivers are chosen on Receives of ${name}.`;
  const uid = deviceById(p, name)?.uid;
  if (role === 'P' && uid && publishOnPage(d, messageId, uid)) return `${name} publishes it on its own page, as its description has the output.`;
  return undefined;
}

/** The name of the LRU whose page has "Set values" for a message it sends, if there is one. */
export function valuesOnPage(d: InstanceDesign, messageId: string): string | undefined {
  const m = messageOf(d, messageId);
  const x = deviceOf(d, m?.publisher);
  if (!m || x?.interfaceRevision === undefined || !d.realizations.some((r) => r.messageId === m.id && !r.example)) return undefined;
  return configurable(d, m).some((c) => c !== 'layout') ? deviceName(d, x.id) : undefined;
}

/** The name of the LRU that has its own ID or rate for a frame, where its page can change it. */
export function ownedOnPage(d: InstanceDesign, frameId: string, setting: 'address' | 'rate'): string | undefined {
  const r = d.realizations.find((x) => x.frames.some((f) => f.id === frameId));
  if (!r || !setHere(r.frames.find((f) => f.id === frameId)!).includes(setting)) return undefined;
  return configurable(d, messageOf(d, r.messageId)).includes(setting) ? valuesOnPage(d, r.messageId) : undefined;
}

/** The description of an installed LRU, at what it sends. None for an LRU without one. */
export function descriptionOf(p: Project, d: InstanceDesign, name: string): Target | undefined {
  const revision = interfaceRevision(d, deviceOf(d, deviceById(p, name)?.uid)?.interfaceRevision);
  const owner = revision && d.interfaces.find((i) => i.revisions.some((r) => r.id === revision.id));
  return owner ? { interface: owner.id, revision: revision.id, tab: 'sends' } : undefined;
}
