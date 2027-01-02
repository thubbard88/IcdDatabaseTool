/**
 * Where in the project a finding, an edit or a search result leads, as data: which part of the workbench shows the record, and which
 * record it is. Nothing here opens anything. The webview turns a place into an address and a route (src/webview/lib/router.tsx),
 * and the extension keeps one as it is. Findings, reports and kept edits hold these words, so they never change.
 */

/** A part of the workbench that shows one kind of record or result. */
export type ScreenId =
  | 'philosophy' | 'signals' | 'messages' | 'descriptions' | 'devices' | 'buses' | 'discretes' | 'analog' | 'connectors' | 'topology'
  | 'routing' | 'endtoend' | 'timing' | 'software' | 'endpoints' | 'blocks' | 'code' | 'health' | 'checks' | 'changes' | 'baselines' | 'requirements';

/** What each part is called on screen and in reports. */
const SCREEN_NAMES: Record<ScreenId, string> = {
  philosophy: 'Philosophy', descriptions: 'LRU descriptions',
  devices: 'Installed LRUs', buses: 'Connections', discretes: 'Discretes', analog: 'Analog I/O', topology: 'Topology', connectors: 'Connections',
  signals: 'Signals', messages: 'Messages', routing: 'Routing',
  endtoend: 'End to end', health: 'Health', checks: 'Checks', timing: 'Timing',
  endpoints: 'Endpoints', software: 'Signal bindings', requirements: 'Requirements', blocks: 'Blocks', code: 'Code',
  changes: 'Changes', baselines: 'Baselines',
};
export const screenLabel = (id: string): string => (Object.hasOwn(SCREEN_NAMES, id) ? SCREEN_NAMES[id as ScreenId] : id);

/** The exact record a link points at, by stable ID. Every part is optional; a screen uses those that apply to it. */
export interface Target {
  /** Message.id, where the address is not about a message already. */
  message?: string;
  realization?: string;
  /** Frame.id */
  frame?: string;
  /** LayoutField.tag within that frame. */
  field?: string;
  signal?: string;
  /** MessageDefinition.id on Messages, InterfaceDefinition.id on Devices, and which revision of it. Without one, the newest. */
  definition?: string;
  interface?: string;
  revision?: string;
  /** On a description, the hardware part to open. With `field`, names as `configurable` has them and `|` between two, its form is opened to let each LRU set that. */
  part?: string;
  /** AnalogChannel.id */
  channel?: string;
  /** The box to mend among those of a frame: `field` is one of its layout. */
  box?: string;
  /** In a description, which has no realization: Encoding.id, or the ID of one of its frames. */
  packing?: string;
  /** Device.id of the publisher or the receiving LRU. */
  publisher?: string;
  receiver?: string;
  /** The device selected on a screen that shows many, or the one that Replace LRU or Combine LRUs starts from: its permanent ID, or its name. */
  device?: string;
  /** The bus selected on such a screen, likewise. */
  bus?: string;
  /** On Topology, Subsystem.id, or `none` for the LRUs without one: only its LRUs and their neighbours are drawn. */
  subsystem?: string;
  /** On Topology, the permanent ID of an LRU, or its name: only that one and its neighbours are drawn. */
  near?: string;
  /** Port.name on the device the link is about. */
  port?: string;
  /** ID of a generated requirement of the signal the link is about. */
  requirement?: string;
  /** Part of the screen to open or bring into view. */
  show?: Show;
  /** DeviceType.id: the definition to open for editing. */
  type?: string;
  /** On Blocks, the ID of the parent block that is open. Without one, the root blocks. */
  block?: string;
  /** On Blocks, the ID of what is selected: a block, a port, a line (the ID of the port that it feeds), or an element, state or transition. */
  item?: string;
  /** Result to list on Health, from core/verdict.ts. */
  verdict?: string;
  /** Finding.id the link was followed from, so the screen can offer the way back. */
  finding?: string;
  /** The tab of the Timing screen to open. */
  tab?: string;
  /** On the requirements of blocks: the filters, what is searched for, and the page, counted from 1. */
  level?: string;
  missing?: string;
  search?: string;
  page?: string;
}
/** `new` on a guided workflow, `unused` on Signals, `published`, `ports`, `types`, `interfaces` and `receives` on Devices, `new`, `describe` and `package` on Descriptions, `missing`, `incomplete`, `unencoded` and `open-needs` on an LRU description, `report` on Timing, `compare`, `approvals` and `policy` on Baselines, `files` on Signal bindings and Code, `aside`, `lost` and `fill` on Signal bindings, `simulation` and `blocks` (with `block`) on Code, `overview` and `drawing` on Topology. */
export type Show = 'word' | 'need' | 'new' | 'describe' | 'package' | 'unused' | 'published' | 'ports' | 'types' | 'interfaces' | 'report' | 'compare' | 'delete' | 'files' | 'simulation' | 'aside' | 'lost' | 'fill' | 'receives' | 'connect' | 'overview' | 'drawing' | 'missing' | 'incomplete' | 'unencoded' | 'open-needs' | 'approvals' | 'policy' | 'blocks';

/** What an address says of the place it names. */
export interface Place { screen: ScreenId; param?: string; target?: Target }
