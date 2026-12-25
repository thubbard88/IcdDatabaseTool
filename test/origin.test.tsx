import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { designOfStored, keptToShow } from '../src/storage/records';
import { named } from '../src/storage/names';
import { SourcedValue } from '../src/webview/components/instances/SourcedValue';
import { ValueFrom } from '../src/webview/components/instances/ValueFrom';
import { setValue } from '../src/webview/lib/instances/installations';
import type { InstanceDesign } from '../src/webview/lib/instances/types';
import { messageOf, sharedFrame } from '../src/webview/lib/instances/values';
import {
  describedEncoding, describedTransmission, requiredFigure, sentFigure, sharedFigure, specifiedFigure, specifiedSignalFigure, specifiedStep,
} from '../src/webview/lib/origin';
import type { Project } from '../src/webview/model/types';
import { done } from './instances/fixtures';
import { CAS, installed, NEEDED_HZ, RATE_HZ } from './lruFirstFixture';
import { fromFiles, toFiles } from './present';

/* Where a figure comes from: what each stored value means, and no side filled from another. */

afterEach(cleanup);

const opened = (p: Project) => designOfStored(keptToShow(named(fromFiles(toFiles(p)))));
const design = () => opened(installed());
/** ADAHRS-L's and ADAHRS-R's Calibrated Airspeed word. */
function airspeed(d: InstanceDesign) {
  const of = (name: string) => {
    const device = d.devices.find((x) => x.name === name || x.id === name)!;
    const r = d.realizations.find((x) => messageOf(d, x.messageId)?.publisher === device.id)!;
    const f = r.frames.find((x) => sharedFrame(d, r, x)?.signalIds?.includes(CAS))!;
    return { r, f };
  };
  return [of('ADAHRS-L'), of('ADAHRS-R')];
}
/** As a project made before descriptions existed: the same messages, and no interface anywhere. */
const undescribed = (d: InstanceDesign): InstanceDesign => ({ ...d, interfaces: [], devices: d.devices.map(({ interfaceRevision: _, ...x }) => x) });

describe('a rate of an installed LRU', () => {
  it('that is taken from the description shows as inherited, and nothing is set for the LRU', () => {
    const d = design();
    const before = structuredClone(d);
    const [{ r, f }] = airspeed(d);
    const figure = sentFigure(d, r, f, 'rate');
    expect(figure).toEqual({ origin: 'Specified', text: `${RATE_HZ} Hz`, here: false });
    const { container } = render(<SourcedValue figure={figure} label="Rate" />);
    expect(container.textContent).toBe('Rate 50 Hz · inherited Specified');
    expect(d).toEqual(before);
    expect(f.rateHz).toBeUndefined();
  });

  it('that is set for one LRU is Configured, beside what the description says, and leaves the others alone', () => {
    const d = design();
    const [left] = airspeed(d);
    const next = done(setValue(d, left.f.id, 'rate', { rateHz: 25 }));
    const [l, right] = airspeed(next);
    expect(sentFigure(next, l.r, l.f, 'rate')).toEqual({ origin: 'Configured', text: '25 Hz', here: true });
    expect(specifiedFigure(next, l.r, l.f, 'rate')).toEqual({ origin: 'Specified', text: '50 Hz' });
    expect(requiredFigure(next.signals.find((s) => s.id === CAS)!, 'rate')).toEqual({ origin: 'Required', text: `${NEEDED_HZ} Hz` });
    expect(sentFigure(next, right.r, right.f, 'rate')).toEqual({ origin: 'Specified', text: '50 Hz', here: false });
    const { container } = render(<SourcedValue figure={sentFigure(next, l.r, l.f, 'rate')} />);
    expect(container.textContent).toBe('25 Hz set here Configured');
  });

  it('keeps an unknown supplier default unknown, also where the LRU has a rate of its own', () => {
    const d = design();
    const [{ r, f }] = airspeed(d);
    const shared = sharedFrame(d, r, f)!;
    // What an import writes when its file gives no rate.
    shared.rateHz = 0;
    expect(specifiedFigure(d, r, f, 'rate')).toEqual({ origin: 'Specified', text: undefined });
    const unknown = sentFigure(d, r, f, 'rate');
    expect(unknown.text).toBeUndefined();
    const { container } = render(<SourcedValue figure={unknown} />);
    expect(container.textContent).toBe('Not stated Specified');
    const next = done(setValue(d, f.id, 'rate', { rateHz: 25 }));
    const [l] = airspeed(next);
    expect(specifiedFigure(next, l.r, l.f, 'rate').text).toBeUndefined();
    expect(sentFigure(next, l.r, l.f, 'rate').text).toBe('25 Hz');
  });
});

describe('without a description', () => {
  it('nothing on a frame is Specified: it is what the project sends', () => {
    const d = undescribed(design());
    const [{ r, f }] = airspeed(d);
    expect(describedTransmission(d, r)).toBe(false);
    expect(specifiedFigure(d, r, f, 'rate').text).toBeUndefined();
    expect(specifiedFigure(d, r, f, 'address').text).toBeUndefined();
    expect(specifiedFigure(d, r, f, 'layout').text).toBeUndefined();
    expect(sentFigure(d, r, f, 'rate')).toEqual({ origin: 'Configured', text: '50 Hz', here: false });
  });

  it('a revision that came from a supplier is still the supplier’s', () => {
    const d = undescribed(design());
    const [{ r, f }] = airspeed(d);
    const definition = messageOf(d, r.messageId)!.definition;
    d.definitions.flatMap((x) => x.revisions).find((x) => x.id === definition)!.origin = { id: 'example-1/ICD-DEF-0001-R1', label: '1.0', supplier: 'Example Avionics', hash: 'x' };
    expect(specifiedFigure(d, r, f, 'rate')).toEqual({ origin: 'Specified', text: '50 Hz' });
    expect(describedEncoding(d, definition, r.encodingId!)).toBe(true);
  });
});

it('a description holds only the encodings that it offers, and only for the LRUs installed from it', () => {
  const d = design();
  const [{ r, f }] = airspeed(d);
  const definition = messageOf(d, r.messageId)!.definition;
  expect(describedEncoding(d, definition, r.encodingId!)).toBe(true);
  expect(describedEncoding(d, definition, 'another')).toBe(false);
  expect(sharedFigure(sharedFrame(d, r, f), 'rate', false).text).toBeUndefined();
  // Its own description is gone, although the interface is still in the project.
  const unpinned = { ...d, devices: d.devices.map(({ interfaceRevision: _, ...x }) => x) };
  expect(describedTransmission(unpinned, r)).toBe(false);
});

describe('the figures of a signal', () => {
  const cas = () => design().signals.find((s) => s.id === CAS)!;

  it('keeps the source delay, which is Specified, apart from the end-to-end limit, which is Required', () => {
    const s = cas();
    expect(specifiedSignalFigure(s, 'sourceDelay')).toEqual({ origin: 'Specified', text: '50 ms' });
    expect(requiredFigure(s, 'endToEnd')).toEqual({ origin: 'Required', text: '100 ms' });
    expect(requiredFigure(s, 'sourceDelay').text).toBeUndefined();
    expect(specifiedSignalFigure(s, 'endToEnd').text).toBeUndefined();
    expect(requiredFigure({ ...s, endToEndMs: undefined }, 'endToEnd').text).toBeUndefined();
  });

  it('are requirements for rate, range and resolution, and none of them becomes specified', () => {
    const s = cas();
    expect(requiredFigure(s, 'range').text).toBe('0 to 512 kt');
    expect(requiredFigure({ ...s, range: undefined }, 'range').text).toBe('0 to 512 kt');
    expect(requiredFigure(s, 'resolution').text).toBe('0.0625 kt');
    expect(requiredFigure({ ...s, onChange: true }, 'rate').text).toBe('On change');
    for (const field of ['rate', 'range', 'resolution'] as const) expect(specifiedSignalFigure(s, field).text).toBeUndefined();
  });

  it('gives as specified resolution the written scale of a described packing, and nothing else', () => {
    const d = design();
    const [{ r, f }] = airspeed(d);
    const s = d.signals.find((x) => x.id === CAS)!;
    const frame = sharedFrame(d, r, f)!;
    expect(specifiedStep({ ...s, resolution: '1' }, frame, true)).toEqual({ origin: 'Specified', text: '0.0625 kt' });
    expect(specifiedStep(s, frame, false).text).toBeUndefined();
    const bare = structuredClone(frame);
    for (const x of bare.layout!.fields) if (x.code && !Array.isArray(x.code)) delete x.code.scale;
    expect(specifiedStep(s, bare, true).text).toBeUndefined();
  });
});

it('says inherited without a revision, and names the revision as before when it has one', () => {
  const text = (x: React.ReactElement) => { cleanup(); return render(x).container.textContent; };
  expect(text(<ValueFrom here={false}>50 Hz</ValueFrom>)).toBe('50 Hz · inherited');
  expect(text(<ValueFrom here={false} from="1.2">50 Hz</ValueFrom>)).toBe('50 Hz from 1.2');
  expect(text(<ValueFrom here from="1.2">25 Hz</ValueFrom>)).toBe('25 Hz set here');
});
