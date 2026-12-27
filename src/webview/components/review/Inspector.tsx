import type { ReactNode } from 'react';
import type { Disposition, Project } from '../../../core/model/types';
import type { Finding, FindingTarget } from '../../../core/checks';
import { signedBy } from '../../../core/dispositions';
import { screenLabel } from '../../../core/places';
import { beginFix } from '../../lib/fixLatencySession';
import { Go } from '../../lib/router';
import { missingParts } from '../../../core/targets';
import { useProject } from '../../model/store';
import { Level, Panel } from '../ui';
import { WireTable } from '../installed/WireTable';
import { Withdraw } from '../governed/Withdraw';
import { Editing } from '../readOnly/Editing';

/** "Compare rates", or "Open in Buses" where the action alone would not say what opens. */
export const actionText = (t: FindingTarget) => (t.action === 'Open' ? `Open in ${screenLabel(t.screen)}` : t.action);

/** Called as a link is followed, so the way back can be remembered. `key` names the link for refocusing. */
export type Leave = (f: Finding, t: FindingTarget, key: string) => void;

/** A link to one target of a finding, which carries the finding with it. Plain text when the record is not there. */
export function TargetLink({ project, finding: f, target: t, name, primary, comeBack, onLeave, children }: { project: Project; finding: Finding; target: FindingTarget; name: string; primary?: boolean; /** The page to return to once it is mended. */ comeBack?: string; onLeave: Leave; children: ReactNode }) {
  const missing = missingParts(project, t);
  if (missing.length) return <span className="warn">{t.label}: nothing to open. {missing.map((m) => m.text).join(' ')}</span>;
  return (
    <Go
      to={t.screen} param={t.param} target={{ ...t.target, finding: f.id }} data-review={name} comeBack={comeBack ? { label: comeBack, row: f.id } : undefined} className={primary ? 'btn primary' : undefined} aria-label={`${actionText(t)}: ${t.label}`}
      onClick={(e) => {
        // Opening in a new tab leaves the review where it is.
        if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) onLeave(f, t, name);
      }}
    >
      {children}
    </Go>
  );
}

/** For a delay that is over its limit or has none: the guided steps, for exactly this path. */
function Resolve({ finding: f, target: t, name, onLeave }: { finding: Finding; target: FindingTarget; name: string; onLeave: Leave }) {
  const { project, opening, source } = useProject();
  const { realization, frame, signal, receiver } = t.target ?? {};
  if (!['latency', 'delay-unlimited'].includes(f.rule) || !realization || !frame || !signal || !receiver) return null;
  const start = () => {
    onLeave(f, t, name);
    beginFix(project, { opening, folder: source.folder }, { screen: 'checks', target: { finding: f.id } }, { ref: { realization, frame, signal, receiver } });
  };
  return <div style={{ margin: '6px 0 10px' }}><Editing><button type="button" className="btn" data-review={name} aria-label={`Resolve step by step: ${t.label}`} onClick={start}>Resolve step by step</button></Editing></div>;
}

export function Inspector({ project, finding: f, earlier, reviewed, onLeave, onDrop, onTaken }: { project: Project; finding?: Finding; earlier?: Disposition; reviewed: boolean; onLeave: Leave; onDrop: (finding: string) => void; onTaken: (finding: string) => void }) {
  if (!f) {
    return (
      <section aria-label="Finding details">
        <Panel title="Finding details"><p className="muted" style={{ fontSize: 13 }}>Select a finding to see its values, the LRUs it affects and where to fix it.</p></Panel>
      </section>
    );
  }
  const several = f.targets.length > 1;
  return (
    <section aria-label="Finding details">
      <Panel title="Finding details" note={reviewed ? 'Looked at, still open' : 'Open'}>
        <div className="stack" style={{ fontSize: 13 }}>
          <div className="row"><Level level={f.level} /><strong style={{ overflowWrap: 'anywhere' }}>{f.item}</strong>{f.record && <span className="mono muted">{f.record}</span>}</div>
          <p>{f.text}</p>
          <dl className="kv">
            {f.actual !== undefined && <div><dt>Found</dt><dd className={f.level === 'Error' ? 'error' : undefined}>{f.actual}</dd></div>}
            {f.expected !== undefined && <div><dt>Expected</dt><dd>{f.expected}</dd></div>}
            <div><dt>Affected LRUs</dt><dd>{f.devices.length ? f.devices.join(', ') : 'None named by this rule'}</dd></div>
          </dl>
          {f.wire && <WireTable key={f.id} project={project} wire={f.wire} what={f.item} back={{ label: 'Checks', row: f.id }} />}
          {earlier && (
            <div className="callout warn">
              <p>{f.level === 'Error' ? 'This was accepted before. It is an error now, and errors cannot be accepted.' : 'Reopened: this has changed since it was accepted.'}</p>
              <dl className="kv">
                <div><dt>Earlier reason</dt><dd>{earlier.reason || 'None recorded'}</dd></div>
                <div><dt>Accepted by</dt><dd>{signedBy(earlier)}</dd></div>
                <div><dt>It said then</dt><dd>{earlier.text}</dd></div>
              </dl>
              <Withdraw finding={f.id} item={f.item} text="Remove the earlier decision" onLocal={onDrop} onTaken={onTaken} />
            </div>
          )}
          {several ? (
            <div>
              <h3 style={{ fontSize: 13 }}>Choose which to open</h3>
              <ul className="review-targets" aria-label="Places to look">
                {f.targets.map((t, i) => <li key={i}><TargetLink project={project} finding={f} target={t} name={`target:${f.id}:${i}`} comeBack="Checks" onLeave={onLeave}>{actionText(t)}: {t.label}</TargetLink> <Resolve finding={f} target={t} name={`fix:${f.id}:${i}`} onLeave={onLeave} /></li>)}
              </ul>
            </div>
          ) : f.targets.map((t) => (
            <div key={t.label} className="stack" style={{ gap: 6 }}>
              <span className="muted">{t.label}</span>
              <TargetLink project={project} finding={f} target={t} name={`target:${f.id}:0`} primary comeBack="Checks" onLeave={onLeave}>{actionText(t)}</TargetLink>
              <Resolve finding={f} target={t} name={`fix:${f.id}:0`} onLeave={onLeave} />
            </div>
          ))}
        </div>
      </Panel>
    </section>
  );
}
