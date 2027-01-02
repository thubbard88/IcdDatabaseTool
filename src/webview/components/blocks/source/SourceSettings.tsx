import { useId, useRef, useState, type FormEvent } from 'react';
import { folderOfSetting, folderRefusal, setSourceSettings, visibilityRefusal, type Folder } from '../../../../core/blocks/sources';
import { useBlockFiles } from '../../../model/blockFiles';
import { useProject } from '../../../model/store';
import { Editing } from '../../readOnly/Editing';
import { differs, useUnapplied } from '../../Unapplied';
import { Panel } from '../../ui';
import { useRequirementEdit } from '../requirements/useRequirementEdit';

const BOXES: { key: Folder; label: string; help: string; example: string }[] = [
  { key: 'sourceRoot', label: 'Source folder', help: 'The source files of the blocks are named from this folder, such as the one with MODULE.bazel. Empty: the project folder.', example: '../src' },
  { key: 'generatedFolder', label: 'Folder for generated files', help: 'A folder for nothing but the generated files. Empty: they are not compared.', example: '../generated' },
];

/** As the form has them: a label on each line, and "no" where no test programs are written. */
type Fields = Record<Folder | 'visibility' | 'tests', string>;
const labelsOf = (text: string): string[] => text.split('\n').map((x) => x.trim()).filter(Boolean);

/** Where the hand-written and the generated code are (issue 436), and how the generated code is built. */
export function SourceSettings() {
  const { project, opening } = useProject();
  const { act, said } = useRequirementEdit();
  const { compared } = useBlockFiles();
  const uid = useId();
  const boxes = useRef<Partial<Record<Folder, HTMLInputElement>>>({});
  const labels = useRef<HTMLTextAreaElement>(null);
  const s = project.blockSettings;
  const stored: Fields = { sourceRoot: s?.sourceRoot ?? '', generatedFolder: s?.generatedFolder ?? '', visibility: (s?.bazelVisibility ?? []).join('\n'), tests: s?.tests === false ? 'no' : 'yes' };
  // Only the boxes that were typed in, so that Apply leaves what somebody else changed in the other.
  const [form, setForm] = useState<{ of: object; typed: Partial<Fields> }>({ of: opening, typed: {} });
  const typed = form.of === opening ? form.typed : {};
  const now: Fields = { ...stored, ...typed };
  const type = (key: keyof Fields, value: string) => setForm({ of: opening, typed: { ...typed, [key]: value } });
  const changed = differs(typed, stored);
  const discard = () => setForm({ of: opening, typed: {} });
  // The folder that was named before the last Apply: its files are still there.
  const [before, setBefore] = useState<{ of: object; folder: string }>();
  useUnapplied('source-folders', 'Folders of the code', changed, discard);

  // Of what is typed, what its text says. Of what is saved, what the host found on disk.
  const onDisk: Record<Folder, string | undefined> = { sourceRoot: compared?.sourceWhy, generatedFolder: compared && compared.folder === undefined && stored.generatedFolder ? compared.why : undefined };
  const wrong = (key: Folder) => folderRefusal(key, now[key]) ?? (now[key] === stored[key] ? onDisk[key] : undefined);

  const wrongLabels = visibilityRefusal(labelsOf(now.visibility));

  const apply = (e: FormEvent) => {
    e.preventDefault();
    if (!changed) return;
    const news: Partial<Fields> = Object.fromEntries(Object.entries(typed).filter(([k, v]) => v !== stored[k as keyof Fields]));
    // One that is stored already holds nothing else back.
    const refused = BOXES.find(({ key }) => news[key] !== undefined && folderRefusal(key, news[key] ?? ''));
    if (refused) { boxes.current[refused.key]?.focus(); return; }
    if (news.visibility !== undefined && wrongLabels) { labels.current?.focus(); return; }
    const { visibility, tests, ...folders } = news;
    const change = { ...folders, ...(visibility !== undefined && { visibility: labelsOf(visibility) }), ...(tests !== undefined && { tests: tests === 'yes' }) };
    if (!act((p) => setSourceSettings(p, change), 'Applied. The generated files are compared when you save.')) return;
    if (news.generatedFolder !== undefined && stored.generatedFolder && folderOfSetting(news.generatedFolder) !== stored.generatedFolder) setBefore({ of: opening, folder: stored.generatedFolder });
    discard();
  };

  return (
    <Panel title="Folders of the code" note="Both folders are named from the project folder, with / and .. where needed. Inside the project folder, generated files go only into generated or a folder below it. Each has to be inside its Git repository (without Git, inside the project folder), or inside a folder that is open in this window.">
      <form className="stack" aria-label="Folders of the code" noValidate onSubmit={apply}>
        <Editing>
          {BOXES.map(({ key, label, help, example }) => {
            const why = wrong(key);
            return (
              <div className="field" key={key}>
                <span><label htmlFor={`${uid}-${key}`}>{label}</label></span>
                <input
                  id={`${uid}-${key}`} ref={(el) => { boxes.current[key] = el ?? undefined; }} spellCheck={false} placeholder={example} value={now[key]} onChange={(e) => type(key, e.target.value)}
                  style={why ? { borderColor: 'var(--error)' } : undefined} aria-invalid={!!why} aria-describedby={`${why ? `${uid}-${key}-wrong ` : ''}${uid}-${key}-help`}
                />
                {why && <span id={`${uid}-${key}-wrong`} className="error">{why}</span>}
                <span id={`${uid}-${key}-help`}>{help}</span>
              </div>
            );
          })}
          <div className="field">
            <span><label htmlFor={`${uid}-visibility`}>Who may use the libraries, one label on each line</label></span>
            <textarea
              id={`${uid}-visibility`} ref={labels} rows={2} spellCheck={false} placeholder="//src/app:__subpackages__" value={now.visibility} onChange={(e) => type('visibility', e.target.value)}
              style={wrongLabels ? { borderColor: 'var(--error)' } : undefined} aria-invalid={!!wrongLabels} aria-describedby={`${wrongLabels ? `${uid}-visibility-wrong ` : ''}${uid}-visibility-help`}
            />
            {wrongLabels && <span id={`${uid}-visibility-wrong`} className="error">{wrongLabels}</span>}
            <span id={`${uid}-visibility-help`}>The visibility in BUILD.bazel. Empty: everybody.</span>
          </div>
          <label className="check-row">
            <input type="checkbox" checked={now.tests === 'yes'} onChange={(e) => type('tests', e.target.checked ? 'yes' : 'no')} />
            Write the test programs of the blocks
          </label>
          {now.tests === 'no' && <p className="secondary">Then no block is tested. Files that you wrote for the tests stay as they are.</p>}
          <div className="row">
            <button type="submit" className="btn primary" aria-disabled={!changed} title={changed ? undefined : 'Nothing is changed.'}>Apply</button>
            {changed && <button type="button" className="btn" onClick={discard}>Discard</button>}
          </div>
        </Editing>
      </form>
      {said}
      {before?.of === opening && before.folder !== stored.generatedFolder && <p className="callout warn" role="status">Files that were generated into {before.folder} stay there. Remove that folder yourself.</p>}
    </Panel>
  );
}
