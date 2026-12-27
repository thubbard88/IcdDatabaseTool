import { useEffect, useRef, useState } from 'react';
import type { Finding } from '../../../core/checks';
import { cleanName } from '../../../core/people';
import { NameField, useYourName } from '../YourName';
import { useUnapplied } from '../Unapplied';
import { Editing } from '../readOnly/Editing';
import { RecordedWith } from '../governed/RecordedWith';
import { WITHDRAW_ENDS } from '../../../core/governed';
import { useProject } from '../../model/store';

/** Asks for the reason and the name that an accepted warning is recorded with. */
export function AcceptForm({ finding, onAccept, onCancel }: { finding: Finding; onAccept: (reason: string, reviewer: string) => void; onCancel: () => void }) {
  const [reason, setReason] = useState('');
  useUnapplied('accept', 'Reason for accepting', reason !== '');
  const you = useYourName();
  const { governed } = useProject().source;
  // The server puts the account into it.
  const problem = governed ? undefined : you.problem;
  // The list scrolls in its own box, and the form makes the row taller.
  const form = useRef<HTMLFormElement>(null);
  // In braces: newer browsers return a Promise here, which React would call as the clean-up and stop the whole page.
  useEffect(() => { form.current?.scrollIntoView?.({ block: 'nearest' }); }, []);
  const ready = !!reason.trim() && !problem;
  return (
    <form
      ref={form}
      className="row" aria-label={`Accept ${finding.item}`} style={{ marginTop: 8 }}
      onSubmit={(e) => { e.preventDefault(); if (!ready) return; onAccept(reason, governed?.account ?? cleanName(you.name)); if (!governed) you.remember(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}
    >
      <Editing><label className="field"><span>Reason</span><input type="text" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} aria-label={`Reason for accepting ${finding.item}`} /></label>
      {governed ? <div className="governed-form"><p className="warn">{WITHDRAW_ENDS}</p><RecordedWith account={governed.account} /></div> : <NameField label="Accepted by" you={you} />}
      <button type="submit" className="btn primary" disabled={!ready} style={{ alignSelf: 'flex-end' }}>Accept</button></Editing>
      <button type="button" className="btn" onClick={onCancel} style={{ alignSelf: 'flex-end' }}>Cancel</button>
      {you.typed && problem && <span className="error" role="alert">{problem}</span>}
    </form>
  );
}
