import { checksum } from '../model/keys';
import type { InstanceDesign } from '../model/instances';
import type { ApprovalRecord, Baseline } from '../model/types';
import { withStates, workingCopy, type Act } from './acts';
import { GOVERNED, GOVERNED_FROM, PROTECTION_FORMAT } from './postgresProtection';
import type { Connection } from './postgresRepository';
import type { Content } from './postgresRows';
import { sumsBefore } from './records';

/**
 * A governed project as the connector works with it: how it stands for this
 * account, what is read as its approvals, and each act as a call of the
 * function on the server. See docs/design/governed-projects.md.
 */

/** An approval as the server holds it: `counts` while everything is as it was when it was given. */
interface Given extends ApprovalRecord { event: number; counts: boolean }
/** What `icd_governed.standing` gives. */
export interface Standing {
  format: number;
  project: number;
  events: number;
  commit: number;
  policy: number;
  decisions: number;
  mayEdit: boolean;
  approvals: Given[];
}

/** The server did not do what was asked. `why` is its answer. */
export class ActRefused extends Error {
  constructor(readonly index: number, readonly why: string) { super(`Nothing was written. ${why}`); }
}

export const isGoverned = (format: number) => format >= GOVERNED_FROM;

/** How a governed project stands for this account. Undefined for another project, and in a database without the protection. */
export async function standingOf(c: Connection, name: string): Promise<Standing | undefined> {
  if (!(await c.query('select to_regclass($1) is not null as there', [`${GOVERNED}.meta`])).rows[0].there) return undefined;
  const standing = (await c.query(`select ${GOVERNED}.standing($1) as standing`, [name])).rows[0].standing as Standing | null;
  if (!standing) return undefined;
  if (standing.format > PROTECTION_FORMAT) throw new Error(`This project is governed by rules in form ${standing.format}, made by a newer version of ICD Workbench. This version knows forms up to ${PROTECTION_FORMAT}, so it leaves the project alone. Update the extension to open it.`);
  return standing;
}

/** A project that is governed, for an account that sees its rows and has no right in it: an administrator of the database. */
export const NO_RIGHT = 'This project is governed, and this account has no right in it. An administrator of the database uses a second account for work in a project.';

/**
 * The project as it is read. The state of a release is worked out. An approval of the design as it is now is shown only
 * while it counts, as the workbench would take any other to count: neither one from before the project was governed, nor
 * one that other rules or another accepted warning ended. The events hold all of them.
 */
export function asGoverned(content: Content, standing: Standing): Content {
  const committed = content.committed as InstanceDesign;
  const now = new Set([checksum(committed), ...sumsBefore(committed)]);
  const seen = new Set<string>();
  const earlier = (content.approvalRecords ?? []) as ApprovalRecord[];
  const approvalRecords = [...standing.approvals.filter((a) => a.counts || !now.has(a.checksum)), ...earlier.filter((a) => !now.has(a.checksum))]
    // The newest for a role and content.
    .filter((a) => { const key = `${a.role}|${a.checksum}`; return !seen.has(key) && seen.add(key); })
    .map(({ role, name, date, revision, checksum: sum }) => ({ role, name, date, revision, checksum: sum }));
  return { ...content, baselines: withStates((content.baselines ?? []) as Baseline[]), approvalRecords };
}

/** What stands for the content beside the content: with it, whoever saved on other rules, decisions or commits finds that out. */
export const numbersOf = (s: Standing) => [s.commit, s.policy, s.decisions];

/** Whether the edits hold anything for the working copy. */
export const editsIn = (stored: Content, edit: Content): boolean => JSON.stringify(sorted(workingCopy(stored))) !== JSON.stringify(sorted(workingCopy(edit)));
const sorted = (c: Content) => Object.entries(c).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1));

/** Said in the events, where a reason has to be. */
export const NO_REASON = 'ICD Workbench did not ask for a reason.';

/** Asks the server for one act after the other. The first that it refuses ends it. */
export async function perform(c: Connection, standing: Standing, acts: Act[]): Promise<void> {
  // As seen by whoever saves. What this save does itself moves them on.
  let { commit, decisions } = standing;
  const { project, policy } = standing;
  const call = async (index: number, f: string, ...values: unknown[]) => {
    const { ok, why } = (await c.query(`select ${GOVERNED}.${f}(${values.map((_, i) => `$${i + 1}`).join(', ')}) as answer`, values)).rows[0].answer as { ok: boolean; why?: string };
    if (!ok) throw new ActRefused(index, why ?? 'The server refused it.');
  };
  for (const [i, act] of acts.entries()) {
    switch (act.kind) {
      case 'decide': {
        const { about, decision } = act;
        await call(i, 'decide', project, about, decision && JSON.stringify(decision), decision?.reason ?? NO_REASON);
        decisions += 1;
        break;
      }
      case 'commit':
        await call(i, 'commit', project, commit, JSON.stringify(act.record), JSON.stringify(act.design));
        commit += 1;
        break;
      case 'approve':
        await call(i, 'approve', project, commit, act.approval.checksum, policy, decisions, act.approval.role);
        break;
      case 'revoke': {
        const event = standing.approvals.find((a) => a.role === act.approval.role && a.checksum === act.approval.checksum && a.name === act.approval.name)?.event;
        // One from before the project was governed is no approval to the server.
        await call(i, 'revoke_approval', project, event ?? null, NO_REASON);
        break;
      }
      case 'release': {
        const { label, checksum: sum, validation, generator } = act.release;
        await call(i, 'release', project, commit, sum ?? null, policy, label, JSON.stringify(validation ?? null), generator ?? null, typeof act.next === 'string' ? act.next : null);
      }
    }
  }
}
