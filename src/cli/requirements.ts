import { againstList } from '../core/blocks/requirements';
import { blocksOf } from '../core/blocks/find';
import type { RequirementRead } from '../core/requirementsList/report';
import type { Problem } from '../core/requirementsList/types';
import { plural } from '../core/routing';
import { readRequirementFiles } from '../storage/requirementFiles';
import type { Opened } from './project';
import { section, type Result } from './result';

/**
 * The requirements of blocks against the requirement files, added to what `validate` says. It is not one of the checks, and
 * `release check` does not look at it: the files are outside the project. A project without blocks gets nothing new.
 *
 * Files that the project names and that were not all read count as `unassessed`: that is never a pass. Who asks for
 * `requirements` by name gets no pass either where they are not assessed, whatever the reason.
 */

/** Names and texts come from files of others. A line break or a control character in one must not look like a line of this tool. */
const plain = (text: string) => text.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, ' ');
const where = ({ file, line, text }: Problem) => plain(file && !text.startsWith(file) ? `${file}${line ? `, line ${line}` : ''}: ${text}` : text);

export async function withRequirements(result: Result, o: Opened, baseline: string | undefined): Promise<Result> {
  if (!blocksOf(o.project).length) return result;
  const settings = o.project.blockSettings;
  const named = !!settings?.requirementFiles?.length;
  let read: RequirementRead | undefined;
  let missing: string | undefined;
  if (baseline !== undefined) missing = `The requirement files are those of today, so they say nothing of baseline ${baseline}. Run without --baseline.`;
  else if (!named) missing = 'The project names no requirement files.';
  else read = await readRequirementFiles(o.folder, settings!);
  const against = missing === undefined ? againstList(o.project, read!.list) : { assessed: false as const, missing };
  const whole = against.assessed && !read!.incomplete;
  const open = baseline === undefined && named && !whole;
  const findings = against.assessed ? against.findings : [];
  const problems = read?.problems ?? [];
  const files = read?.files ?? [];
  const retired = read?.list?.retired ?? 0;
  const said = against.assessed
    ? [`Requirements of blocks: ${plural(findings.length, 'finding')} from ${plural(files.length, 'requirement file')}${retired ? `, ${retired} retired ${retired === 1 ? 'requirement' : 'requirements'} left out` : ''}.${read!.incomplete ? ' Not all files were read, so this is not a full assessment.' : ''}`,
      ...(against.unsure ? [against.unsure] : [])]
    : [`Requirements of blocks: not assessed. ${against.missing}`];
  return {
    ...result,
    data: {
      ...result.data,
      requirements: { assessed: whole, ...(against.assessed ? {} : { missing: against.missing }), files, retired, findings, problems },
    },
    text: [
      ...result.text,
      ...section('Requirements of blocks that do not fit the requirement files', findings.map((f) => plain(f.text))),
      ...section('Problems in the requirement files', problems.map(where)),
      '', ...said,
    ],
    ...(whole ? {} : { unjudged: ['requirements'] }),
    counts: { ...result.counts, requirements: findings.length, unassessed: (result.counts.unassessed ?? 0) + (open ? 1 : 0) },
  };
}
