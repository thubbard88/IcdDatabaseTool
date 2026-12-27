import { useRef } from 'react';
import type { PortType } from '../../../core/model/types';
import type { InterfaceOutput } from '../../../core/instances/types';
import { list, plural } from '../../../core/routing';
import type { ReadFile } from '../../../core/sheets/files';
import type { Scope } from '../../../core/supplier/compare';
import { inWords } from '../../../core/supplier/held';
import { supplierKinds, type SheetRead, type SupplierKind } from '../../lib/supplier/read';
import { Pick, Text } from '../guided/fields';

/** What a person says of the file before it is compared. */
export interface Choice {
  port: string;
  /** Which sheet of the file, from 0. */
  sheet: number;
  mapped: Record<number, SupplierKind>;
  counts?: 0 | 1;
  document: string; revision: string;
  /** The message that new signals go into, and the payload of a new frame. */
  output: string; bytes: string;
}

/** A button that opens a file, and the name of the one that is open. */
export function FileButton({ label, name, hint, onFile }: { label: string; name?: string; hint?: string; onFile: (f: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="row">
      <button type="button" className="btn" onClick={() => input.current?.click()}>{label}</button>
      <span style={{ overflowWrap: 'anywhere' }}>{name ?? hint}</span>
      <input ref={input} type="file" accept=".xlsx,.csv,.txt" hidden aria-label={label} onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ''; }} />
    </div>
  );
}

export function SheetChoice({ file, read, choice, scope, ports, outputs, before, knows, others, onChoice, onScope, onBefore }: {
  file: ReadFile; read?: SheetRead; choice: Choice; scope?: Scope;
  ports: PortType[];
  /** Messages of the port that new signals can go into. Empty while there are no new ones. */
  outputs: { output: InterfaceOutput; name: string; fresh: boolean }[];
  before?: { name: string; text: string };
  /** Signals of the port whose supplier ID the project keeps. */
  knows: number;
  /** Other sheets of the file with such a table. */
  others: string[];
  onChoice: (x: Partial<Choice>) => void; onScope: (x: Scope | undefined) => void; onBefore: (f: File) => void;
}) {
  const port = ports.find((x) => x.id === choice.port);
  const words = !!port && inWords(port);
  const asks = read?.columns.includes('ask') || read?.rows.some((r) => r.read().doubts.address);
  return (
    <>
      <div className="as-form">
        {file.grids.length > 1 && <Pick field="supplier.sheet" label="Sheet" problems={[]} value={String(choice.sheet)} onChange={(x) => onChoice({ sheet: Number(x), mapped: {}, counts: undefined })}>{file.grids.map((g, i) => <option key={i} value={i}>{g.name}{g.hidden ? ' (hidden in the workbook)' : ''}</option>)}</Pick>}
        <Pick field="supplier.port" label="Port that the sheet is about" problems={[]} value={choice.port} onChange={(x) => onChoice({ port: x, mapped: {}, counts: undefined, output: '' })}>
          {!port && <option value="">Choose a port</option>}
          {ports.map((x) => <option key={x.id} value={x.id}>{x.id}, {x.protocol}</option>)}
        </Pick>
        <Pick field="supplier.scope" label="What the sheet lists" hint="Full: all that the port sends. Partial: some of it, and the rest stays." problems={[]} value={scope ?? ''} onChange={(x) => onScope((x || undefined) as Scope | undefined)}>
          <option value="">Choose</option>
          <option value="full">Full replacement</option>
          <option value="partial">Partial sheet</option>
        </Pick>
        <Text field="supplier.document" label="Document number of the supplier" problems={[]} value={choice.document} onChange={(document) => onChoice({ document })} />
        <Text field="supplier.revision" label="Revision of the document" problems={[]} value={choice.revision} onChange={(revision) => onChoice({ revision })} />
        {outputs.length > 0 && <Pick field="supplier.output" label="Message that new signals go into" problems={[]} value={choice.output} onChange={(output) => onChoice({ output })}>{!outputs.some((o) => o.output.id === choice.output) && <option value="">Choose a message</option>}{outputs.map((o) => <option key={o.output.id} value={o.output.id}>{o.name}</option>)}</Pick>}
        {outputs.some((o) => o.fresh) && !words && <Text field="supplier.bytes" label="Payload of a new frame, in bytes" numeric problems={[]} value={choice.bytes} onChange={(bytes) => onChoice({ bytes })} />}
      </div>
      {others.length > 0 && <p className={scope === 'full' ? 'warn' : 'as-hint'}>Not read: {plural(others.length, 'other sheet')} with such a table, {list(others)}.{scope === 'full' ? ' If signals of this port are there too, choose Partial sheet, and take one sheet after the other.' : ''}</p>}
      {read && read.nameless.length > 0 && <p className="warn">Not compared, as {read.nameless.length === 1 ? 'it has' : 'they have'} no name: {read.nameless.length === 1 ? 'row' : 'rows'} {read.nameless.slice(0, 10).join(', ')}{read.nameless.length > 10 ? ` and ${read.nameless.length - 10} more` : ''}.</p>}
      {read && read.unused.length > 0 && <p className="as-hint">Columns that are not used: {list(read.unused)}. Choose below what they are, if they matter.</p>}
      {file.grids[choice.sheet]?.notes.map((x) => <p key={x} className="as-hint">{x}</p>)}
      {read && (
        <details open={asks || undefined}>
          <summary>Columns, and the workbook before</summary>
          <p className="as-hint">Headings in row {read.headingRow}. {asks && <strong className="warn">Choose what the marked column is.</strong>}</p>
          <div className="as-form as-gap">
            {read.heading.map((heading, i) => (heading ? (
              <Pick key={i} field={`supplier.column.${i}`} label={heading} problems={read.columns[i] === 'ask' ? [{ field: `supplier.column.${i}`, text: 'Number of bits, or position of a bit?' }] : read.columns[i] === 'address' && asks ? [{ field: `supplier.column.${i}`, text: 'Hex or decimal?' }] : []} value={read.columns[i]} onChange={(x) => onChoice({ mapped: { ...choice.mapped, [i]: x as SupplierKind } })}>
                {read.columns[i] === 'ask' && <option value="ask">Choose</option>}
                {supplierKinds(words).map(([k, text]) => <option key={k} value={k}>{text}</option>)}
              </Pick>
            ) : null))}
            {read.from !== undefined && <Pick field="supplier.counts" label="Bits in the sheet count from" problems={[]} value={String(read.from)} onChange={(x) => onChoice({ counts: Number(x) as 0 | 1 })}><option value="0">0</option><option value="1">1</option></Pick>}
          </div>
          {read.columns.includes('supplierId') && (
            <div className="stack as-gap">
              <p>{knows ? `The project knows the supplier’s ID of ${plural(knows, 'signal')} from an earlier import. A row with such an ID and another name is proposed as that signal, and you say yes or no.` : 'The project does not know the supplier’s IDs for this port yet. With the workbook before, a signal is found by its ID even if its name and its place are others.'}</p>
              <FileButton label="Choose the workbook before" name={before?.name} hint="Not needed" onFile={onBefore} />
              {before && <p role="status">{before.text}</p>}
            </div>
          )}
        </details>
      )}
    </>
  );
}
