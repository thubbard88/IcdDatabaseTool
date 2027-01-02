import type { SoftwareBlock } from '../../../../core/model/types';
import { filesSign, generatedWords, NOT_GENERATED, notCompared, OLD_CASES, OLD_FILES, OLDER, OLDER_HINT, unusedCases } from '../../../lib/blockSigns';
import { Go } from '../../../lib/router';
import { askBlocks, useBlockFiles } from '../../../model/blockFiles';
import { useProject } from '../../../model/store';

/** The files of one block, in its properties: how they stand, and the button that opens the hand-written one (issue 436). */
export function BlockSource({ block }: { block: SoftwareBlock }) {
  const { project, dirty } = useProject();
  const { session, compared, again, said, about } = useBlockFiles();
  const never = notCompared(compared);
  const words = never === undefined ? generatedWords(project, compared!, block.id) : undefined;
  return (
    <>
      <h3>Files</h3>
      <p className={words ? 'warn' : 'secondary'}>
        Generated files: {never !== undefined ? `not compared. ${never}`
          : again ? 'being compared again, as the project was saved.'
            : words?.startsWith(NOT_GENERATED) ? `not generated. Generated code says why.${words.includes(OLD_FILES) ? ' Its old files are still on the disk. Write the generated files to remove those that nobody changed.' : ''}`
              : words === OLD_CASES ? `as generated from the saved project, with ${OLD_CASES}.`
                : words ? `${words}. Write the generated files to bring them up to date.` : 'as generated from the saved project.'}
        {never === undefined && dirty && ' Changes that are not saved are not compared.'}
      </p>
      {never === undefined && unusedCases(compared!, block.id).map((d) => <p key={d.path} className="warn"><span className="mono">{d.path}</span>: no longer used. {d.why}</p>)}
      {compared?.older.includes(block.id) && <p className="warn">{OLDER}. {OLDER_HINT}</p>}
      <p className="row">
        {block.kind === 'code' && block.source?.path && session !== undefined && (
          <button type="button" className="btn" onClick={() => askBlocks({ ask: 'open', block: block.id })}>Open source</button>
        )}
        <Go to="code" target={{ show: 'blocks', block: block.id }}>Generated code</Go>
      </p>
      {block.kind === 'code' && !block.source?.path && <p className="secondary">No source file is set, so there is none to open.</p>}
      <p role="status" className={said?.bad ? 'warn' : 'secondary'}>{about === block.id ? said?.text : undefined}</p>
    </>
  );
}

/** The words on a block about its files, beside the name of the block that is open. */
export function FilesSign({ blockId }: { blockId: string }) {
  const { project } = useProject();
  const files = useBlockFiles();
  const words = filesSign(project, files, blockId);
  return words ? <span className="warn">Files: {words}</span> : null;
}
