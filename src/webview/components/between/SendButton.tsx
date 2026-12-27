import { useRef, useState } from 'react';
import type { InstanceView } from '../../lib/instances/view';
import { leaving } from '../../lib/openEdits';
import { Editing } from '../readOnly/Editing';
import { Between } from './Between';
import { useDone } from '../useDone';

/** The button on the page of an installed LRU for a message that it is to send or to receive, with the form below it. */
export function SendButton({ view, device, way }: { view: InstanceView; /** InstalledDevice.id */ device: string; way: 'send' | 'receive' }) {
  const [open, setOpen] = useState(false);
  const [said, setSaid] = useDone();
  const button = useRef<HTMLButtonElement>(null);
  const close = (text: string) => { setOpen(false); setSaid(text); button.current?.focus(); };
  return (
    <div className="stack">
      <div className="row"><Editing><button ref={button} type="button" className="btn" aria-expanded={open} onClick={() => leaving(() => { setSaid(''); setOpen(!open); }, 'between', 'description/entry')}>{way === 'send' ? 'Send a new message' : 'Receive a new message'}</button></Editing></div>
      <p aria-live="polite" className={said ? 'ok' : 'sr-only'}>{said}</p>
      {open && <Between view={view} {...(way === 'send' ? { from: device } : { to: device })} onDone={close} onCancel={() => close('')} />}
    </div>
  );
}
