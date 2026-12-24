import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fromFiles } from '../src/storage/jsonFiles';
import { sampleAnalog } from '../src/webview/model/sampleAnalog';
import { sampleProject } from '../src/webview/model/sample';
import { designOf } from '../src/storage/migrate';
import type { AnalogChannel, AnalogReceiverEnd, AnalogSourceEnd, Project, Signal } from '../src/webview/model/types';
import { named, stored } from '../src/storage/names';

/** The worked examples of the analog issue, with every figure stated. */
export const A = 'ICD-PHY-0308-A1';
export const B = 'ICD-PHY-0309-A1';
const [surface, trim] = sampleAnalog.realizations.map((r) => r.channels![0]);
export const [surfaceSignal, trimSignal] = sampleAnalog.signals;

export const channelA = (): AnalogChannel => {
  const c = structuredClone(surface);
  c.source.errors!.gainDrift = { value: 30, unit: 'ppmFS/°C', basis: 'datasheet' };
  return c;
};
export const channelB = (): AnalogChannel => structuredClone(trim);

/** The sample, with both channels complete. Nothing is pending. */
export function analogProject(): Project {
  const p = sampleProject();
  const q = editChannel(p, A, () => channelA());
  return { ...q, committed: designOf(stored(q)) };
}

export const editChannel = (p: Project, id: string, change: (c: AnalogChannel) => AnalogChannel): Project => ({
  ...p, realizations: p.realizations.map((r) => (r.channels ? { ...r, channels: r.channels.map((c) => (c.id === id ? change(c) : c)) } : r)),
});
export const editSource = (p: Project, id: string, change: Partial<AnalogSourceEnd>) => editChannel(p, id, (c) => ({ ...c, source: strip({ ...c.source, ...change }) }));
export const editReceiver = (p: Project, id: string, change: Partial<AnalogReceiverEnd>, n = 0) =>
  editChannel(p, id, (c) => ({ ...c, receivers: c.receivers.map((r, i) => (i === n ? strip({ ...r, ...change }) : r)) }));
export const editSignal = (p: Project, id: string, change: Partial<Signal>): Project => ({ ...p, signals: p.signals.map((s) => (s.id === id ? strip({ ...s, ...change }) : s)) });
/** Drops what was set to undefined, as JSON would. */
export const strip = <T extends object>(x: T): T => Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined)) as T;
export const channelOf = (p: Project, id: string) => p.realizations.flatMap((r) => r.channels ?? []).find((c) => c.id === id)!;

const beforeDir = join(__dirname, 'fixtures/before-analog');
/** The files of a folder written before there were analog links. */
export const beforeFiles = () => Object.fromEntries(readdirSync(beforeDir).map((n) => [n, readFileSync(join(beforeDir, n), 'utf8')]));
export const beforeAnalog = () => named(fromFiles(beforeFiles()));
