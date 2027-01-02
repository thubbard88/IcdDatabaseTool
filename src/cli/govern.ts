import { basename } from 'node:path';
import { moveOverScript, protectionUpdateScript, type MoveOver } from '../storage/postgresMoveOver';
import { reasonProblem, rolesProblem, selfApprovalText } from '../core/governed';
import { list } from '../core/routing';
import { PROTECTION_FORMAT } from '../storage/postgresProtection';
import { sha256 } from '../core/sha256';
import type { Output } from './output';
import { EXIT, Refusal, section, type Result } from './result';

/** `govern`: writes what an administrator runs to make a project of a database governed. The tool itself connects to nothing. */
export async function govern(asked: MoveOver, out: Output, file: string): Promise<Result> {
  const m = { ...asked, required: asked.required.map((r) => r.trim()), reason: asked.reason.trim() };
  // Neither a name in the database nor one line of a comment holds such a character.
  const odd = [m.project, m.manager, ...m.required].some((x) => /\p{Cc}/u.test(x)) ? 'A name holds a character that cannot be seen.' : m.reason.includes('\0') ? 'The reason holds a character that cannot be stored.' : undefined;
  const wrong = odd ?? rolesProblem(m.required) ?? reasonProblem(m.reason);
  if (wrong) throw new Refusal(EXIT.usage, wrong);
  const bytes = new TextEncoder().encode(moveOverScript(m));
  const state = await out.put(basename(file), bytes);
  const made = { key: 'script', path: basename(file), state, sha256: sha256(bytes), bytes: bytes.length, reason: null };
  return {
    data: { project: m.project, manager: m.manager, approvals: m.required, selfApproval: m.selfApproval, check: !!m.check, files: [made] },
    text: [
      ...section('Files', [`${made.path}: ${state}, sha256 ${made.sha256}`]),
      ...section('What it does', [
        `Makes the project "${m.project}" governed, with the account "${m.manager}" as project manager.`,
        `A release needs ${list(m.required)}. ${selfApprovalText(m.selfApproval)}`,
        'Earlier commits, releases and approvals stay to the letter. Earlier approvals are marked as not verified and never count.',
        ...(m.check ? ['This one only tries it, and takes everything back at the end. Make it again without --check to govern the project.'] : []),
      ]),
      ...section('What to do now', [
        '1. Read the file. Nothing has been changed yet.',
        '2. Back up the database, and ask everybody to save.',
        `3. Run it as an administrator of the database: psql -X -v ON_ERROR_STOP=1 -d <database> -f ${file}`,
        '   It checks first. When a check fails it says why, and nothing is changed.',
        ...(m.check ? [] : [
          '4. Give each account that reads, approves or releases the role icd_readers, and each that edits the role icd_members.',
          '   An account in icd_members can also change and remove every project that is not governed, and can hold others up by locking tables. Give it to editors only.',
          '5. The project manager gives the rights in the project, in ICD Workbench.',
        ]),
      ]),
      '', 'A governed project is protected against changes by users, not against the administrator of the database.',
    ],
    counts: {}, fault: false,
  };
}

/** `govern update`: writes what an administrator runs to bring the protection of a database up to date. */
export async function governUpdate(check: boolean, out: Output, file: string): Promise<Result> {
  const bytes = new TextEncoder().encode(protectionUpdateScript(check));
  const state = await out.put(basename(file), bytes);
  const made = { key: 'script', path: basename(file), state, sha256: sha256(bytes), bytes: bytes.length, reason: null };
  return {
    data: { check, files: [made] },
    text: [
      ...section('Files', [`${made.path}: ${state}, sha256 ${made.sha256}`]),
      ...section('What it does', [
        `Brings the protection of governed projects in a database to form ${PROTECTION_FORMAT}.`,
        'From form 2 on they can hold flight software variables of discretes, and lists of names of software endpoints.',
        'From form 3 on the server also looks at roles that an account may take on, at rights to settings, and at rights to the tables of the protection.',
        'From form 4 on a project can have a release policy that the server holds it to, and a second check by an account that can do nothing else. Without a policy nothing changes.',
        'From form 5 on they can hold software as blocks. A project without blocks goes on as before.',
        'It changes no record, rule, approval or right in a project. A right to write the tables of the protection is taken away.',
        'At the end it lists what approvals and releases wait for, such as an account that is above the rules. Approvals that count go on counting.',
        'It waits for saves that are under way. Whoever reads or saves while it runs waits for a moment, and loses nothing.',
        'Afterwards older versions of ICD Workbench no longer open the governed projects of this database. Everybody who works on them has to update.',
        'Who has one open in an older version reads that the project is governed by newer rules. Edits that are not saved are kept until the update.',
        ...(check ? ['This one only tries it, and takes everything back at the end. Make it again without --check to do it.'] : []),
      ]),
      ...section('What to do now', [
        '1. Read the file. Nothing has been changed yet.',
        '2. Back up the database, and ask everybody to save.',
        `3. Run it as an administrator of the database: psql -X -v ON_ERROR_STOP=1 -d <database> -f ${file}`,
        '4. When it lists something, mend that. It says what to do in each line. Until then nothing new is approved or released in that project.',
      ]),
    ],
    counts: {}, fault: false,
  };
}
