import { useId, useMemo } from 'react';
import type { Say } from '../../../core/instances/hardwareWrite';
import { screenLabel } from '../../../core/places';
import { barredText, formOf, ownAt, placeOf, releasedText, revisionName, sharedText, takenBack, whomOf, whomText, type Here, type SharedField, type TypedValue } from '../../lib/hardware/here';
import { appliedAlone } from '../../lib/openEdits';
import { Go, useRoute } from '../../lib/router';
import { useProject } from '../../model/store';
import './hardware.css';

/**
 * Leads to the hardware part of the description that the LRU is on, and offers the way back. With `allow` it opens the form
 * of that part to let each LRU set this value. What is typed here is kept for the return.
 */
export function DescriptionLink({ here, allow, shared: x, typed }: { here: Here; allow?: boolean; shared?: SharedField; typed?: Pick<TypedValue, 'text' | 'who' | 'reason'> }) {
  const { screen } = useRoute();
  if (!here.owner || !here.revision) return <>its description</>;
  // A released one is changed by a new revision, which is made where no part is named.
  const at = allow && here.revision.state === 'released' ? {} : { tab: 'ports', ...(here.part ? { part: here.part.id, ...(allow && x ? { field: x.keys.join('|') } : {}) } : {}) };
  const kept: TypedValue | undefined = x && typed && { spot: here.spot, form: formOf(x), ...typed };
  return (
    <Go
      to="descriptions" target={{ interface: here.owner, revision: here.revision.id, ...at }}
      comeBack={{ label: screenLabel(screen), record: placeOf(here.spot), typed: kept }}
      // Nothing is lost by leaving this form, so it is not asked about. Another that is open still is.
      onClick={(e) => { if (kept && !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)) appliedAlone(); }}
    >{revisionName(here)}</Go>
  );
}

/** What a person said a change is for. Nothing is chosen for them. */
export interface WhomDraft { who?: 'here' | 'all'; reason: string }
export const newWhom = (x: SharedField | undefined): WhomDraft => ({ reason: (x && ownAt(x)[0]?.here?.reason) ?? '' });
export const sayOf = ({ who, reason }: WhomDraft): Say | { problem: string } =>
  (who === 'all' ? { for: 'all' } : who !== 'here' ? { problem: 'Choose who it is for.' } : reason.trim() ? { for: 'here', reason: reason.trim() } : { problem: 'Say why it is different here.' });

/** Whether there is anything that a form could do. */
export const canChange = (x: SharedField): boolean => !x.fixed && (!barredText(x) || !releasedText(x));

/** Asks whether a value of the description changes for each LRU that has it, or only here. One that cannot be chosen says why. */
export function WhomFields({ shared: x, value, text, onChange, bad }: { shared: SharedField; value: WhomDraft; /** What is typed in the form, which is there again after a visit to the description. */ text: Record<string, string>; onChange: (x: WhomDraft) => void; /** ID of the text that says what is missing. */ bad?: string }) {
  const { project } = useProject();
  const id = useId();
  const [barred, released] = [barredText(x), releasedText(x)];
  const whom = useMemo(() => whomOf(project, x), [project, x]);
  const pick = (who: 'here' | 'all', no: string | undefined, label: string, note: string) => (
    <>
      <label><input type="radio" name={id} checked={value.who === who} disabled={!!no} aria-describedby={`${id}-${who}`} onChange={() => onChange({ ...value, who })} /> {label}</label>
      <span id={`${id}-${who}`} className="muted">{note}</span>
    </>
  );
  return (
    <fieldset className="hw-whom" aria-describedby={bad}>
      <legend>Who is it for?</legend>
      {pick('all', released, 'All LRUs that have it from the description', released ?? whomText(whom))}
      {pick('here', barred, `Only ${x.here.device}`, barred ?? `The description stays as it is, and ${x.here.device} shows that this is set here.`)}
      {value.who === 'here' && <label className="field"><span>Reason</span><input value={value.reason} onChange={(e) => onChange({ ...value, reason: e.target.value })} /></label>}
      {(barred || released) && <span>Open <DescriptionLink here={x.here} allow={!!barred} shared={x} typed={{ text, ...value }} />. What is entered here is kept.</span>}
    </fieldset>
  );
}

/** In the place of a form, for a value that can be changed neither here nor for all. */
export const CannotChange = ({ shared: x, text }: { shared: SharedField; text: Record<string, string> }) => (
  <>
    {(x.fixed ? [x.fixed] : [barredText(x), releasedText(x)]).map((text) => <p key={text}>{text}</p>)}
    <p>Open <DescriptionLink here={x.here} allow={!x.fixed} shared={x} typed={{ text, reason: '' }} /></p>
  </>
);

/** Where a value is from, beneath it. One that is set here has the reason, what the description says, and the way back. */
export function Origin({ shared: x, name, onTaken }: { shared: SharedField; name: string; onTaken?: () => void }) {
  const { update } = useProject();
  const own = ownAt(x);
  if (!own.length) return <span className="hw-from">In the description</span>;
  const says = sharedText(x);
  const back = () => { if (update((p) => takenBack(p, x))) onTaken?.(); };
  return (
    <>
      <span className="hw-from warn">Set here: {[...new Set(own.map((f) => f.here!.reason))].join(' ')}</span>
      <span className="hw-from">In the description: {says}</span>
      {own.flatMap((f) => (f.here!.problem ? [<span key={f.field} className="hw-from warn">{f.here!.problem}</span>] : []))}
      <button type="button" className="hw-back" aria-label={`Take back ${x.label.toLowerCase()} of ${name}: ${says}`} onClick={back}>Take back</button>
    </>
  );
}
