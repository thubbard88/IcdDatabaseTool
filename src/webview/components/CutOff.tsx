import { useMemo } from 'react';
import { plural } from '../lib/routing';
import './cutOff.css';

/** What the page says, at its top, once nothing answers it any more. */
export function CutOff({ link, edits, unsaved, saving }: { link: () => string; edits: number; unsaved: boolean; saving: boolean }) {
  // Once: a large project takes a moment to put into it.
  const href = useMemo(link, [link]);
  return (
    <div className="cut-off" role="alert">
      <h2>This tab is cut off, because VS Code restarted its extensions</h2>
      <p>
        {unsaved
          ? `Nothing more can be changed here, and nothing is saved from here. Your ${edits ? plural(edits, 'unsaved edit') : 'unsaved work'} can be taken along: open the project again with the button, then press Save there. Until then, do not close this tab.`
          : 'Nothing more can be changed here. There was nothing unsaved in it. Open the project again to carry on.'}
        {saving && ' A save was under way, and it is not known whether it was written. What is opened again shows that.'}
      </p>
      {unsaved && <p>What is typed in a form and not applied is not taken along.</p>}
      <p><a className="btn primary" href={href}>{unsaved ? 'Open again with my edits' : 'Open again'}</a></p>
      <p className="muted">If nothing happens, see that ICD Workbench is enabled, and press it again.</p>
    </div>
  );
}
