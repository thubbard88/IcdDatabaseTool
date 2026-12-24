import type { ScreenId } from './checks';
import { navigate } from './router';

/** What the side bar's menu asks for: the workbench opens the form or the question it already has for it, and the person goes on from there. */
export interface AskedAction {
  action: 'add' | 'edit' | 'delete';
  kind: 'device' | 'bus' | 'message' | 'signal';
  param?: string;
}

const SCREEN: Record<AskedAction['kind'], ScreenId> = { device: 'devices', bus: 'buses', message: 'messages', signal: 'signals' };

/** The names of the buttons that open it, the first one found being pressed. */
export function buttonsFor({ action, kind, param }: AskedAction): string[] {
  switch (`${action} ${kind}`) {
    case 'add device': return ['New device'];
    case 'add bus': return ['Add bus or link'];
    case 'add message': return ['New message'];
    case 'add signal': return ['New signal'];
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

/** Goes to the screen and presses the button once the screen has drawn it. One that is open already is left open. */
export function ask(a: AskedAction, doc: Document = document): void {
  const names = buttonsFor(a);
  if (!names.length) return;
  navigate(SCREEN[a.kind], a.action === 'add' ? undefined : a.param);
  let tries = 0;
  const press = () => {
    const button = [...doc.querySelectorAll('button')].find((b) => names.includes((b.getAttribute('aria-label') ?? b.textContent ?? '').trim()) && !b.disabled);
    if (button) {
      if (button.getAttribute('aria-expanded') !== 'true') button.click();
      button.focus();
    } else if (++tries < TRIES) setTimeout(press, 50);
  };
  setTimeout(press, 0);
}
