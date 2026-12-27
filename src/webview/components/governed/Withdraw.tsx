import { useState } from 'react';
import { WITHDRAW_ENDS, withdrawBlocker } from '../../../core/governed';
import { leaving } from '../../lib/openEdits';
import { useProject } from '../../model/store';
import { ActButton, ActForm, useActOff } from './Act';

const TAKEN = 'taken back';

interface Props {
  /** The finding whose decision is taken back. */
  finding: string;
  /** What is accepted, by the name of its item. */
  item: string;
  /** On the button, and the name it has for a screen reader. */
  text: string;
  label?: string;
  /** Takes back a decision that is only in the working copy. */
  onLocal: (finding: string) => void;
  /** It was taken back at once. */
  onTaken: (finding: string) => void;
}

/** Takes back that a warning is accepted. In a governed project a decision that is stored is recorded, so it goes at once and with a reason. */
export function Withdraw({ finding, item, text, label, onLocal, onTaken }: Props) {
  const { saved, source: { governed } } = useProject();
  const off = useActOff(TAKEN);
  const [open, setOpen] = useState(false);
  if (!governed || !saved.dispositions?.some((d) => d.finding === finding)) return <button type="button" className="btn" aria-label={label} onClick={() => onLocal(finding)}>{text}</button>;
  const why = withdrawBlocker(governed);
  return (
    <div className="governed-withdraw">
      <ActButton why={off ?? why} label={label} expanded={open} onClick={() => leaving(() => setOpen(!open))}>{text}</ActButton>
      {open && (
        <ActForm
          label={`Withdraw the decision on ${item}`} confirm="Withdraw" reason why={why} done={TAKEN} before={<p className="warn">{WITHDRAW_ENDS}</p>}
          act={(reason) => ({ act: { kind: 'withdraw', finding, reason } })}
          onDone={() => { setOpen(false); onTaken(finding); }} onCancel={() => setOpen(false)}
        />
      )}
    </div>
  );
}
