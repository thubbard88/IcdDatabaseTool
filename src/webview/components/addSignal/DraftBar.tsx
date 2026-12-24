import { signalOf } from '../../lib/addSignal';
import { ADD_SIGNAL, isApplied, isModified, useDraft } from '../../lib/addSignalSession';
import { navigate, useRoute } from '../../lib/router';
import { useProject } from '../../model/store';
import './addSignal.css';

/** On every other screen while a signal is being added: the way back to it. */
export function DraftBar() {
  const s = useDraft();
  const { project } = useProject();
  const route = useRoute();
  if (!s || !isModified(s) || isApplied(s, project) || (route.screen === 'signals' && route.param === ADD_SIGNAL)) return null;
  const name = signalOf(s.base, s.draft)?.name;
  return (
    <div className="as-draftbar" role="region" aria-label="Signal draft">
      <span>Adding a signal{name ? `: ${name}` : ''}. The draft is kept, at step {s.step} of 5.</span>
      <button type="button" className="btn" onClick={() => navigate('signals', ADD_SIGNAL)}>Back to the draft</button>
    </div>
  );
}
