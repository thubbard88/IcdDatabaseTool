import { useEffect, useState } from 'react';
import type { Governed } from '../../../core/model/governed';
import { governedPolicy, policyBlocker, policyProblem, rulesAct, RULES_END, weakened } from '../../../core/governed';
import { policyIn, PRESETS, type PolicyValues, type PresetName, type ReleasePolicy } from '../../../core/releasePolicy';
import type { Target } from '../../../core/places';
import { list } from '../../../core/routing';
import { leaving } from '../../lib/openEdits';
import { RULE_WORDS } from '../../lib/releasePolicy';
import { useProject } from '../../model/store';
import { ALWAYS, PolicyOptions, PolicyShown, RulesTable, type Choice } from '../policy/ReleasePolicy';
import { Panel } from '../ui';
import { useArrival } from '../useArrival';
import { ActButton, ActForm, useActOff, useSaid } from './Act';
import { HowToName } from './SecondCheck';

/** The release policy of a governed project, on Baselines. Everybody sees it, and the project manager changes it at once. */
export function GovernedPolicy({ g, target }: { g: Governed; target?: Target }) {
  const { project } = useProject();
  const found = policyIn(project);
  const off = useActOff('changed here');
  const [seen, setSeen] = useState<Governed['rules']>();
  const [say, said] = useSaid();
  const why = off ?? policyBlocker(g);
  const here = useArrival<HTMLDivElement>(target, target?.show === 'policy');
  // Open at once for whoever may change it. The others find who may.
  useEffect(() => { if (target?.show === 'policy' && !why) setSeen(g.rules); }, [target]);
  return (
    <Panel title="Release policy">
      <div className="stack" ref={here} tabIndex={-1}>
        {found ? <PolicyShown value={found} /> : <p style={{ fontSize: 13 }}>No release policy.</p>}
        {said}
        <div>
          <ActButton why={why} expanded={!!seen} onClick={() => leaving(() => { say(''); setSeen(seen ? undefined : g.rules); })}>
            {!found ? 'Choose a release policy' : found.error !== undefined ? 'Choose a new release policy' : 'Change the release policy'}
          </ActButton>
        </div>
        {seen && <ChangePolicy g={g} seen={seen} onDone={() => { setSeen(undefined); say('The release policy is changed.'); }} onCancel={() => setSeen(undefined)} />}
      </div>
    </Panel>
  );
}

const WEAKER = { files: 'Files that the release must be able to give', recheck: 'The second check' };
/** The preset `development` lets a release go without approvals, which the server of a governed project never does. */
const OFFER: (PresetName | 'own')[] = ['integration', 'controlled', 'own'];
const plain = (p: ReleasePolicy | undefined) => JSON.stringify(p && [p.preset, Object.entries(p.rules).sort(), p.files, p.recheck]);

/** `seen`: the rules as they were when the form was opened, so that nobody writes over a change they did not see. */
function ChangePolicy({ g, seen, onDone, onCancel }: { g: Governed; seen: Governed['rules']; onDone: () => void; onCancel: () => void }) {
  const { project } = useProject();
  const had = policyIn(project)?.policy;
  const broken = policyIn(project)?.error !== undefined;
  const without: PolicyValues = { rules: { ...PRESETS.development.rules, approvals: 'block' }, files: [] };
  const [first] = useState<Choice>(() => (had ? (had.preset === 'development' ? 'own' : had.preset) : broken ? '' : 'none'));
  const [choice, setChoice] = useState(first);
  const [own, setOwn] = useState<PolicyValues>(had ?? without);
  const [recheck, setRecheck] = useState(!!had?.recheck);
  const [version, setVersion] = useState(had?.recheck?.version ?? '');
  const [sha256, setSha256] = useState(had?.recheck?.sha256 ?? '');

  const values = choice === 'own' ? own : choice === 'none' || choice === '' ? undefined : PRESETS[choice];
  const checker = recheck ? { version: version.trim(), sha256: sha256.trim().toLowerCase() } : null;
  const to = choice === 'none' || choice === '' ? undefined : governedPolicy(choice === 'own' ? own : choice, checker);
  const same = choice === '' || plain(to) === plain(had);
  const less = choice === '' ? [] : weakened(had, to);
  const why = policyBlocker(g) ?? (same ? 'Nothing is changed.' : to && policyProblem(to));
  return (
    <ActForm
      label="Change the release policy" confirm="Use this policy" reason done="changed here" changed={!same} why={why}
      before={!same && (
        <>
          {less.length > 0 && <p className="warn" role="status">Less strict than now: {list(less.map((x) => (x === 'files' || x === 'recheck' ? WEAKER[x] : RULE_WORDS[x])))}.</p>}
          <p className="warn">{RULES_END}</p>
        </>
      )}
      act={(reason) => rulesAct(g, seen, { required: seen.required, selfApproval: seen.selfApproval, policy: to ?? null }, reason)}
      onDone={onDone} onCancel={onCancel}
    >
      <PolicyOptions
        offer={OFFER} choice={choice} without="Only the approvals are asked for, and errors block."
        onChoose={(value) => { if (value === 'own' && values) setOwn(values); setChoice(value); }}
      />
      {values && (
        <>
          <RulesTable values={values} from={had} onChange={choice === 'own' ? setOwn : undefined} fixed={['approvals']} />
          <p className="muted" style={{ fontSize: 13 }}>{ALWAYS}</p>
          <label className="as-check"><input type="checkbox" checked={recheck} onChange={(e) => setRecheck(e.target.checked)} /><span>Ask for a second check</span></label>
          {recheck && (
            <>
              <p className="muted" style={{ fontSize: 13 }}>A program with an account of its own checks the committed design again. Nobody releases until it has passed. The two values are those that the build of the checker prints.</p>
              <label className="field" style={{ maxWidth: 260 }}><span>Version of the checker</span><input type="text" autoComplete="off" spellCheck={false} value={version} onChange={(e) => setVersion(e.target.value)} /></label>
              <label className="field"><span>SHA-256 of the checker file</span><input type="text" className="mono" autoComplete="off" spellCheck={false} value={sha256} onChange={(e) => setSha256(e.target.value)} /></label>
              <HowToName />
            </>
          )}
        </>
      )}
    </ActForm>
  );
}
