import { unsavedList } from '../../lib/unsavedList';
import { plural } from '../../../core/routing';
import { saveFile } from '../../lib/saveFile';
import { useProject } from '../../model/store';
import { UntilChecked } from '../UntilChecked';
import './readOnly.css';

/** On every screen while the project cannot be edited: why, and what becomes of edits that were made before. */
export function ReadOnlyBar() {
  const { source, dirty, edits, project, saved } = useProject();
  if (!source.readOnly) return null;
  return (
    <div className="callout warn read-only-bar" role="status">
      <p><strong>Read only.</strong> {source.readOnly}</p>
      {dirty && (
        <div className="row">
          <p>{edits === 1 ? 'Your unsaved edit is' : edits ? `Your ${plural(edits, 'unsaved edit')} are` : 'Your unsaved edits are'} kept here, and can be saved once you may edit again.</p>
          <UntilChecked><button type="button" className="btn" onClick={() => saveFile('unsaved-edits.txt', unsavedList(saved, project), 'text/plain')}>Save a list of the edits…</button></UntilChecked>
        </div>
      )}
    </div>
  );
}
