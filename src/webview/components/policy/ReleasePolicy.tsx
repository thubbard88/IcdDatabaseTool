import { useEffect, useRef, useState } from 'react';
import { FILE_KINDS, policyIn, PRESETS, RULES, rulingSum, setReleasePolicy, type PolicyValues, type PresetName, type ReleasePolicy, type Rule, type Rules } from '../../../core/releasePolicy';
import { standingOf, standingText } from '../../../core/people';
import { plural } from '../../../core/routing';
import { approvalsThatEnd, changed, FILE_WORDS, fileList, levelWords, PRESET_WORDS, policyName, RULE_NAMES, RULE_WORDS, valuesWithout } from '../../lib/releasePolicy';
import type { Target } from '../../../core/places';
import { useProject } from '../../model/store';
import { Editing } from '../readOnly/Editing';
import { useUnapplied } from '../Unapplied';
import '../narrowRows.css';

/** The rules of a policy, one line each. With `from`, what would change is said. `onChange` makes them a form. */
export function RulesTable({ values, from, onChange, fixed = [] }: { values: PolicyValues; from?: PolicyValues; onChange?: (v: PolicyValues) => void; /** Rules that a form cannot change. */ fixed?: readonly Rule[] }) {
  const other = from ? changed(from, values) : [];
  const now = (text: string) => <div className="warn">Changes. Now: {text}</div>;
  return (
    <div className="nr">
      <table className="t" role="table" aria-label="Rules of the release policy">
        <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader" style={{ width: '55%' }}>Rule</th><th scope="col" role="columnheader">What it does</th></tr></thead>
        <tbody role="rowgroup">
          {RULE_NAMES.map((r) => (
            <tr role="row" key={r}>
              <th scope="row" role="rowheader">{RULE_WORDS[r]}</th>
              <td role="cell">
                {onChange && !fixed.includes(r) ? (
                  <select aria-label={RULE_WORDS[r]} value={values.rules[r]} onChange={(e) => onChange({ ...values, rules: { ...values.rules, [r]: e.target.value } as Rules })}>
                    {RULES[r].map((level) => <option key={level} value={level}>{levelWords(r, level)}</option>)}
                  </select>
                ) : levelWords(r, values.rules[r])}
                {other.includes(r) && now(levelWords(r, from!.rules[r]))}
              </td>
            </tr>
          ))}
          <tr role="row">
            <th scope="row" role="rowheader">Files that the release must be able to give</th>
            <td role="cell">
              {onChange ? (
                <div role="group" aria-label="Required files">
                  {FILE_KINDS.map((k) => (
                    <label key={k} className="row" style={{ flexWrap: 'nowrap' }}>
                      <input type="checkbox" checked={values.files.includes(k)} onChange={(e) => onChange({ ...values, files: FILE_KINDS.filter((x) => (x === k ? e.target.checked : values.files.includes(x))) })} />
                      <span>{FILE_WORDS[k]}</span>
                    </label>
                  ))}
                </div>
              ) : fileList(values.files)}
              {other.includes('files') && now(fileList(from!.files))}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

export const ALWAYS = 'With every policy, and without one, errors, uncommitted changes and an empty design block a release.';

/** The policy of the project, or that it cannot be read. Nothing here changes it. */
export function PolicyShown({ value }: { value: ReturnType<typeof policyIn> & object }) {
  if (value.error !== undefined) return <p className="callout error" role="alert">The release policy cannot be read, so nothing can be released. {value.error}</p>;
  const policy: ReleasePolicy = value.policy;
  return (
    <div className="stack" style={{ gap: 6 }}>
      <p style={{ fontSize: 13 }}><strong>Release policy: {policyName(policy)}.</strong> {policy.preset !== 'own' && PRESET_WORDS[policy.preset][1]}</p>
      {policy.recheck && <p style={{ fontSize: 13, overflowWrap: 'anywhere' }}>A second check is asked for before a release, with checker {policy.recheck.version}, SHA-256 <span className="mono">{policy.recheck.sha256}</span>.</p>}
      <details>
        <summary>What the release policy does</summary>
        <RulesTable values={policy} />
        <p className="muted" style={{ fontSize: 13 }}>{ALWAYS}</p>
      </details>
    </div>
  );
}

export type Choice = PresetName | 'own' | 'none' | '';

/** One line for each thing that can be chosen. `without` is what "No release policy" is offered with. */
export function PolicyOptions({ offer, choice, without, onChoose }: { offer: (PresetName | 'own')[]; choice: Choice; without?: string; onChoose: (c: Choice) => void }) {
  const option = (value: Choice, name: string, what: string) => (
    <label key={value} className="row" style={{ flexWrap: 'nowrap', alignItems: 'flex-start' }}>
      <input type="radio" name="release-policy" checked={choice === value} onChange={() => onChoose(value)} />
      <span><strong>{name}</strong> <span className="muted">{what}</span></span>
    </label>
  );
  return (
    <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
      <legend>What blocks a release</legend>
      {without !== undefined && option('none', 'No release policy', without)}
      {offer.map((k) => option(k, ...PRESET_WORDS[k]))}
    </fieldset>
  );
}

/** Chooses a preset or own rules. Shows what would change, and applies it as one edit. */
function Chooser({ onClose }: { onClose: (said?: string) => void }) {
  const { project, update } = useProject();
  const found = policyIn(project);
  const had = found?.policy;
  const from = had ?? valuesWithout(project);
  const first: Choice = had?.preset ?? (found ? '' : 'none');
  const [choice, setChoice] = useState<Choice>(first);
  const [own, setOwn] = useState<PolicyValues>(had ?? valuesWithout(project));
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => { (form.current?.querySelector<HTMLInputElement>('input:checked') ?? form.current?.querySelector('input'))?.focus(); }, []);
  const values = choice === 'own' ? own : choice === 'none' || choice === '' ? undefined : PRESETS[choice];
  const chosen: PresetName | PolicyValues | undefined = choice === 'own' ? own : choice === 'none' || choice === '' ? undefined : choice;
  const changes = chosen !== undefined && setReleasePolicy(project, chosen) !== project;
  useUnapplied('releasePolicy', 'Release policy', choice !== first);
  const others = values && !found?.error ? changed(from, values).length : 0;
  const end = changes ? approvalsThatEnd(project) : 0;

  const apply = () => {
    if (changes && update((p) => setReleasePolicy(p, chosen!))) onClose('The release policy is set. Save the project before you release.');
  };
  return (
    <form
      ref={form} className="callout stack" aria-label="Choose a release policy" onSubmit={(e) => { e.preventDefault(); apply(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}
    >
      <PolicyOptions
        offer={Object.keys(PRESET_WORDS) as (PresetName | 'own')[]} choice={choice} without={found ? undefined : 'As now.'}
        onChoose={(value) => {
          // Own rules start from what was looked at last.
          if (value === 'own' && values) setOwn(values);
          setChoice(value);
        }}
      />
      {values && (
        <>
          {!found?.error && <p role="status" style={{ fontSize: 13 }}>{others ? `${others === 1 ? '1 line differs' : `${others} lines differ`} from what holds now.` : 'No rule differs from what holds now.'}</p>}
          <RulesTable values={values} from={found?.error ? undefined : from} onChange={choice === 'own' ? setOwn : undefined} />
          <p className="muted" style={{ fontSize: 13 }}>{ALWAYS}</p>
        </>
      )}
      {changes && (
        <p className="warn" style={{ fontSize: 13 }}>
          A change of the release policy cancels the approvals.{end > 0 ? ` ${plural(end, 'approval')} given for the design as it is now will no longer count.` : ''}
        </p>
      )}
      <p id="policy-stays" className={found ? 'muted' : 'warn'} style={{ fontSize: 13 }}>{found ? 'A release policy cannot be taken away again.' : 'Once a release policy is saved, you can change it, but not take it away again.'} Development blocks nothing more than no policy does.</p>
      <div className="row">
        <button type="submit" className="btn primary" aria-describedby="policy-stays" disabled={!changes}>Use this policy</button>
        <button type="button" className="btn" onClick={() => onClose()}>Cancel</button>
        {chosen !== undefined && !changes && <span className="muted" style={{ fontSize: 13 }}>The project has this policy already.</span>}
      </div>
    </form>
  );
}

/** The button that opens the choice, and the choice. `label` says whether there is a policy to change. */
export function ChoosePolicy({ label, target }: { label: string; /** The link that brought here. One to the policy opens the form. */ target?: Target }) {
  const [open, setOpen] = useState(false);
  const [said, setSaid] = useState('');
  const button = useRef<HTMLButtonElement>(null);
  const back = useRef(false);
  // The form then takes the focus itself.
  useEffect(() => { if (target?.show === 'policy') { setSaid(''); setOpen(true); } }, [target]);
  useEffect(() => { if (!open && back.current) { back.current = false; button.current?.focus(); } }, [open]);
  const { project, saved } = useProject();
  const unsaved = (project.releasePolicy !== undefined || saved.releasePolicy !== undefined) && rulingSum(project) !== rulingSum(saved);
  return (
    <Editing>
      <div className="stack" style={{ gap: 6 }}>
        <div>
          <button ref={button} type="button" className="btn" aria-expanded={open} onClick={() => { setSaid(''); setOpen(!open); }}>{label}</button>
        </div>
        {open && <Chooser onClose={(text) => { back.current = true; setOpen(false); setSaid(text ?? ''); }} />}
        <p role="status" className={said && unsaved ? 'ok' : 'sr-only'}>{unsaved ? said : ''}</p>
        {unsaved && <p className="warn" style={{ fontSize: 13 }}>The release policy, or the list of approvals that it asks for, is not saved. Nothing can be released until you save.</p>}
      </div>
    </Editing>
  );
}

/** Where the rule on missing approvals is, in a project with a release policy. */
export function PolicyHere() {
  const { project, saved } = useProject();
  const found = policyIn(project)!;
  const standing = standingOf(project, saved, ['releasePolicy']);
  return (
    <div className="stack" style={{ gap: 6 }}>
      <PolicyShown value={found} />
      <div className="muted" style={{ fontSize: 13 }}>This is stored with the project and applies to everyone who works on it. {standingText(standing)}.</div>
    </div>
  );
}
