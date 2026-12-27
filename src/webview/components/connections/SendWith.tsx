import type { Offer } from '../../../core/unsent';
import { Check } from '../guided/fields';
import '../guided/guided.css';

/** What goes on a bus with the ports that are wired to it: all of it, unless it is unticked. */
export function SendWith({ offers, leftOff, onChange }: { offers: Offer[]; leftOff: string[]; onChange: (leftOff: string[]) => void }) {
  return (
    <div className="stack" style={{ gap: 6, marginTop: 8 }}>
      {offers.map((x) => (
        <Check key={x.key} field={`send-${x.key}`} checked={!leftOff.includes(x.key)} onChange={(on) => onChange(on ? leftOff.filter((y) => y !== x.key) : [...leftOff, x.key])}>
          {x.text}. Put them on this bus
        </Check>
      ))}
    </div>
  );
}
