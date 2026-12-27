import { useId, useMemo, useState, type FormEvent } from 'react';
import { frameName } from '../../../core/frames';
import { addressIsLabel, ownEdit, ownEffect, ownValue, trialIds, type OwnSetting, type OwnText } from '../../../core/instances/sharedEdit';
import { setValue } from '../../../core/instances/installations';
import type { Setting } from '../../../core/instances/types';
import { configurable, definitionRevision, deviceName, deviceOf, effectiveFrame, messageOf, setHere } from '../../../core/instances/values';
import type { InstanceView } from '../../lib/instances/view';
import { addressWords } from '../../../core/protocols';
import { list } from '../../../core/routing';
import '../frame/frameSettings.css';
import { Problems } from './Revisions';
import { ValueFrom } from './ValueFrom';
import './instances.css';
import { useUnapplied } from '../Unapplied';
import { useReadOnly } from '../readOnly/Editing';
import { useDone } from '../useDone';

const WORD: Record<Setting, string> = { address: 'Frame ID', rate: 'rate', layout: 'layout' };

/** The values that one LRU sends a message with, where it differs from the others: "Set for ADC-L". */
export function InstallationValues({ view, messageId, onClose }: { view: InstanceView; messageId: string; onClose: () => void }) {
  const readOnly = useReadOnly();
  const d = view.design;
  const uid = useId();
  const [typed, setTyped] = useState<OwnText>({});
  const [failed, setFailed] = useState<string[]>([]);
  const [said, setSaid] = useDone();
  const plan = useMemo(() => ownEdit(d, typed), [d, typed]);
  useUnapplied('installation', 'Values of this LRU', plan.differs || Object.keys(plan.problems).length > 0);
  const ready = plan.differs && !Object.keys(plan.problems).length;
  const effect = useMemo(() => {
    const tried = ready ? plan.edit(d, trialIds()) : undefined;
    return tried && !tried.problems.length ? ownEffect(d, tried.design, messageId) : undefined;
  }, [d, plan, ready, messageId]);
  const m = messageOf(d, messageId);
  const revision = m && definitionRevision(d, m.definition);
  if (!m || !revision) return null;
  const who = m.publisher ? deviceName(d, m.publisher) : m.id;
  const may = configurable(d, m);
  const sent = d.realizations.filter((r) => r.messageId === m.id);
  const run = (edit: Parameters<InstanceView['run']>[0], text: string) => {
    const done = view.run(edit);
    setFailed(done.problems);
    setSaid(done.problems.length ? '' : text);
    return !done.problems.length;
  };
  const back = (frameId: string, setting: Setting, what: string) => {
    if (!run((x) => setValue(x, frameId, setting, undefined), `${who} uses ${what} of ${revision.name} ${revision.label} again.`)) return;
    setTyped((t) => { const { [setting as OwnSetting]: _gone, ...rest } = t[frameId] ?? {}; return { ...t, [frameId]: rest }; });
  };
  const go = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    if (run(plan.edit, `Set for ${who}. The other LRUs are as they were.`)) setTyped({});
  };
  const refused = (['address', 'rate'] as const).filter((s) => !may.includes(s));
  return (
    <form className="callout stack" aria-label={`Set for ${who}`} noValidate onSubmit={go} onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) onClose(); }}>
      <h3>Set for {who}</h3>
      <p className="secondary">
        {may.length ? `This changes ${revision.name} for ${who} only.` : `${who} takes every value from ${revision.name} ${revision.label}.`}
        {refused.length > 0 && (deviceOf(d, m.publisher)?.interfaceRevision === undefined ? ` It has no description, which is what permits its own ${list(refused.map((s) => WORD[s]))}.`
          : ` Its description does not let it set its own ${list(refused.map((s) => WORD[s]))}. To permit that, change the description, or make a new revision of it.`)}
      </p>
      {!sent.length && <p className="warn">{who} does not send it on any bus yet.</p>}
      {sent.map((r) => {
        const bus = d.buses.find((b) => b.id === r.bus);
        return (
          <div key={r.id} className="stack" role="group" aria-label={`${revision.name} on ${bus?.name ?? r.bus}`}>
            <h4>{bus?.name ?? r.bus} <span className="mono muted">{r.id}</span></h4>
            {r.frames.map((f) => {
              const whole = effectiveFrame(d, r, f);
              const name = whole ? frameName(bus, whole) : '';
              const own = setHere(f);
              const row = (setting: OwnSetting, label: string, unit = '') => {
                const v = ownValue(d, r, f.id, setting);
                const problem = plan.problems[`${f.id} ${setting}`];
                const text = `${label}${name ? `, ${name}` : ''}`;
                return (
                  <div className="field frame-setting">
                    {may.includes(setting) ? (
                      <label className="field">
                        <span>{text}</span>
                        <input
                          disabled={!!readOnly} title={readOnly} type="text" autoComplete="off" className="mono" value={typed[f.id]?.[setting] ?? v.text} aria-invalid={!!problem} aria-describedby={`${uid}${f.id}${setting}`}
                          onChange={(e) => { setSaid(''); setTyped((t) => ({ ...t, [f.id]: { ...t[f.id], [setting]: e.target.value } })); }}
                        />
                      </label>
                    ) : <><span>{text}</span><div className="readonly mono">{v.text ? `${v.text}${unit}` : 'Not set'}</div></>}
                    <span id={`${uid}${f.id}${setting}`} className={problem ? 'error' : undefined}>
                      {problem ?? (
                        <>
                          <ValueFrom here={v.here} from={revision.label} refused={v.here && !may.includes(setting)} />
                          {v.here && `. ${revision.name} ${revision.label} has ${v.shared ? v.shared + unit : 'none'}.`}
                        </>
                      )}
                    </span>
                    {v.here && <button type="button" className="btn" disabled={!!readOnly} title={readOnly} onClick={() => back(f.id, setting, `the ${WORD[setting]}`)}>{v.shared ? `Use ${v.shared}${unit}` : 'Take it back'}</button>}
                  </div>
                );
              };
              return (
                <div key={f.id} className="frame-setting-row">
                  {!addressIsLabel(bus) && row('address', addressWords(bus).title)}
                  {row('rate', 'Rate (Hz)', ' Hz')}
                  {own.includes('layout') && (
                    <div className="field frame-setting">
                      <span>Layout{name && `, ${name}`}</span>
                      <span><ValueFrom here from={revision.label} refused={!may.includes('layout')}>Its own</ValueFrom></span>
                      <button type="button" className="btn" disabled={!!readOnly} title={readOnly} onClick={() => back(f.id, 'layout', 'the layout')}>Use the shared layout</button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        );
      })}
      {effect && (
        <div role="status">
          {effect.clashes.map((x) => <p key={x} className="error">{x}</p>)}
          {effect.loads.map((x) => <p key={x.bus}>The load of {x.bus} goes from {x.before} to {x.after}.</p>)}
        </div>
      )}
      <Problems title="Nothing was changed" problems={failed} />
      <p aria-live="polite" className={said ? 'ok' : 'sr-only'}>{said}</p>
      <div className="row">
        {may.some((s) => s !== 'layout') && sent.length > 0 && <button type="submit" className="btn primary" disabled={!ready || !!readOnly} title={readOnly}>Set for {who}</button>}
        <button type="button" className="btn" onClick={onClose}>Close</button>
      </div>
    </form>
  );
}
