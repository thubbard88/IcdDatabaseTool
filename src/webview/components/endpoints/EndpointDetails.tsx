import { useState } from 'react';
import { isBuiltIn } from '../../../core/bindings/data';
import { HOW, howOf, runsIn, variablesShown } from '../../../core/bindings/endpoints';
import { changeTarget, removeTarget, type Edited } from '../../../core/bindings/edit';
import { Go, navigate } from '../../lib/router';
import { list, plural } from '../../../core/routing';
import { useProject } from '../../model/store';
import type { Project, Target } from '../../../core/model/types';
import { DraftInput } from '../bindings/DraftInput';
import { RecorderNames } from '../bindings/RecorderNames';
import { Editing } from '../readOnly/Editing';
import { Panel } from '../ui';
import '../bindings/bindings.css';
import './endpoints.css';

/** The Details of one endpoint: rename and key, how it runs, retire, restore and delete, and the names of a recorder. */
export function EndpointDetails({ target: t }: { target: Target }) {
  const { project: p, update } = useProject();
  const [refused, setRefused] = useState<string>();
  const [status, setStatus] = useState('');
  const [channels, setChannels] = useState(false);
  const shown = variablesShown(p, t.id);
  /** None: nothing at all is stored for it, so that it can be deleted. */
  const count = shown.count + shown.kept;
  const runs = runsIn(p, t.id);
  const newer = p.integrationNewer !== undefined;

  /** Makes an edit, or says why it is not made. */
  const make = (edit: (x: Project) => Edited, done: string) => {
    const r = edit(p);
    setRefused(r.refused);
    setStatus(r.refused === undefined ? done : '');
    if (r.refused === undefined) update((x) => edit(x).project ?? x);
    return r.refused === undefined;
  };
  const box = (field: 'name' | 'key', label: string) => (
    <label className="field">
      <span>{label}</span>
      <DraftInput
        aria-label={`${label} of ${t.name}`} value={t[field] ?? ''} readOnly={newer} className={field === 'key' ? 'mono' : undefined}
        refusal={(v) => changeTarget(p, t.id, { [field]: v.trim() }).refused}
        onCommit={(v) => make((x) => changeTarget(x, t.id, { [field]: v.trim() }), '')}
        onLeave={() => (document.activeElement as HTMLElement).blur()}
      />
    </label>
  );

  return (
    <Panel title="Details">
      <div className="stack">
        <div className="row ep-fields">{box('name', 'Name')}{box('key', 'Key')}</div>
        {/* While it is not retired, Status and This endpoint stand beside it on the page and say this. */}
        {t.retired && (
          <dl className="kv">
            <div><dt>How it runs</dt><dd>{HOW[howOf(t)]}</dd></div>
            <div><dt>Variables</dt><dd>{count ? plural(count, 'variable') : 'None'}{shown.kept > 0 && `, ${shown.kept} without a path or set aside`}</dd></div>
            <div><dt>Runs in</dt><dd>{runs.length ? runs.map((c) => c.name).join(', ') : 'No configuration'}</dd></div>
          </dl>
        )}
        {isBuiltIn(t.id) ? (
          <p className="muted">{t.name} is part of the ICD. It can be renamed, and it cannot be retired or deleted.</p>
        ) : (
          <Editing>
            <div className="row">
              {t.retired
                ? <button type="button" className="btn" disabled={newer} onClick={() => make((x) => changeTarget(x, t.id, { retired: undefined }), `${t.name} is restored.`)}>Restore</button>
                : (
                  <button type="button" className="btn" disabled={newer} onClick={() => make((x) => changeTarget(x, t.id, { retired: true }), `${t.name} is retired. ${count ? `${plural(count, 'variable')} hidden and kept.` : 'It is hidden.'}`)}>
                    {count ? `Retire, keeps ${plural(count, 'variable')}` : 'Retire'}
                  </button>
                )}
              {!count && (
                <button type="button" className="btn danger" disabled={newer} onClick={() => { if (make((x) => removeTarget(x, t.id), '')) navigate('endpoints', undefined, undefined, true); }}>Delete</button>
              )}
              {t.kind === 'observer' && !t.retired && !newer && <button type="button" className="btn" aria-expanded={channels} onClick={() => setChannels(!channels)}>Names of channels…</button>}
            </div>
          </Editing>
        )}
        {!isBuiltIn(t.id) && <p className="muted">{t.retired ? 'Retired: it is hidden everywhere, and its variables are kept.' : 'Retire hides it everywhere and keeps its variables. Delete is offered only while it has none.'}</p>}
        {t.retired && runs.length > 0 && <p className="callout warn">{list(runs.map((c) => c.name))} still {runs.length > 1 ? 'use' : 'uses'} it. Choose another endpoint there, or restore this one. <Go to="software">Open the configurations on Signal bindings</Go></p>}
        {channels && t.kind === 'observer' && !t.retired && !newer && <RecorderNames target={t} />}
        {refused && <p className="bd-refused error" role="alert">{refused}</p>}
        {status && <p className="muted" role="status">{status}</p>}
      </div>
    </Panel>
  );
}
