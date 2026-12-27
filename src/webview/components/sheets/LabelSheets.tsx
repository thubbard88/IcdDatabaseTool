import { useState } from 'react';
import { filesOf, type SheetDraft } from '../../lib/sheets/draft';
import { bringRows, columnGoes, labelSheetsOf, sendingPorts, type LabelSheet } from '../../lib/sheets/labelSheet';
import { sheetOf } from '../../lib/sheets/columns';
import { sheetGuide } from '../../lib/sheets/session';
import { list, plural } from '../../lib/routing';
import { navigate } from '../../lib/router';
import { useInstances } from '../../model/instances';
import { Pick } from '../guided/fields';
import { Editing } from '../readOnly/Editing';
import { Panel } from '../ui';

/** Said at the first step: a supplier's table of labels is taken whole by Paste rows, and only in part by this import. */
export function LabelSheets({ draft }: { draft: SheetDraft }) {
  const files = filesOf(draft);
  return files ? <>{labelSheetsOf(files).map((x) => <OneTable key={x.from} sheet={x} draft={draft} from={x.from} />)}</> : null;
}

function OneTable({ sheet, draft, from }: { sheet: LabelSheet; draft: SheetDraft; from: string }) {
  const { design } = useInstances();
  const all = sendingPorts(design).filter((x) => x.port.direction !== 'Receive');
  const free = all.filter((x) => !x.released);
  // With one port there is nothing to choose, and the button names it.
  const [picked, setPicked] = useState(free.length === 1 ? free[0].key : '');
  const to = free.find((x) => x.key === picked);
  const go = () => {
    if (!to) return;
    bringRows(to.type.id, to.port.id, sheet.text);
    sheetGuide.end();
    navigate('descriptions', undefined, to.target);
  };
  const describe = () => { sheetGuide.end(); navigate('descriptions', undefined, { show: 'new' }); };
  const here = draft.uses.filter((u) => u.from === from && u.to).map((u) => `${plural(Object.keys(u.columns).length, 'column')} as ${sheetOf(u.to as never).name}`);
  return (
    <Panel title={`${sheet.place}: a table of ARINC 429 labels`} note={`${plural(sheet.labels, 'label')}, headings in row ${sheet.heading}`}>
      <p><strong>Take it with Paste rows, on the description of the unit that sends it.</strong> There all rows come in at once, and you see each one before it is saved.</p>
      <div className="scroll-x as-gap">
        <table className="t" aria-label={`Where the columns of ${sheet.place} go`}>
          <thead><tr><th scope="col">Column</th><th scope="col">Goes to</th></tr></thead>
          <tbody>{sheet.columns.map((c, i) => { const { to: goes, left } = columnGoes(c); return <tr key={i}><th scope="row">{c.heading}</th><td className={left ? 'warn' : undefined}>{goes}</td></tr>; })}</tbody>
        </table>
      </div>
      {free.length > 0 ? (
        <Editing><div className="as-form as-gap">
          <Pick field={`labels.${from}`} label="Port that sends these labels" value={picked} problems={[]} onChange={setPicked}>
            <option value="">Choose a port</option>
            {all.map((x) => <option key={x.key} value={x.key} disabled={x.released}>{x.label}{x.released ? ' (released: make a new revision first)' : ''}</option>)}
          </Pick>
          <div className="row"><button type="button" className="btn primary" disabled={!to} onClick={go}>Open in Paste rows</button></div>
        </div></Editing>
      ) : (
        <div className="row as-gap"><span>{all.length ? `${list(all.map((x) => x.label))}: released, so nothing can be added. Make a new revision first, under Revisions of the description.` : 'No description has a port that sends ARINC 429 words yet. Add the part and its port, then choose this file again.'}</span>
          <Editing><button type="button" className="btn" onClick={describe}>{all.length ? 'Open the descriptions' : 'Add a description'}</button></Editing></div>
      )}
      <p className="as-hint as-gap">{here.length ? `If you continue here instead, this import reads ${list(here)}, and asks about the others. It makes no words.` : 'If you continue here instead, nothing of it is read until you choose what it is.'}</p>
    </Panel>
  );
}
