import { useId, useRef, useState, type FormEvent } from 'react';
import { folderOfSetting, folderRefusal, setSourceSettings, type Folder } from '../../../../core/blocks/sources';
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

/** Where the hand-written and the generated code are (issue 436). */
export function SourceSettings() {
  const { project, opening } = useProject();
  const { act, said } = useRequirementEdit();
  const { compared } = useBlockFiles();
  const uid = useId();
  const boxes = useRef<Partial<Record<Folder, HTMLInputElement>>>({});
  const stored: Record<Folder, string> = { sourceRoot: project.blockSettings?.sourceRoot ?? '', generatedFolder: project.blockSettings?.generatedFolder ?? '' };
  // Only the boxes that were typed in, so that Apply leaves what somebody else changed in the other.
  const [form, setForm] = useState<{ of: object; typed: Partial<Record<Folder, string>> }>({ of: opening, typed: {} });
  const typed = form.of === opening ? form.typed : {};
  const now = { ...stored, ...typed };
  const changed = differs(typed, stored);
  const discard = () => setForm({ of: opening, typed: {} });
  // The folder that was named before the last Apply: its files are still there.
  const [before, setBefore] = useState<{ of: object; folder: string }>();
  useUnapplied('source-folders', 'Folders of the code', changed, discard);

  // Of what is typed, what its text says. Of what is saved, what the host found on disk.
  const onDisk: Record<Folder, string | undefined> = { sourceRoot: compared?.sourceWhy, generatedFolder: compared && compared.folder === undefined && stored.generatedFolder ? compared.why : undefined };
  const wrong = (key: Folder) => folderRefusal(key, now[key]) ?? (now[key] === stored[key] ? onDisk[key] : undefined);

  const apply = (e: FormEvent) => {
    e.preventDefault();
    if (!changed) return;
    const news = Object.fromEntries(Object.entries(typed).filter(([k, v]) => v !== stored[k as Folder]));
    // One that is stored already holds nothing else back.
    const refused = BOXES.find(({ key }) => news[key] !== undefined && folderRefusal(key, news[key]));
    if (refused) { boxes.current[refused.key]?.focus(); return; }
    if (!act((p) => setSourceSettings(p, news), 'Applied. The generated files are compared when you save.')) return;
    if (news.generatedFolder !== undefined && stored.generatedFolder && folderOfSetting(news.generatedFolder) !== stored.generatedFolder) setBefore({ of: opening, folder: stored.generatedFolder });
    discard();
  };

  return (
    <Panel title="Folders of the code" note="Both are named from the project folder, with / and .. where needed. Inside the project folder, generated files go only into generated or a folder below it. Each has to be inside its Git repository (without Git, inside the project folder), or inside a folder that is open in this window.">
      <form className="stack" aria-label="Folders of the code" noValidate onSubmit={apply}>
        <Editing>
          {BOXES.map(({ key, label, help, example }) => {
            const why = wrong(key);
            return (
              <div className="field" key={key}>
                <span><label htmlFor={`${uid}-${key}`}>{label}</label></span>
                <input
                  id={`${uid}-${key}`} ref={(el) => { boxes.current[key] = el ?? undefined; }} spellCheck={false} placeholder={example} value={now[key]} onChange={(e) => setForm({ of: opening, typed: { ...typed, [key]: e.target.value } })}
                  style={why ? { borderColor: 'var(--error)' } : undefined} aria-invalid={!!why} aria-describedby={`${why ? `${uid}-${key}-wrong ` : ''}${uid}-${key}-help`}
                />
                {why && <span id={`${uid}-${key}-wrong`} className="error">{why}</span>}
                <span id={`${uid}-${key}-help`}>{help}</span>
              </div>
            );
          })}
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
