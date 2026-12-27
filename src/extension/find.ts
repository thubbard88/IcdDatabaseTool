import { sameLocation, type Location } from '../storage/location';
import { busLoad, limitText } from '../webview/lib/busLoad';
import { carriesFrames, withBusTypes } from '../webview/lib/protocols';
import { messageById, plural, publishersOf } from '../webview/lib/routing';
import { calledWithSource } from '../webview/lib/sources';
import { typeOf } from '../webview/lib/ports';
import { requiredDeliveries } from '../webview/lib/deliveries';
import { refKey } from '../webview/lib/timingSelection';
import { unresolvedOf } from '../webview/lib/unresolved';
import type { Project } from '../webview/model/types';
import { named } from '../storage/names';
import { FIRST, objectIndex, type Entry, type Kind, type ObjectIndex, type Place } from '../webview/lib/objectIndex';
import { localDay } from '../webview/lib/day';

/** What the commands in the Command Palette do. Knows nothing of the editor, so it can be tested on its own. */

/** A line to choose. */
export interface Row<T> {
  label: string;
  description?: string;
  detail?: string;
  icon?: string;
  value: T;
}

export interface Answers<T> {
  rows: Row<T>[];
  /** Said beside the title: "50 of 10240 shown". */
  note?: string;
  /** Said in place of rows when there are none. */
  none?: string;
}

/** The project the commands are about, and where it is kept. */
export interface Shown {
  at?: Location;
  /** In stored form. */
  project: Project;
}

export interface Desk {
  /** What the workbench shows, or what it would show if it were opened. Throws when the data cannot be read. */
  shown(): Promise<Shown>;
  /** A picker that shows just what `answers` gives, in that order. Undefined when it is dismissed. */
  pick<T>(title: string, placeholder: string, answers: (text: string) => Answers<T>): Promise<T | undefined>;
  /** Says something, with buttons. Undefined when none is pressed. */
  say(message: string, ...choices: string[]): Promise<string | undefined>;
  open(place: Place): void;
  /** Selects an item in the side bar, if it is there. */
  select(node: string): Promise<void>;
}

const ICONS: Record<Kind, string> = {
  LRU: 'server', Bus: 'git-commit', Message: 'mail', Signal: 'symbol-variable', Port: 'plug', Frame: 'symbol-array', Discrete: 'symbol-boolean', Requirement: 'list-ordered',
  Definition: 'symbol-structure', Description: 'symbol-interface',
  Variable: 'symbol-field', 'Simulation signal': 'pulse',
};
const rowOf = (e: Entry): Row<Entry> => ({
  label: e.name, description: e.id === e.name ? e.kind : `${e.kind} · ${e.id}`, detail: e.parent, icon: ICONS[e.kind], value: e,
});

/** A short list to choose from, narrowed by the words typed. */
const among = <T>(rows: Row<T>[], none: string) => (text: string): Answers<T> => {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const found = rows.filter((r) => { const all = `${r.label}\n${r.description ?? ''}\n${r.detail ?? ''}`.toLowerCase(); return words.every((w) => all.includes(w)); });
  return { rows: found.slice(0, FIRST), none, ...(found.length > FIRST ? { note: `${FIRST} of ${found.length} shown` } : {}) };
};

const AGAIN = 'Search Again';
const FIND = 'Find Object';

export class Find {
  private made?: { project: Project; index: ObjectIndex };

  constructor(private readonly desk: Desk) {}

  /** Lets go of the index. It is made again when next needed, from the project as it is then. */
  drop(): void {
    this.made = undefined;
  }

  /** One index for each state of a project: every edit, save and switch gives another object. */
  private index(project: Project): ObjectIndex {
    if (this.made?.project !== project) this.made = { project, index: objectIndex(project) };
    return this.made.index;
  }

  async object(): Promise<void> {
    for (;;) {
      const asked = await this.desk.shown();
      const index = this.index(asked.project);
      if (!index.size) {
        const choice = await this.desk.say('This project holds nothing to find yet.', 'Add Signal', 'Open Workbench');
        if (choice) this.desk.open(choice === 'Add Signal' ? ADD_SIGNAL : { screen: 'signals' });
        return;
      }
      const picked = await this.desk.pick(FIND, 'Name, ID, or where it is: "mach", "ICD-MSG-0142", "CAN-A frame", "HLR-0611", or a software variable', (text) => {
        const { shown, total, partial } = index.search(text);
        const more = partial ? 'Add the number or name of a signal to find its generated requirements' : total > shown.length ? `${shown.length} of ${total} shown, type to narrow` : undefined;
        return { rows: shown.map(rowOf), ...(more ? { note: more } : {}), none: 'Try part of a name, an ID, or the LRU, bus or message it belongs to.' };
      });
      if (!picked) return;
      const problem = await this.openEntry(picked, asked);
      if (!problem || (await this.desk.say(problem, AGAIN)) !== AGAIN) return;
    }
  }

  /** Opens a record as the project is now, which can be another than when the list was made. Says why when it cannot. */
  private async openEntry(entry: Entry, asked: Shown): Promise<string | undefined> {
    const now = await this.stillAt(asked);
    if (!now) return SWITCHED;
    const found = this.index(now.project).get(entry.key);
    if (found === 'shared') return `More than one ${entry.kind.toLowerCase()} has the ID ${entry.id}, so ${entry.name} cannot be told apart and was not opened. Checks lists them.`;
    if (!found) return `${entry.name}${entry.id === entry.name ? '' : ` (${entry.id})`} is not in the project any more, so nothing was opened.`;
    this.desk.open(found.place);
    if (found.node) await this.desk.select(found.node);
    return undefined;
  }

  /** The project as it is now, unless another one was opened since. */
  private async stillAt(asked: Shown): Promise<Shown | undefined> {
    const now = await this.desk.shown();
    return sameLocation(now.at, asked.at) ? now : undefined;
  }

  addSignal(): void {
    this.desk.open(ADD_SIGNAL);
  }

  addMessage(): void {
    this.desk.open(ADD_MESSAGE);
  }

  addLru(): void {
    this.desk.open(ADD_LRU);
  }

  addBus(): void {
    this.desk.open(ADD_BUS);
  }

  importDbc(): void {
    this.desk.open(IMPORT_DBC);
  }

  importSpreadsheet(): void {
    this.desk.open(IMPORT_SHEETS);
  }

  async unassignedSignals(): Promise<void> {
    const { project } = await this.desk.shown();
    const used = new Set(project.messages.flatMap((m) => m.signalIds));
    const open: Place = { screen: 'signals', target: { show: 'unused' } };
    if (project.signals.some((s) => !s.retiredBy && !used.has(s.id))) return this.desk.open(open);
    if (!project.signals.length) return this.offer('There are no signals in this project yet.', 'Add Signal', ADD_SIGNAL);
    return this.offer('Every signal in use is in a message.', 'Open Signals', { screen: 'signals' });
  }

  async changeRate(): Promise<void> {
    const asked = await this.desk.shown();
    const live = asked.project.signals.filter((s) => !s.retiredBy);
    if (!live.length) return this.offer('There are no signals in this project yet.', 'Add Signal', ADD_SIGNAL);
    await this.choose('Change Signal Rate', 'Signal', asked,
      live.map((s) => ({ label: s.name, description: `${s.id} · ${s.onChange ? 'sent on change' : s.rateHz === undefined ? 'states no rate' : `needs ${s.rateHz} Hz`}`, icon: 'symbol-variable', value: `signal:${s.id}` })),
      (e) => ({ screen: 'signals', param: 'change:rate', target: { show: 'new', signal: e.id } }));
  }

  async resolveDelivery(): Promise<void> {
    const asked = await this.desk.shown();
    const open = (p: Project) => { const q = named(p); return unresolvedOf(requiredDeliveries(q)); };
    const { refs, elsewhere } = open(asked.project);
    const shown = named(asked.project);
    const messageOn = (id: string) => { const m = messageById(shown, shown.realizations.find((r) => r.id === id)?.messageId ?? ''); return m && calledWithSource(shown, m); };
    const more = elsewhere ? ` ${plural(elsewhere, 'other delivery', 'other deliveries')} without a delay over a bus ${elsewhere === 1 ? 'is' : 'are'} on Health.` : '';
    if (!refs.length) return this.offer(`No delivery over a bus is known to fail its end-to-end limit or lacks something to be judged.${more}`, 'Open Health', { screen: 'health', param: 'latency' });
    const key = await this.desk.pick('Resolve Late or Unassessed Delivery', 'Signal and receiver', among(
      refs.map((x) => ({ label: `${x.name} to ${x.ref.receiver}`, description: x.state, detail: `${messageOn(x.ref.realization) ?? x.message} on ${x.bus} · ${x.ref.frame}`, icon: x.state === 'incomplete' ? 'question' : 'error', value: refKey(x.ref) })), 'Try part of a signal or an LRU.'));
    if (key === undefined) return;
    const now = await this.stillAt(asked);
    if (!now) return this.refuse(SWITCHED);
    const found = open(now.project).refs.find((x) => refKey(x.ref) === key);
    if (!found) return this.refuse('That delivery is not open any more, so nothing was opened.');
    this.desk.open({ screen: 'timing', param: 'fix:latency', target: { show: 'new', ...found.ref } });
  }

  latencyReport(): void {
    this.desk.open({ screen: 'timing', target: { show: 'report' } });
  }

  async overloadedBuses(): Promise<void> {
    const asked = await this.desk.shown();
    const p = named(asked.project);
    const loads = withBusTypes(p.busTypes, () => p.buses.filter(carriesFrames).map((bus) => ({ bus, load: busLoad(p, bus) })));
    const over = loads.filter((x) => x.load.over);
    const unsure = loads.filter((x) => !x.load.over && (x.load.unassessed || x.load.understated)).length;
    const doubt = unsure ? ` The load of ${plural(unsure, 'other bus', 'other buses')} is not fully known.` : '';
    if (!over.length) {
      if (!loads.length) return this.offer('There are no buses with a load in this project yet.', 'Open Connections', { screen: 'buses' });
      return this.offer(unsure ? `No bus is known to be over its load limit, but the load of ${unsure} of ${loads.length} is not fully known.` : 'No bus is over its load limit.', 'Open Connections', { screen: 'buses' });
    }
    await this.choose(`${plural(over.length, 'overloaded bus', 'overloaded buses')}.${doubt}`, 'Bus to open', asked,
      over.map(({ bus, load }) => ({ label: bus.name, description: `${load.text}, over ${limitText(bus, load)}`, detail: bus.kind, icon: 'warning', value: `bus:${bus.id}` })), (e) => e.place);
  }

  prepareRelease(): void {
    this.desk.open({ screen: 'baselines', param: 'prepare:release', target: { show: 'new' } });
  }

  async publishedBy(): Promise<void> {
    await this.device('Show Messages Published by LRU', (p) => {
      const count = new Map<string, number>();
      for (const m of p.messages) for (const d of publishersOf(p, m)) count.set(d, (count.get(d) ?? 0) + 1);
      return (d) => `publishes ${plural(count.get(d.id) ?? 0, 'message')}`;
    }, (e) => ({ ...e.place, target: { show: 'published' } }));
  }

  async defineInterface(): Promise<void> {
    await this.device('Open Ports of LRU', (p) => (d) => {
      const type = typeOf(p, d);
      return `${plural(d.ports.length, 'port')} · ${type ? `LRU type ${type.name}` : 'no LRU type'}`;
    }, (e) => ({ ...e.place, target: { show: 'ports' } }));
  }

  async replaceLru(): Promise<void> {
    await this.device('Replace LRU', (p) => (d) => `${typeOf(p, d)?.name ?? 'no LRU type'} · ${plural(d.ports.filter((x) => x.bus).length, 'connection')}`,
      (e) => ({ screen: 'devices', param: 'replace:lru', target: { show: 'new', device: e.id } }));
  }

  async combineLrus(): Promise<void> {
    await this.device('Combine LRUs: LRU to start from', (p) => {
      const count = new Map<string, number>();
      for (const m of p.messages) for (const d of publishersOf(p, m)) count.set(d, (count.get(d) ?? 0) + 1);
      return (d) => `publishes ${plural(count.get(d.id) ?? 0, 'message')} · ${typeOf(p, d)?.name ?? 'no LRU type'}`;
    }, (e) => ({ screen: 'devices', param: 'combine:lrus', target: { show: 'new', device: e.id } }));
  }

  private async device(title: string, about: (p: Project) => (d: Project['devices'][number]) => string, place: (e: Entry) => Place): Promise<void> {
    const asked = await this.desk.shown();
    const p = named(asked.project);
    if (!p.devices.length) return this.offer('There are no LRUs in this project yet.', 'Open Installed LRUs', { screen: 'devices' });
    const say = about(p);
    await this.choose(title, 'LRU', asked, p.devices.map((d) => ({ label: d.id, description: say(d), detail: d.title, icon: 'server', value: `device:${d.uid ?? d.id}` })), place);
  }

  async compareBaseline(): Promise<void> {
    const asked = await this.desk.shown();
    const { baselines, baseline } = asked.project;
    if (!baselines.length) return this.offer('There is no baseline to compare with yet. Release one first.', 'Open Baselines', { screen: 'baselines' });
    const label = baselines.length === 1 ? baselines[0].label : await this.desk.pick('Compare with Baseline', 'Baseline to compare the working copy with', among(
      baselines.map((b) => ({ label: b.label, description: [b.state, b.date && localDay(b.date), b.label === baseline ? 'current' : '', b.snapshot || b.revision ? '' : 'content not kept'].filter(Boolean).join(' · '), icon: 'tag', value: b.label })), 'Try part of its label.'));
    if (label === undefined) return;
    const now = await this.stillAt(asked);
    if (!now) return this.refuse(SWITCHED);
    if (!now.project.baselines.some((b) => b.label === label)) return this.refuse(`Baseline ${label} is not in the project any more, so nothing was opened.`);
    this.desk.open({ screen: 'baselines', param: label, target: { show: 'compare' } });
  }

  /** Lets one of some records be chosen by key, and opens it as it is then. */
  private async choose(title: string, placeholder: string, asked: Shown, rows: Row<string>[], place: (e: Entry) => Place): Promise<void> {
    const key = await this.desk.pick(title, placeholder, among(rows, 'Try part of a name.'));
    if (key === undefined) return;
    const now = await this.stillAt(asked);
    if (!now) return this.refuse(SWITCHED);
    const found = this.index(now.project).get(key);
    const label = rows.find((r) => r.value === key)!.label;
    if (!found || found === 'shared') return this.refuse(found ? `More than one record has the ID of ${label}, so it was not opened. Checks lists them.` : `${label} is not in the project any more, so nothing was opened.`);
    this.desk.open(place(found));
    if (found.node) await this.desk.select(found.node);
  }

  private async refuse(message: string): Promise<void> {
    await this.desk.say(message);
  }

  private async offer(message: string, choice: string, place: Place): Promise<void> {
    if ((await this.desk.say(message, choice)) === choice) this.desk.open(place);
  }
}

const SWITCHED = 'Another project was opened in the meantime, so nothing was opened.';
/** The guided steps, where the buttons on Signals, Messages, Devices and Buses lead. One that is not finished is gone on with. */
const ADD_SIGNAL: Place = { screen: 'signals', param: 'add-signal', target: { show: 'new' } };
const ADD_MESSAGE: Place = { screen: 'messages', param: 'add:message', target: { show: 'new' } };
const ADD_LRU: Place = { screen: 'devices', param: 'add:lru', target: { show: 'new' } };
const ADD_BUS: Place = { screen: 'buses', param: 'add:bus', target: { show: 'new' } };
const IMPORT_DBC: Place = { screen: 'buses', param: 'import:dbc', target: { show: 'new' } };
const IMPORT_SHEETS: Place = { screen: 'baselines', param: 'import:spreadsheet', target: { show: 'new' } };
