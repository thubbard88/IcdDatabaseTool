import { useEffect, useRef, useState } from 'react';
import type { Finding } from '../../lib/checks';

/** Asks for the reason and the name that an accepted warning is recorded with. */
export function AcceptForm({ finding, user, onAccept, onCancel }: { finding: Finding; user: string; onAccept: (reason: string, reviewer: string) => void; onCancel: () => void }) {
  const [reason, setReason] = useState('');
  const [reviewer, setReviewer] = useState(user);
  // The list scrolls in its own box, and the form makes the row taller.
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => form.current?.scrollIntoView?.({ block: 'nearest' }), []);
  const ready = !!reason.trim() && !!reviewer.trim();
  return (
    <form
      ref={form}
      className="row" aria-label={`Accept ${finding.item}`} style={{ marginTop: 8 }}
      onSubmit={(e) => { e.preventDefault(); if (ready) onAccept(reason, reviewer); }}
      onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}
    >
      <label className="field"><span>Reason</span><input type="text" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} aria-label={`Reason for accepting ${finding.item}`} /></label>
      <label className="field"><span>Accepted by</span><input type="text" value={reviewer} onChange={(e) => setReviewer(e.target.value)} aria-label="Accepted by" /></label>
      <button type="submit" className="btn primary" disabled={!ready} style={{ alignSelf: 'flex-end' }}>Accept</button>
      <button type="button" className="btn" onClick={onCancel} style={{ alignSelf: 'flex-end' }}>Cancel</button>
    </form>
  );
}
