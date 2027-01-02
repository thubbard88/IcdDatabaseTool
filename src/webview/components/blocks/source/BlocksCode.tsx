import { useMemo, useRef, useState } from 'react';
import { blockById, blockPath, blocksOf } from '../../../../core/blocks/find';
import { blockFiles, toRunFor, type BlockFiles as Made } from '../../../../core/blocks/generate/files';
import type { Project } from '../../../../core/model/types';
import { once } from '../../../../core/once';
import type { Target } from '../../../../core/places';
import { Go } from '../../../lib/router';
import { askBlocks, useBlockFiles } from '../../../model/blockFiles';
import { useProject } from '../../../model/store';
import { useReadOnly } from '../../readOnly/Editing';
import { useArrival } from '../../useArrival';
import { Panel, PickOne } from '../../ui';
import './source.css';

/** So many names are listed. The rest are counted. */
const NAMED = 20;

/** As `blocks generate` would write the working copy. Made once for each version of the project. */
const madeOf = once((p: Project): Made => blockFiles(p, { source: `working copy on baseline ${p.baseline || 'none'}` }));

function Names({ label, names }: { label: string; names: string[] }) {
  return (
    <>
      <ul aria-label={label}>{names.slice(0, NAMED).map((x) => <li key={x} className="mono">{x}</li>)}</ul>
      {names.length > NAMED && <p className="secondary">And {names.length - NAMED} more.</p>}
    </>
  );
}

/** How the files on disk stand, and the buttons about them. */
function OnDisk() {
  const readOnly = useReadOnly();
  const { dirty: unsaved } = useProject();
  const { session, compared, again, said, about } = useBlockFiles();
  if (session === undefined) return <p className="secondary">Not compared: there are no files here. Open the project in the editor.</p>;
  const differences = compared?.differences ?? [];
  const toRun = toRunFor(differences);
  const unused = differences.length - toRun.length;
  const written = about === 'write' ? said : undefined;
  // Only a place that the host asked about, and never the one of a comparison: the setting can lead elsewhere by now.
  const answer = useRef<HTMLDivElement>(null);
  // The button goes once it was pressed, so the focus waits where the answer comes. What that asks is next with Tab.
  const write = (agreed = written?.ask ?? [], place = written?.place) => { askBlocks({ ask: 'write', agreed, ...(place !== undefined && { place }) }); answer.current?.focus(); };
  return (
    <>
      {!compared ? <p className="secondary">Nothing was compared yet.</p>
        : compared.folder === undefined ? <p className="callout warn">Not compared. {compared.why}</p>
          : (
            <>
              <p className="secondary">Compared with <span className="mono">{compared.place}</span>. {compared.why}</p>
              <p className={toRun.length ? 'warn' : undefined}>
                {again ? 'The project was saved, and is being compared again.' : toRun.length ? `${toRun.length} ${toRun.length === 1 ? 'file is not as it' : 'files are not as they'} would be written from the saved project.`
                  : 'All generated files are as they would be written from the saved project.'}
              </p>
              {unused > 0 && <p className="warn">{unused === 1 ? 'One file of cases is used by no test any more, so it is not run. It is' : `${unused} files of cases are used by no test any more, so they are not run. They are`} left for you to move or remove.</p>}
              <Names label="Files that differ" names={differences.map((d) => (d.why ? `${d.state}: ${d.path}. ${d.why}` : `${d.state}: ${d.path}${d.byHand ? ', changed by hand' : ''}`))} />
              {compared.foreign.length > 0 && <p className="callout warn">In the way, and not made by ICD Workbench: {compared.foreign.slice(0, NAMED).join(', ')}. Nothing is written while one is there.</p>}
              {compared.left.length > 0 && <p className="callout warn">Another run is writing now, or one was stopped and left these files: {compared.left.slice(0, NAMED).join(', ')}. One can hold the old text of a file that you changed. Look at them, and when no run is at work, remove them.</p>}
            </>
          )}
      {compared?.folder !== undefined && compared.notRun.length > 0 && (
        <>
          <p className="warn">{compared.notRun.length === 1 ? 'The test of one block runs' : `The tests of ${compared.notRun.length} blocks run`} nothing yet. So {compared.notRun.length === 1 ? 'it is' : 'they are'} not tested.</p>
          <Names label="Blocks that are not tested" names={compared.notRun.map((x) => x.reason)} />
        </>
      )}
      {unsaved && <p className="callout warn">Changes that are not saved are not compared. The files are written from the saved project, so save first.</p>}
      <p className="row">
        <button type="button" className="btn" onClick={() => askBlocks({ ask: 'compare' })}>Compare again</button>
        {!readOnly && compared?.folder !== undefined && toRun.length > 0 && (
          // The first time into a folder, the host answers with its whole path and writes nothing.
          <button type="button" className="btn primary" aria-disabled={unsaved} title={unsaved ? 'Save first.' : undefined} onClick={() => { if (!unsaved) write([]); }}>Write generated files</button>
        )}
      </p>
      <div role="status" ref={answer} tabIndex={-1}>{written && <p className={written.bad || written.ask || written.place ? 'callout warn' : 'secondary'}>{written.text}</p>}</div>
      {!readOnly && written?.ask && (
        <>
          <Names label="Files that were changed by hand" names={written.ask.map((x) => x.path)} />
          <p><button type="button" className="btn" onClick={() => write()}>Write over these changes</button></p>
        </>
      )}
      {!readOnly && written?.place && <p><button type="button" className="btn primary" onClick={() => write()}>Write into this folder</button></p>}
    </>
  );
}

/** The generated text of one block, with the code that calls it. Read only. */
function Texts({ made, asked }: { made: Made; asked?: string }) {
  const { project } = useProject();
  const blocks = useMemo(() => blocksOf(project).map((b) => ({ id: b.id, path: blockPath(project, b.id).join('/') || b.name })).sort((a, b) => a.path.localeCompare(b.path)), [project]);
  const [pick, setPick] = useState({ asked, id: asked });
  const wanted = pick.asked === asked ? pick.id : asked;
  const chosen = wanted !== undefined && blockById(project, wanted) ? wanted : blocks[0]?.id;
  const [file, setFile] = useState('');
  const files = useMemo(() => {
    const of = (id: string | undefined) => {
      const path = id === undefined ? [] : blockPath(project, id);
      const base = ['icd_blocks', ...path].join('/');
      return path.length ? made.files.filter((f) => f.path === `${base}.hpp` || f.path === `${base}.cpp` || f.path === `${base}/calls.hpp`) : [];
    };
    // The block itself and its test, then the code of its parent, which calls it, then how it is built.
    const test = `icd_blocks_test/${chosen === undefined ? '' : blockPath(project, chosen).join('/')}_test.`;
    return [...of(chosen), ...made.files.filter((f) => f.path.startsWith(test)), ...of(chosen === undefined ? undefined : blockById(project, chosen)?.parent), ...made.files.filter((f) => f.path === 'BUILD.bazel')];
  }, [project, made, chosen]);
  const shown = files.find((f) => f.path === file) ?? files[0];
  const why = made.leftOut.find((x) => x.block === chosen)?.reason;
  return (
    <>
      <label className="field blocks-code-pick">
        <span>Block</span>
        <select value={chosen} onChange={(e) => setPick({ asked, id: e.target.value })}>
          {blocks.map((b) => <option key={b.id} value={b.id}>{b.path}</option>)}
        </select>
      </label>
      {chosen !== undefined && <p><Go to="blocks" target={{ item: chosen }}>Show on Blocks</Go></p>}
      {why && <p className="callout warn">{why}</p>}
      {shown && (
        <>
          <PickOne label="Generated file" options={files.map((f) => f.path)} value={shown.path} onChange={setFile} />
          <pre tabIndex={0} aria-label="Generated code" className="blocks-code-text">{shown.text}</pre>
        </>
      )}
    </>
  );
}

/** The part "Blocks" of the Code screen (issue 436). */
export function BlocksCode({ target }: { target?: Target }) {
  const { project } = useProject();
  const arrival = useArrival<HTMLDivElement>(target, target?.show === 'blocks');
  const made = useMemo(() => madeOf(project), [project]);
  return (
    <div ref={arrival} tabIndex={-1} className="blocks-code">
      <Panel title="Blocks" note="The C++ of the software blocks. It is read only here.">
        <OnDisk />
        <p><Go to="requirements" target={{ tab: 'blocks' }}>Folders of the code</Go></p>
        {!made.tests && made.files.length > 0 && <p className="warn">No block is tested: the settings of the project leave the test programs out.</p>}
        {made.leftOut.length > 0 && (
          <div className="callout warn" role="group" aria-label="Left out">
            Left out:
            <ul>{made.leftOut.slice(0, NAMED).map((x) => <li key={x.block}>{x.reason}</li>)}</ul>
            {made.leftOut.length > NAMED && <p>And {made.leftOut.length - NAMED} more. Checks names each.</p>}
          </div>
        )}
        <Texts made={made} asked={target?.block} />
      </Panel>
    </div>
  );
}
