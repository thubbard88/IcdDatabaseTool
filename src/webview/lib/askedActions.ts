import { QUICK_ADD } from './addWords';
import type { ScreenId } from '../../core/checks';
import type { Project } from '../../core/model/types';
import { currentRoute, navigate } from './router';
import { leaving } from './openEdits';

/** What the side bar's menu asks for: the workbench opens the form or the question it already has for it, and the person goes on from there. */
export interface AskedAction {
  action: 'add' | 'quick' | 'edit' | 'delete';
  kind: 'device' | 'bus' | 'message' | 'signal';
  param?: string;
}

const SCREEN: Record<AskedAction['kind'], ScreenId> = { device: 'devices', bus: 'buses', message: 'messages', signal: 'signals' };

/** The names of the buttons that open it, the first one found being pressed. */
export function buttonsFor({ action, kind, param }: AskedAction): string[] {
  if (action === 'quick') return [QUICK_ADD];
  switch (`${action} ${kind}`) {
    case 'add device': return ['Add LRU'];
    case 'add bus': return ['Add bus'];
    case 'add message': return ['Add message'];
    case 'add signal': return ['Add signal'];
    case 'edit message': return ['Edit message'];
    case 'edit signal': return ['Edit definition', 'Replace signal'];
    case 'delete device': return [`Delete ${param}`];
    case 'delete message': return ['Delete message'];
    case 'delete signal': return ['Delete signal'];
    // A bus is deleted at once, with no question to preview: it is not offered.
    default: return [];
  }
}

const TRIES = 40;
const LABEL: Record<AskedAction['kind'], string> = { device: 'device', bus: 'bus', message: 'message', signal: 'signal' };

/** Whether the record is in the working copy. Anything saved elsewhere or deleted here and not saved is not. */
function has(p: Project, { kind, param }: AskedAction): boolean {
  if (!param) return true;
  if (kind === 'device') return p.devices.some((d) => d.id === param || d.uid === param);
  if (kind === 'bus') return p.buses.some((b) => b.id === param);
  if (kind === 'message') return p.messages.some((m) => m.id === param);
  return p.signals.some((x) => x.id === param);
}

/** `data-ask` is the name without the LRUs that a button of a shared record adds. */
const nameOf = (b: HTMLElement) => (b.dataset.ask ?? b.getAttribute('aria-label') ?? b.textContent ?? '').trim();
/** Out of sight: in a hidden box, such as an editor the properties panel keeps for another record. */
const hidden = (b: HTMLElement) => !!b.closest('[hidden], [aria-hidden="true"], [inert]');

/**
 * Goes to the page of the record and presses the button once that page has drawn it. One that is open already is left open.
 * Only a button in the page itself is pressed, never one of the properties panel, and only while the route is still the one asked for.
 * What cannot be done is said, through `say`.
 */
export function ask(a: AskedAction, project: Project, say: (text: string) => void, doc: Document = document): void {
  const names = buttonsFor(a);
  if (!names.length) return;
  const param = a.action === 'add' || a.action === 'quick' ? undefined : a.param;
  if (!has(project, a)) {
    say(`${LABEL[a.kind]} ${a.param} is not in the working copy, so there is nothing to ${a.action}. It may have been deleted and not saved.`);
    return;
  }
  const screen = SCREEN[a.kind];
  const same = () => { const r = currentRoute(); return r.screen === screen && r.param === param; };
  let tries = 0;
  const press = () => {
    if (!same()) return;
    const found = [...(doc.querySelector('main')?.querySelectorAll('button') ?? [])].filter((b) => names.includes(nameOf(b)) && !hidden(b));
    const button = found.find((b) => !b.disabled);
    if (button) {
      if (button.getAttribute('aria-expanded') !== 'true') button.click();
      button.focus();
    } else if (found.length) say(`${names[0]} is not available for ${a.param ?? LABEL[a.kind]} right now.`);
    else if (++tries < TRIES) setTimeout(press, 50);
    else say(`The button "${names[0]}" was not found on the page of ${a.param ?? LABEL[a.kind]}.`);
  };
  const go = () => { navigate(screen, param); setTimeout(press, 0); };
  // On the page itself nothing is left.
  if (same()) go();
  else leaving(go);
}
