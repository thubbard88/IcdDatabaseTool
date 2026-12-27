import { useState, type ReactNode } from 'react';
import { conventionText, payloadText, undescribedBits } from '../../../core/fieldDetails';
import { frameAddress, frameLabel } from '../../../core/frames';
import type { FrameItem } from '../../lib/frameSelection';
import { HINTS } from '../../lib/hints';
import { usage } from '../../../core/layout';
import { addressWords } from '../../../core/protocols';
import { busByName, plural } from '../../../core/routing';
import { useProject } from '../../model/store';
import type { Frame, Layout, Message, Realization } from '../../../core/model/types';
import { Hint } from '../Hint';
import { calledWithSource } from '../../../core/sources';
import { FieldTable } from './FieldTable';
import { PayloadMap } from './PayloadMap';
import './frame.css';

/** What frame this is and how its bits are counted, above the map. */
export function FrameHeader({ message, realization: r, frame: f }: { message: Message; realization: Realization; frame: Frame }) {
  const { project: p } = useProject();
  const bus = busByName(p, r.bus);
  const id = addressWords(bus);
  const facts: [string, string | undefined][] = [
    ['Message', calledWithSource(p, message)],
    ['Bus', r.bus],
    [id.title, id.isName ? frameLabel(bus, f) : frameAddress(bus, f)],
    ['Rate', `${f.rateHz} Hz`],
    ['Payload', payloadText(p, r.bus, f)],
    ['Encoding', conventionText(bus, f.layout)],
  ];
  return (
    <dl className="frame-head" aria-label="Frame" tabIndex={-1}>
      {facts.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v ?? <span className="warn">Unknown</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Map, inspector and table around one selection, which the caller holds. */
export function FrameView({ frame, items, selected, onSelect, inspector, note, mapLabel = 'Payload map', fieldsLabel = 'Fields' }: {
  frame: Frame; items: FrameItem[]; selected?: string; onSelect: (x: FrameItem) => void;
  inspector: ReactNode; note?: string; mapLabel?: string; fieldsLabel?: string;
}) {
  const layout = frame.layout;
  return (
    <div className="frame">
      <div className="frame-grid">
        <div className="frame-graphic">
          {layout ? <Graphic {...{ frame, layout, items, selected, onSelect, note, mapLabel }} /> : <p className="muted">No bit layout defined for this frame yet.</p>}
        </div>
        {(layout || items.length > 0) && inspector}
        {items.length > 0 && <FieldTable layout={layout} items={items} selected={selected} onSelect={onSelect} label={fieldsLabel} />}
      </div>
    </div>
  );
}

function Graphic({ frame, layout, items, selected, onSelect, note, mapLabel }: {
  frame: Frame; layout: Layout; items: FrameItem[]; selected?: string; onSelect: (x: FrameItem) => void; note?: string; mapLabel: string;
}) {
  // How the bits are drawn, not how they are sent: kept here, never in the project.
  const [flipped, setFlipped] = useState<boolean>();
  const reversed = layout.unit === 'bit' ? flipped ?? layout.reversed : layout.reversed;
  const use = usage(layout);
  const beyond = undescribedBits(frame);
  return (
    <>
      <div className="frame-bar">
        <h3>{mapLabel}</h3>
        {layout.unit === 'bit' ? (
          <div className="with-hint">
            <div className="chips" role="group" aria-label="Bit display order">
              <button type="button" className="chip" aria-pressed={!reversed} onClick={() => setFlipped(false)}>LSB first</button>
              <button type="button" className="chip" aria-pressed={reversed} onClick={() => setFlipped(true)}>MSB first</button>
            </div>
            <Hint of={HINTS.bitOrder} />
          </div>
        ) : <span className="muted">Drawn in whole bytes</span>}
      </div>
      <PayloadMap layout={layout} items={items} selected={selected} onSelect={onSelect} reversed={reversed} label={mapLabel} />
      <p className="frame-usage">
        <strong>{use.assigned} of {plural(layout.total, layout.unit)} assigned · {use.spare} spare</strong>
        {use.overlap > 0 && <span className="error">{plural(use.overlap, layout.unit)} overlapping</span>}
        {use.outside > 0 && <span className="error">{plural(use.outside, layout.unit)} outside the frame</span>}
        {beyond > 0 && <span className="warn">{plural(beyond, 'payload bit')} not covered by this layout</span>}
      </p>
      <ul className="frame-legend" aria-label="Key">
        <li><span aria-hidden="true" className="frame-swatch signal" /> Signal</li>
        <li><span aria-hidden="true" className="frame-swatch protocol" /> Protocol field (dotted)</li>
        <li><span aria-hidden="true" className="frame-swatch spare" /> Spare (hatched)</li>
        {use.overlap > 0 && <li><span aria-hidden="true" className="frame-swatch overlap" /> Overlap (crossed)</li>}
      </ul>
      <p className="muted">{[layout.tickNote, note].filter(Boolean).join(' ')}</p>
    </>
  );
}
