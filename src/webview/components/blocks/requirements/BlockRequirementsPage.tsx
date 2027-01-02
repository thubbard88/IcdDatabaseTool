import { useDeferredValue, useMemo, useRef, useState, type ReactNode } from 'react';
import { webAddress } from '../../../../core/requirementLinks';
import type { RequirementRow } from '../../../../core/blocks/requirements';
import { assess, blockNames, filtered, levelWords, missingWords, targetOf, viewIn, type Filter, type LevelFilter, type MissingFilter, type View } from '../../../lib/blockRequirements';
import { pagesOf } from '../../../lib/pages';
import type { Target } from '../../../../core/places';
import { select } from '../../../lib/router';
import { useRequirementFiles } from '../../../model/requirementFiles';
import { useProject } from '../../../model/store';
import { Paged } from '../../Paged';
import { ChipGroup, Page, PageHead, Panel } from '../../ui';
import { SourceSettings } from '../source/SourceSettings';
import { BlockLink, RequirementEditor } from './RequirementEditor';
import { RequirementSettings } from './RequirementSettings';

const LEDE =
  'The requirements of the software blocks, beside those of your requirement files. A block owns its low-level requirements, and high-level ones are allocated to blocks. These are not the generated requirements of signals.';

const LEVELS: { value: LevelFilter; label: string }[] = [
  { value: 'all', label: 'Every level' }, { value: 'high', label: 'High level' }, { value: 'low', label: 'Low level' }, { value: 'unknown', label: 'Level not known' },
];
const MISSING: { value: MissingFilter; label: string }[] = [
  { value: 'all', label: 'All' }, { value: 'any', label: 'Something missing' }, { value: 'owner', label: 'No owner' },
  { value: 'allocation', label: 'Not allocated' }, { value: 'unlisted', label: 'Not in the files' },
];
/** So many blocks are named in one cell. The rest are in the panel of the requirement. */
const NAMED = 5;
/** Each finding is some lines long, and the table comes after them. */
const FINDINGS = 10;

function Turned<T>({ what, rows, page, onPage, most, searched, children }: { what: string; rows: T[]; page: number; onPage: (x: number) => void; most?: number; searched?: boolean; children: (rows: T[]) => ReactNode }) {
  const pages = pagesOf([rows.length], most);
  const now = Math.min(page, pages.length - 1);
  return <Paged what={what} searched={searched} pages={pages} page={now} onPage={onPage}>{children(pages[now].flatMap((s) => rows.slice(s.from, s.to)))}</Paged>;
}

export function BlockRequirementsPage({ target, tabs }: { target?: Target; tabs: ReactNode }) {
  const { project, opening } = useProject();
  const read = useRequirementFiles();
  const { rows, against } = useMemo(() => assess(project, read), [project, read]);
  const names = useMemo(() => blockNames(project), [project]);
  // In the address, so that Back, a reload and the last session open the same rows.
  const view = useMemo(() => viewIn(target), [target]);
  const setView = (next: View) => select(targetOf(next));
  const narrow = (change: Partial<Filter>) => setView({ ...view, ...change, page: 0 });
  const search = useDeferredValue(view.search);
  const shown = useMemo(() => filtered(rows, { level: view.level, missing: view.missing, search }, names), [rows, view.level, view.missing, search, names]);

  const [opened, setOpened] = useState<{ id: string; of: object; time: number }>();
  const [found, setFound] = useState(0);
  const chosen = opened?.of === opening ? opened.id : undefined;
  // An edit can take the last trace of an ID away. It stays open then, with what was done and the means to give it to another block.
  const edited: RequirementRow | undefined = chosen === undefined ? undefined : rows.find((r) => r.id === chosen) ?? { id: chosen, title: '', levels: [], owners: [], allocated: [] };
  const opener = useRef<HTMLElement>(null);
  const table = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLSpanElement>(null);
  const open = (id: string, from: HTMLElement) => { opener.current = from; setOpened({ id, of: opening, time: (opened?.time ?? 0) + 1 }); };
  const close = () => {
    setOpened(undefined);
    // What opened it is often gone by then: a finding that was mended, or a row that the filter leaves out now.
    setTimeout(() => {
      const row = () => [...(table.current?.querySelectorAll<HTMLElement>('[data-requirement]') ?? [])].find((x) => x.dataset.requirement === chosen);
      (opener.current?.isConnected ? opener.current : row() ?? heading.current)?.focus();
    });
  };

  // After a Git merge. The files say nothing of it, so it is not among what does not fit them.
  const twice = useMemo(() => rows.filter((r) => r.owners.length > 1), [rows]);

  const blocks = (ids: readonly string[]) => (ids.length === 0 ? 'none' : (
    <>
      {ids.slice(0, NAMED).map((id, i) => <span key={id}>{i > 0 && ', '}<BlockLink id={id} name={names.get(id) ?? 'a block that is gone'} /></span>)}
      {ids.length > NAMED && ` and ${ids.length - NAMED} more`}
    </>
  ));

  return (
    <Page>
      <PageHead title="Requirements of blocks" lede={LEDE} />
      {tabs}

      <Panel title="Blocks against the requirement files">
        {twice.length > 0 && (
          <p className="callout error" role="status">
            {twice.length} {twice.length === 1 ? 'requirement has' : 'requirements have'} more than one owner: {twice.slice(0, NAMED).map((r) => r.id).join(', ')}{twice.length > NAMED && ` and ${twice.length - NAMED} more`}. Hand {twice.length === 1 ? 'it' : 'each'} over to the right one.
          </p>
        )}
        {!against.assessed ? <p className="callout warn" role="status">Not assessed: {against.missing}</p> : (
          <>
            {against.unsure && <p className="callout warn" role="status">Not sure: {against.unsure}</p>}
            <p role="status">
              {against.findings.length === 0
                ? `Nothing found in what was read.${against.unsure ? ' That does not mean that all fits.' : ''}`
                : `${against.findings.length} ${against.findings.length === 1 ? 'requirement does' : 'requirements do'} not fit.`}
            </p>
            {against.findings.length > 0 && (
              <Turned what="findings" most={FINDINGS} rows={against.findings} page={found} onPage={setFound}>{(part) => (
                <ul aria-label="Requirements that do not fit">
                  {part.map((f) => (
                    <li key={f.id}>
                      {f.text}{' '}
                      <button type="button" className="sig-link" onClick={(e) => open(f.id, e.currentTarget)}>Change who has {f.id}</button>
                    </li>
                  ))}
                </ul>
              )}</Turned>
            )}
          </>
        )}
      </Panel>

      {edited && <RequirementEditor key={opened!.time} row={edited} names={names} onClose={close} />}

      <Panel title={<span ref={heading} tabIndex={-1}>Requirements</span>} note={shown.length === rows.length ? `${rows.length} requirements` : `${shown.length} of ${rows.length} requirements`}>
        <div className="row" style={{ alignItems: 'flex-end', gap: '12px 16px', marginBottom: 14 }}>
          <label className="field" style={{ flex: '1 1 220px' }}>
            <span>Search</span>
            <input type="search" value={view.search} placeholder="ID, title or block" onChange={(e) => narrow({ search: e.target.value })} />
          </label>
          <ChipGroup label="Level" options={LEVELS} value={view.level} onChange={(level) => narrow({ level })} />
          <ChipGroup label="Missing" options={MISSING} value={view.missing} onChange={(missing) => narrow({ missing })} />
        </div>
        <Turned searched what="requirements" rows={shown} page={view.page} onPage={(page) => setView({ ...view, page })}>{(part) => (
          <div className="scroll-x" ref={table}>
            <table className="t" aria-label="Requirements of blocks" style={{ minWidth: 760 }}>
              <thead><tr><th scope="col">ID</th><th scope="col">Title</th><th scope="col">Level</th><th scope="col">Owner</th><th scope="col">Allocated to</th><th scope="col">Missing</th></tr></thead>
              <tbody>
                {part.map((r) => {
                  const url = webAddress(r.url ?? '');
                  return (
                    <tr key={r.id} className={r.id === chosen ? 'selected' : undefined}>
                      <th scope="row">
                        <button type="button" className="sig-link mono" data-requirement={r.id} aria-label={`Change who has ${r.id}`} onClick={(e) => open(r.id, e.currentTarget)}>{r.id}</button>
                        {url && <div><a href={url} target="_blank" rel="noopener noreferrer" title={url} aria-label={`Open ${r.id} outside`}>Open outside</a></div>}
                      </th>
                      <td>{r.title}</td>
                      <td>{levelWords(r)}</td>
                      <td>{blocks(r.owners)}{r.owners.length > 1 && <div className="warn">more than one owner</div>}</td>
                      <td>{blocks(r.allocated)}</td>
                      <td>{missingWords(r)}</td>
                    </tr>
                  );
                })}
                {shown.length === 0 && (
                  <tr><td colSpan={6} className="muted">
                    {!rows.length ? 'No block has a requirement, and none was read from a file.' : !against.assessed && view.missing !== 'all' ? `What is missing is not assessed: ${against.missing}` : `No requirement matches.${against.assessed && against.unsure ? ` ${against.unsure}` : ''}`}
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}</Turned>
      </Panel>

      <RequirementSettings read={read} />
      <SourceSettings />
    </Page>
  );
}
