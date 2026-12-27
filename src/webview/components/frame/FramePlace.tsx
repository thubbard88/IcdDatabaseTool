import { useState } from 'react';
import { conventionText } from '../../../core/fieldDetails';
import { fieldKey, fieldSignals, frameItems, isPlaced } from '../../lib/frameSelection';
import { countedAs, layoutRows, position, rowsAround } from '../../../core/layout';
import { Go } from '../../lib/router';
import { plural } from '../../../core/routing';
import { shade } from '../../lib/shade';
import type { Bus, Frame, Layout, LayoutField, Message, Realization } from '../../../core/model/types';
import { PayloadMap } from './PayloadMap';
import './frame.css';

/** More rows than this are cut down to those around the field. */
const ROWS_SHOWN = 16;
/** A longer list of fields starts closed. */
const FIELDS_SHOWN = 12;

/**
 * Where one signal is in its frame, to read and not to edit: the payload map of
 * the Messages screen with the same numbers, and the same places as a list,
 * which is what a screen reader gets.
 */
export function FramePlace({ bus, message, realization, frame, layout, field, signalId, signalName }: {
  bus: Bus; message: Message; realization: Realization; frame: Frame; layout: Layout; field: LayoutField; signalId: string; signalName: string;
}) {
  const [all, setAll] = useState(false);
  const items = frameItems(layout);
  const rows = layoutRows(layout);
  const total = rows.length;
  /** Fields the drawing has room to name only by their tag. */
  const short = new Set(rows.flatMap((r) => r.segments.filter((x) => x.kind === 'field' && x.label === x.field!.tag && x.label !== x.field!.name).map((x) => x.field)));
  const long = total > ROWS_SHOWN;
  const places = items.filter(isPlaced);
  const counted = countedAs(layout, field);
  return (
    <div className="frame frame-place">
      <PayloadMap
        layout={layout} items={items} selected={fieldKey(layout, field)} reversed={layout.reversed} rows={long && !all ? rowsAround(layout, field) : undefined}
        label={`Drawing of the frame with ${signalName} marked. The fields are listed below it.`}
      />
      <p className="secondary">{[counted, conventionText(bus, layout)].filter(Boolean).join('. ')}.</p>
      <div className="row">
        {long && <button type="button" className="btn" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show only the rows around it' : `Show all ${total} rows`}</button>}
        <Go to="messages" param={message.id} target={{ realization: realization.id, frame: frame.id, field: fieldKey(layout, field).split('@')[0], signal: signalId }}>Open this frame in Messages</Go>
      </div>
      <details open={places.length <= FIELDS_SHOWN}>
        <summary>What is in this frame: {plural(places.length, 'place')}</summary>
        <ul className="frame-places">
          {places.map((x) => {
            const own = x.kind !== 'spare' && x.field === field;
            const [only, ...more] = x.kind === 'spare' ? [] : fieldSignals(x.field);
            const name = x.kind === 'spare' ? 'Spare' : x.field.name;
            return (
              <li key={x.key}>
                <span aria-hidden="true" className={`frame-swatch ${x.kind}`} style={x.kind === 'spare' ? undefined : { backgroundColor: shade(x.field.color) }} />
                <span>{own ? <strong>{name}</strong> : only && !more.length ? <Go to="signals" param={only}>{name}</Go> : name}{x.kind !== 'spare' && short.has(x.field) && ` (${x.field.tag})`}, <span className="mono">{position(layout, x)}</span>{own && ', marked in the drawing'}</span>
              </li>
            );
          })}
        </ul>
      </details>
    </div>
  );
}
