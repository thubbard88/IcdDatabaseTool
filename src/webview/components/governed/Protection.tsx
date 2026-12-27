import { useEffect, useState } from 'react';
import type { Answers, Governed, HeldRight, RightName } from '../../../core/model/governed';
import { inFileName } from '../../../core/baselines';
import { eventText, heldText, manageBlocker, PROTECTED, refusalText, RIGHTS, rightsToGive, rightText, rolesProblem, RULES_END, selfApprovalText, TAKE_AWAY_ENDS, UPDATE_DUE } from '../../../core/governed';
import { leaving } from '../../lib/openEdits';
import { localMinute } from '../../../core/day';
import { UntilChecked } from '../UntilChecked';
import { saveFile } from '../../lib/saveFile';
import { Go } from '../../lib/router';
import { list } from '../../../core/routing';
import { useProject } from '../../model/store';
import { ChipGroup, Page, PageHead, Panel } from '../ui';
import { ActButton, ActForm, useActOff, useSaid, useTimesBack } from './Act';

/** The page about the protection of a governed project, a part of Baselines. Everybody who can open the project sees all of it. */

/** What rights and rules are, for when the server is away. */
const CHANGED = 'changed here';

type Got<K extends keyof Answers> = { answer?: Answers[K]; failed?: string };

/** Asks again whenever `again` changes, and what failed once the server is back. With `keep` the last answer stays up until the next one is there. */
function useAsked<K extends 'protection' | 'rights'>(about: K, again: string, keep?: boolean): Got<K> {
  const { inquire } = useProject();
  const [got, setGot] = useState<Got<K>>({});
  const back = useTimesBack();
  const [retry, setRetry] = useState(0);
  useEffect(() => { if (back && got.failed !== undefined) setRetry(back); }, [back]);
  useEffect(() => {
    let wanted = true;
    if (!keep) setGot({});
    inquire({ about } as { about: 'protection' }).then(
      (answer) => { if (wanted) setGot({ answer: answer as Answers[K] }); },
      (e: Error) => { if (wanted) setGot({ failed: e.message }); },
    );
    return () => { wanted = false; };
  }, [about, again, retry, keep, inquire]);
  return got;
}

export function Protection({ g }: { g: Governed }) {
  const [look, setLook] = useState(0);
  const state = useAsked('protection', `${look}`);
  const [changes, setChanges] = useState(0);
  // After each change, one's own or one that came in.
  const held = useAsked('rights', `${look} ${changes} ${g.rules.number} ${JSON.stringify(g.rights)}`, true);
  const changed = () => setChanges((n) => n + 1);
  return (
    <Page>
      <PageHead title="Protection">
        <Go to="baselines" className="btn">Back to Baselines</Go>
        <button type="button" className="btn" onClick={() => setLook(look + 1)}>Look again</button>
      </PageHead>
      <div className="stack" style={{ gap: 20 }}>
        <p className="callout">{PROTECTED}</p>
        {g.updateDue && <p className="muted">{UPDATE_DUE}</p>}
        <State {...state} />
        <Rights g={g} {...held} onChanged={changed} />
        <Rules g={g} held={held.answer} onChanged={changed} />
        <Logs key={look} />
      </div>
    </Page>
  );
}

function State({ answer, failed }: Got<'protection'>) {
  const list_ = (title: string, lines: string[]) => lines.length > 0 && (
    <div className="error" role="alert"><p>{title}</p><ul className="as-list">{lines.map((x) => <li key={x}>{x}</li>)}</ul></div>
  );
  return (
    <Panel title="State">
      {failed !== undefined ? <p className="error" role="alert">The state of the protection could not be found out. {failed}</p>
        : !answer ? <p className="muted" role="status">Looking at the records…</p>
          : !answer.problems.length && !answer.altered.length ? <p className="ok" role="status">The protection is in place, and every record is as it was recorded.</p> : (
            <div className="stack" style={{ overflowWrap: 'anywhere' }}>
              {list_('The database is not set up safely, so nothing can be approved or released. Tell the administrator of the database:', answer.problems)}
              {list_('Something is not as it was recorded. Tell the project manager and the administrator of the database:', answer.altered)}
            </div>
          )}
    </Panel>
  );
}

const sameRight = (a: HeldRight, b: HeldRight) => a.account === b.account && a.right === b.right && a.role === b.role;

function Rights({ g, answer, failed, onChanged }: Got<'rights'> & { g: Governed; onChanged: () => void }) {
  const off = useActOff(CHANGED);
  const [giving, setGiving] = useState(false);
  const [taking, setTaking] = useState<HeldRight>();
  const [say, said] = useSaid();
  const not = manageBlocker(g);
  const open = (next: () => void) => leaving(() => { say(''); next(); });
  const accounts = [...new Set((answer ?? []).map((r) => r.account))];
  return (
    <Panel title="Rights">
      <div className="stack">
        {failed !== undefined ? <p className="error" role="alert">{failed}</p> : !answer ? <p className="muted">Asking…</p> : (
          <ul className="governed-lines" aria-label="Accounts">
            {accounts.map((account) => (
              <li key={account}>
                <div><strong>{account}</strong>{account === g.account && ' (you)'}</div>
                {answer.filter((r) => r.account === account).map((r) => (
                  <div key={rightText(r)}>
                    <div className="row">
                      <span>{rightText(r)}. <span className="muted">{RIGHTS[r.right].may}</span> {heldText(r) && <span className="warn">{heldText(r)}</span>}</span>
                      <ActButton why={off ?? not} label={`Take away ${rightText(r)} from ${account}`} expanded={!!taking && sameRight(taking, r)} onClick={() => open(() => setTaking(taking && sameRight(taking, r) ? undefined : r))}>Take away</ActButton>
                    </div>
                    {taking && sameRight(taking, r) && (
                      <ActForm
                        label={`Take away ${rightText(r)} from ${account}`} confirm="Take away" reason why={not} done={CHANGED}
                        before={r.right === 'review' ? <p className="warn">{TAKE_AWAY_ENDS}</p> : r.right === 'manage' && account === g.account ? <p className="warn">You can then no longer change rights or rules.</p> : undefined}
                        act={(reason) => ({ act: { kind: 'right', account, right: r.right, role: r.right === 'review' ? r.role : undefined, give: false, reason } })}
                        onDone={() => { setTaking(undefined); say('Taken away.'); onChanged(); }} onCancel={() => setTaking(undefined)}
                      />
                    )}
                  </div>
                ))}
              </li>
            ))}
          </ul>
        )}
        {said}
        <div><ActButton why={off ?? not} expanded={giving} onClick={() => open(() => setGiving(!giving))}>Give a right</ActButton></div>
        {giving && <Give g={g} onDone={() => { setGiving(false); say('Given.'); onChanged(); }} onCancel={() => setGiving(false)} />}
        <p className="secondary" style={{ fontSize: 13 }}>The account also needs a role in the database: icd_members to edit, icd_readers for everything else. The administrator of the database gives it.</p>
      </div>
    </Panel>
  );
}

function Give({ g, onDone, onCancel }: { g: Governed; onDone: () => void; onCancel: () => void }) {
  const [account, setAccount] = useState('');
  const [right, setRight] = useState<RightName>('read');
  const [chosen, setRole] = useState('');
  const roles = g.rules.required;
  const role = roles.includes(chosen) ? chosen : roles[0];
  return (
    <ActForm
      label="Give a right" confirm="Give the right" reason done={CHANGED} changed={account !== ''}
      why={manageBlocker(g) ?? (account.trim() ? undefined : 'Give the account, exactly as it signs in.')}
      act={(reason) => ({ act: { kind: 'right', account, right, role: right === 'review' ? role : undefined, give: true, reason } })}
      onDone={onDone} onCancel={onCancel}
    >
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <label className="field"><span>Account, as it signs in</span><input type="text" autoComplete="off" spellCheck={false} value={account} onChange={(e) => setAccount(e.target.value)} /></label>
        <label className="field"><span>Right</span><select value={right} onChange={(e) => setRight(e.target.value as RightName)}>{rightsToGive(g).map((x) => <option key={x} value={x}>{RIGHTS[x].label}</option>)}</select></label>
        {right === 'review' && <label className="field"><span>Approval</span><select value={role} onChange={(e) => setRole(e.target.value)}>{roles.map((x) => <option key={x}>{x}</option>)}</select></label>}
      </div>
      <p className="muted">{RIGHTS[right].may}</p>
    </ActForm>
  );
}

/** Approvals on the list that nobody has the right to give. */
function Nobody({ roles, held }: { roles: string[]; held?: HeldRight[] }) {
  const without = held ? roles.filter((role) => role.trim() && !held.some((r) => r.holds && r.right === 'review' && r.role === role.trim())) : [];
  return without.length ? <p className="warn">Nobody has the right to approve {list(without)}. An approval also needs somebody with the right to give it.</p> : null;
}

function Rules({ g, held, onChanged }: { g: Governed; held?: HeldRight[]; onChanged: () => void }) {
  const off = useActOff(CHANGED);
  const [editing, setEditing] = useState<Governed['rules']>();
  const [say, said] = useSaid();
  const not = manageBlocker(g);
  return (
    <Panel title="Rules">
      <div className="stack">
        <p>A release needs these approvals: {list(g.rules.required)}.</p>
        <p>People may approve their own work: {g.rules.selfApproval ? 'yes' : 'no'}. <span className="muted">{selfApprovalText(g.rules.selfApproval)}</span></p>
        <Nobody roles={g.rules.required} held={held} />
        {said}
        <div><ActButton why={off ?? not} expanded={!!editing} onClick={() => leaving(() => { say(''); setEditing(editing ? undefined : g.rules); })}>Change the rules</ActButton></div>
        {editing && <ChangeRules g={g} seen={editing} held={held} onDone={() => { setEditing(undefined); say('The rules are changed.'); onChanged(); }} onCancel={() => setEditing(undefined)} />}
      </div>
    </Panel>
  );
}

/** `seen`: the rules as they were when the form was opened, so that nobody writes over a change they did not see. */
function ChangeRules({ g, seen, held, onDone, onCancel }: { g: Governed; seen: Governed['rules']; held?: HeldRight[]; onDone: () => void; onCancel: () => void }) {
  const [roles, setRoles] = useState(seen.required);
  const [self, setSelf] = useState(seen.selfApproval);
  const required = roles.map((r) => r.trim());
  const same = self === seen.selfApproval && JSON.stringify(required) === JSON.stringify(seen.required);
  return (
    <ActForm
      label="Change the rules" confirm="Confirm" reason done={CHANGED} changed={!same} before={<p className="warn">{RULES_END}</p>}
      why={manageBlocker(g) ?? rolesProblem(roles) ?? (same ? 'Nothing is changed.' : undefined)}
      act={(reason) => ({ act: { kind: 'rules', seen: seen.number, required, selfApproval: self, reason } })}
      onDone={onDone} onCancel={onCancel}
    >
      {roles.map((role, i) => (
        <div key={i} className="row" style={{ alignItems: 'flex-end' }}>
          <label className="field"><span>Approval {i + 1}</span><input type="text" autoComplete="off" value={role} onChange={(e) => setRoles(roles.map((x, k) => (k === i ? e.target.value : x)))} /></label>
          <button type="button" className="btn" aria-label={`Remove approval ${i + 1}`} onClick={() => setRoles(roles.filter((_, k) => k !== i))}>Remove</button>
        </div>
      ))}
      <div><button type="button" className="btn" onClick={() => setRoles([...roles, ''])}>Add an approval</button></div>
      <label className="as-check"><input type="checkbox" checked={self} onChange={(e) => setSelf(e.target.checked)} /><span>People may approve their own work</span></label>
      <Nobody roles={roles} held={held} />
    </ActForm>
  );
}

type Tab = 'events' | 'refusals';

/** What was recorded and what was refused. Asked for when the page opens and with Look again, not all the time. */
function Logs() {
  const [tab, setTab] = useState<Tab>('events');
  return (
    <Panel title="Events">
      <div className="stack">
        <ChipGroup<Tab> label="Show" options={[{ value: 'events', label: 'Events' }, { value: 'refusals', label: 'Refused' }]} value={tab} onChange={setTab} />
        {tab === 'refusals' && <p className="secondary" style={{ fontSize: 13 }}>Attempts that were refused. A refusal can be missing here: somebody with SQL can undo it.</p>}
        <Log key={tab} about={tab} />
        <ExportHistory />
      </div>
    </Panel>
  );
}

/** The same file as from the command line tool, which can check it later. */
function ExportHistory() {
  const { inquire, source } = useProject();
  const [state, setState] = useState<{ busy?: true; failed?: string }>({});
  const go = async () => {
    setState({ busy: true });
    try {
      saveFile(`${inFileName(source.name ?? 'project')}-audit.json`, await inquire({ about: 'history' }), 'application/json');
      setState({});
    } catch (e) {
      setState({ failed: (e as Error).message });
    }
  };
  return (
    <div>
      <UntilChecked><button type="button" className="btn" disabled={state.busy} onClick={() => void go()}>Export the audit history</button></UntilChecked>
      <p className="secondary" style={{ fontSize: 13 }}>All events and refusals in one file. Keep it outside the database. "icd-workbench govern verify" holds the records against it.</p>
      {state.failed && <p className="error" role="alert">The audit history was not exported. {state.failed}</p>}
    </div>
  );
}

interface Line { number: number; at: string; account: string; said: string; reason?: string }

function Log({ about }: { about: Tab }) {
  const { inquire, project } = useProject();
  const [lines, setLines] = useState<Line[]>();
  const [more, setMore] = useState(false);
  const [failed, setFailed] = useState('');
  const read = async (before?: number) => {
    setFailed('');
    try {
      let got: Line[];
      let older: boolean;
      if (about === 'events') {
        const answer = await inquire({ about, before });
        [got, older] = [answer.list.map((e) => ({ ...e, said: eventText(e, project) })), answer.more];
      } else {
        const answer = await inquire({ about, before });
        [got, older] = [answer.list.map((r) => ({ ...r, said: refusalText(r) })), answer.more];
      }
      setLines((had) => (before === undefined ? got : [...had!, ...got]));
      setMore(older);
    } catch (e) {
      setFailed((e as Error).message);
    }
  };
  useEffect(() => { void read(); }, []);
  // What could not be read is asked for again once the server is back: the list, or the earlier part of it.
  const back = useTimesBack();
  useEffect(() => { if (back && failed) void read(lines?.at(-1)?.number); }, [back]);
  return (
    <>
      {!lines ? !failed && <p className="muted">Asking…</p> : !lines.length ? <p className="muted">None.</p> : (
        <ul className="governed-lines" aria-label={about === 'events' ? 'Events' : 'Refused'}>
          {lines.map((l) => (
            <li key={l.number}>
              <div><span className="mono muted">{l.number} · {localMinute(l.at)}</span> · <strong>{l.account}</strong>: {l.said}</div>
              {l.reason && <div className="muted">Reason: {l.reason}</div>}
            </li>
          ))}
        </ul>
      )}
      {more && <div><button type="button" className="btn" onClick={() => void read(lines![lines!.length - 1].number)}>Show earlier</button></div>}
      {failed && <p className="error" role="alert">{failed}</p>}
    </>
  );
}
