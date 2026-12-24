import { useState } from 'react';
import { nameRows, type NameChange, type Plan } from '../../lib/combine';
import { toCsv } from '../../lib/csv';
import { pagesOf } from '../../lib/pages';
import { plural } from '../../lib/routing';
import { saveFile } from '../../lib/saveFile';
import { Paged } from '../Paged';
import { Panel } from '../ui';

export function NamesStep({ plan: { names } }: { plan: Plan }) {
  const [page, setPage] = useState(0);
  if (!names.length) return <Panel title="No name changes"><p>Every message and every name in generated code stays as it is.</p></Panel>;
  const pages = pagesOf([names.length]);
  const now = Math.min(page, pages.length - 1);
  return (
    <Panel title="Names that change" note={plural(names.length, 'name')} actions={<button type="button" className="btn" onClick={() => saveFile('changed-names.csv', toCsv(nameRows(names)))}>Export CSV</button>}>
      <p style={{ fontSize: 13 }}>Messages that share a definition have one name. Where that changes a name, the names in code end in the LRU, so that they stay apart. Structs, constants and functions are named after them, so software that uses the old names has to be changed. IDs do not change.</p>
      <div className="as-gap"><Paged what="names" pages={pages} page={now} onPage={setPage}><Names names={pages[now].flatMap((s) => names.slice(s.from, s.to))} /></Paged></div>
    </Panel>
  );
}

function Names({ names }: { names: NameChange[] }) {
  return (
    <div className="scroll-x">
      <table className="t" aria-label="Names that change" style={{ minWidth: 640 }}>
        <thead><tr><th scope="col">LRU</th><th scope="col">Where</th><th scope="col">Now</th><th scope="col">Afterwards</th></tr></thead>
        <tbody>{names.map((n) => <tr key={n.record + n.where}><th scope="row">{n.lru}</th><td>{n.where}{n.bus ? `, ${n.bus}` : ''}<div className="mono muted">{n.record}</div></td><td className="mono" style={{ overflowWrap: 'anywhere' }}>{n.before}</td><td className="mono" style={{ overflowWrap: 'anywhere' }}>{n.after}</td></tr>)}</tbody>
      </table>
    </div>
  );
}
