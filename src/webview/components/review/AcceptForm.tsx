import { useEffect, useRef, useState } from 'react';
import type { Finding } from '../../lib/checks';
import { cleanName } from '../../lib/people';
import { NameField, useYourName } from '../YourName';
import { useUnapplied } from '../Unapplied';
import { Editing } from '../readOnly/Editing';

/** Asks for the reason and the name that an accepted warning is recorded with. */
export function AcceptForm({ finding, onAccept, onCancel }: { finding: Finding; onAccept: (reason: string, reviewer: string) => void; onCancel: () => void }) {
  const [reason, setReason] = useState('');
  useUnapplied('accept', 'Reason for accepting', reason !== '');
  const you = useYourName();
  // The list scrolls in its own box, and the form makes the row taller.
  const form = useRef<HTMLFormElement>(null);
  // In braces: newer browsers return a Promise here, which React would call as the clean-up and stop the whole page.
  useEffect(() => { form.current?.scrollIntoView?.({ block: 'nearest' }); }, []);
  const ready = !!reason.trim() && !you.problem;
  return (
    <Editing>
    <form
      ref={form}
      className="row" aria-label={`Accept ${finding.item}`} style={{ marginTop: 8 }}
      onSubmit={(e) => { e.preventDefault(); if (ready) { onAccept(reason, cleanName(you.name)); you.remember(); } }}
      onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}
    >
      <label className="field"><span>Reason</span><input type="text" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} aria-label={`Reason for accepting ${finding.item}`} /></label>
      <NameField label="Accepted by" you={you} />
      <button type="submit" className="btn primary" disabled={!ready} style={{ alignSelf: 'flex-end' }}>Accept</button>
      <button type="button" className="btn" onClick={onCancel} style={{ alignSelf: 'flex-end' }}>Cancel</button>
      {you.typed && you.problem && <span className="error" role="alert">{you.problem}</span>}
    </form>
    </Editing>
  );
}
