import { useLayoutEffect } from 'react';
import { isElsewhere, openGuides, useDrafts, waitsFor } from '../../lib/guided';
import { navigate, useRoute } from '../../lib/router';
import { useProject } from '../../model/store';
import './guided.css';

/** On every other screen while something is being added: the way back to it. A draft that waits for another one is reached through that one. */
export function DraftBar() {
  const drafts = useDrafts();
  const { project, opening, source } = useProject();
  const route = useRoute();
  const at = { opening, folder: source.folder };
  const open = openGuides(project).filter((g) => !waitsFor(g.rules.key) && !(route.screen === g.rules.at.screen && route.param === g.rules.at.param));
  // Done in another way since, such as a release by the short button: there is nothing to come back to.
  useLayoutEffect(() => { for (const g of open) { const s = g.current(); if (s && !isElsewhere(s, at) && g.rules.over?.(project, s)) g.end(); } }, [project, drafts, route]);
  return open.map((g) => {
    const { rules } = g;
    const s = g.current()!;
    const name = rules.nameOf(s.base, s.draft);
    // Only for a draft of the folder that is open.
    const onward = isElsewhere(s, at) ? undefined : rules.onward?.(project, s.draft);
    return (
      <div key={rules.key} className="as-draftbar" role="region" aria-label={`${rules.noun[0].toUpperCase()}${rules.noun.slice(1)} draft`}>
        <span>{rules.doing}{name ? `: ${name}` : ''}. The draft is kept, at step {s.step} of {rules.steps.length}.{onward && ` ${onward.says}`}</span>
        <button type="button" className="btn" onClick={() => { if (onward) rules.resume?.(project, at); navigate(rules.at.screen, rules.at.param); }}>{onward ? onward.label : open.length > 1 ? `Back to the ${rules.noun} draft` : 'Back to the draft'}</button>
      </div>
    );
  });
}
