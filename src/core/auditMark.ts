import type { Cell } from './csv';
import type { AuditSaid } from './model/governed';

/**
 * The last event of the audit history of a governed project, in the manifest of a release (issue 182). Whoever keeps the files
 * outside the database can hold the history against it later. The rows are there only for a governed project.
 */

const [PROJECT, EVENT, READ] = ['# Audit project', '# Audit event', '# Audit read'];
const MISSING = 'missing';

export const auditRows = (a: AuditSaid): Cell[][] => ('missing' in a ? [[EVENT, MISSING, a.missing]] : [[PROJECT, a.project], [EVENT, String(a.number), a.sum], [READ, a.read]]);

/** The same from the rows of a manifest. Undefined when it says nothing of an audit history, and null when what it says is not written as above. */
export function readAudit(rows: string[][]): AuditSaid | null | undefined {
  const [projects, events, reads] = [PROJECT, EVENT, READ].map((name) => rows.filter((r) => r[0] === name));
  if (!projects.length && !events.length && !reads.length) return undefined;
  const [, number = '', more = ''] = events[0] ?? [];
  if (events.length !== 1) return null;
  if (number === MISSING) return projects.length || reads.length ? null : { missing: more };
  const [project, read] = [projects[0]?.[1], reads[0]?.[1]];
  if (projects.length !== 1 || reads.length !== 1 || !project || !read || !/^[1-9]\d{0,14}$/.test(number) || !/^[0-9a-f]{64}$/.test(more)) return null;
  return { project, number: Number(number), sum: more, read };
}
