import { useState } from 'react';
import { filesOf, type SheetDraft } from '../../lib/sheets/draft';
import { bringRows, columnGoes, labelSheetsOf, readHere, sendingPorts, type LabelSheet } from '../../lib/sheets/labelSheet';
import { sheetGuide } from '../../lib/sheets/session';
import { bringFile } from '../../lib/supplier/bring';
import type { ReadFile } from '../../../core/sheets/files';
import { list, plural } from '../../../core/routing';
import { navigate } from '../../lib/router';
import { useInstances } from '../../model/instances';
import { Pick } from '../guided/fields';
import { Editing } from '../readOnly/Editing';
import { Panel } from '../ui';

/** The button of the import itself, beside such a table. */
export const WITHOUT_WORDS = 'Continue without the words';

/** Said at the first step: a supplier's table of labels is taken whole by Paste rows, and only in part by this import. */
export function LabelSheets({ draft }: { draft: SheetDraft }) {
  const files = filesOf(draft);
  return files ? <>{labelSheetsOf(files).map((x) => <OneTable key={x.from} sheet={x} draft={draft} files={files} from={x.from} />)}</> : null;
}

function OneTable({ sheet, draft, files, from }: { sheet: LabelSheet & { from: string }; draft: SheetDraft; files: ReadFile[]; from: string }) {
  const { design } = useInstances();
  const all = sendingPorts(design).filter((x) => x.port.direction !== 'Receive');
  const free = all.filter((x) => !x.released);
  // With one port there is nothing to choose, and the button names it.
  const [picked, setPicked] = useState(free.length === 1 ? free[0].key : all.length === 1 ? all[0].key : '');
  const to = all.find((x) => x.key === picked);
  const go = () => {
    if (!to || to.released) return;
    bringRows(to.type.id, to.port.id, sheet.text);
    sheetGuide.end();
    navigate('descriptions', undefined, to.target);
  };
  const [at, grid] = from.split('/').map(Number);
  const compare = () => {
    if (!to?.target.interface || !files[at]) return;
    bringFile({ interface: to.target.interface, port: to.port.id, file: files[at], sheet: grid });
    sheetGuide.end();
    navigate('descriptions', undefined, { ...to.target, tab: 'revisions' });
  };
  const describe = () => { sheetGuide.end(); navigate('descriptions', undefined, { show: 'new' }); };
  const here = readHere(sheet, draft.uses);
  return (
    <Panel title={`${sheet.place}: a table of ARINC 429 labels`} note={`${plural(sheet.labels, 'label')}, headings in row ${sheet.heading}`}>
      <p><strong>Take it with Paste rows, on the description of the unit that sends it.</strong> There all rows come in at once, and you see each one before it is saved.</p>
      <div className="scroll-x as-gap">
        <table className="t" aria-label={`Where the columns of ${sheet.place} go`}>
          <thead><tr><th scope="col">Column</th><th scope="col">Goes to</th></tr></thead>
          <tbody>{sheet.columns.map((c, i) => { const { to: goes, left } = columnGoes(c); return <tr key={i}><th scope="row">{c.heading}</th><td className={left ? 'warn' : undefined}>{goes}</td></tr>; })}</tbody>
        </table>
      </div>
      {all.length > 0 ? (
        <Editing><div className="as-form as-gap">
          <Pick field={`labels.${from}`} label="Port that sends these labels" value={picked} problems={[]} onChange={setPicked}>
            <option value="">Choose a port</option>
            {all.map((x) => <option key={x.key} value={x.key}>{x.label}{x.released ? ' (released)' : ''}</option>)}
          </Pick>
          <div className="row">
            {!to?.released && <button type="button" className="btn primary" disabled={!to} onClick={go}>Open in Paste rows</button>}
            {to?.compares && <button type="button" className={to.released ? 'btn primary' : 'btn'} onClick={compare}>Compare with the description</button>}
          </div>
          {to?.released && <p className="as-hint wide">{to.compares ? 'It is released, so it stays as it is. You see what this sheet changes, and make a draft revision from it.' : 'It is released and sends nothing through this port yet. Make a new revision first, under Revisions of the description.'}</p>}
        </div></Editing>
      ) : (
        <div className="row as-gap"><span>No description has a port that sends ARINC 429 words yet. Add the part and its port, then choose this file again.</span>
          <Editing><button type="button" className="btn primary" onClick={describe}>Add a description</button></Editing></div>
      )}
      <p className="as-hint as-gap">{here.as.length ? `${WITHOUT_WORDS}, below, reads ${list(here.as)}. It makes no words, and leaves out ${list(here.left)}.` : `${WITHOUT_WORDS}, below, reads nothing of it until you choose what it is.`}</p>
    </Panel>
  );
}
