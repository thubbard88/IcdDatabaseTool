import type { BlockPlaces, BlockSettings, BlockType, Project, SoftwareBlock } from '../../src/core/model/types';
import { sampleProject } from '../../src/webview/model/sample';

/** A made-up program: `exec` holds a code block, a logic block and a chart. All kinds of block, type and field are in it, each list by ID. */
export const BLOCK = { exec: 'ICD-BLK-100001', filter: 'ICD-BLK-100002', monitor: 'ICD-BLK-100003', modes: 'ICD-BLK-100004' } as const;
export const PORT = {
  execPitch: `${BLOCK.exec}-P100001`, execAlarm: `${BLOCK.exec}-P100002`,
  pitch: `${BLOCK.filter}-P100001`, altitude: `${BLOCK.filter}-P100002`, navState: `${BLOCK.filter}-P100003`, clock: `${BLOCK.filter}-P100004`, handle: `${BLOCK.filter}-P100005`, handleOut: `${BLOCK.filter}-P100006`,
  value: `${BLOCK.monitor}-P100001`, alarm: `${BLOCK.monitor}-P100002`,
  modesAlarm: `${BLOCK.modes}-P100001`, mode: `${BLOCK.modes}-P100002`,
} as const;
export const TYPE = { navState: 'ICD-BTY-100001', mode: 'ICD-BTY-100002', queue: 'ICD-BTY-100003' } as const;
const [standby, active] = [`${BLOCK.modes}-S100001`, `${BLOCK.modes}-S100002`];

export const blocks = (): SoftwareBlock[] => [
  {
    id: BLOCK.exec, name: 'exec', kind: 'parent', rateHz: 100,
    ports: [
      { id: PORT.execPitch, name: 'pitch', place: 1, direction: 'in', type: { base: 'double', unit: 'deg' } },
      { id: PORT.execAlarm, name: 'alarm', place: 2, direction: 'out', type: { base: 'bool' }, from: PORT.alarm },
    ],
  },
  {
    id: BLOCK.filter, name: 'nav_filter', kind: 'code', description: 'Makes one state of all sources.', parent: BLOCK.exec, order: 1,
    ports: [
      { id: PORT.pitch, name: 'pitch', place: 1, direction: 'in', type: { base: 'double', unit: 'deg' }, from: PORT.execPitch },
      { id: PORT.altitude, name: 'baro_alt', description: 'Not corrected for temperature.', place: 2, direction: 'out', type: { base: 'double', unit: 'ft' }, initial: '0' },
      { id: PORT.navState, name: 'nav_state', place: 3, direction: 'out', type: { base: TYPE.navState } },
      { id: PORT.clock, name: 'read_clock', place: 4, direction: 'in', call: { parameters: [{ id: `${PORT.clock}-A100001`, name: 'ticks', place: 1, type: { base: 'uint64' }, direction: 'out' }], returns: { base: 'bool' } } },
      { id: PORT.handle, name: 'queue', place: 5, direction: 'in', type: { base: TYPE.queue }, optional: true },
      { id: PORT.handleOut, name: 'queue_out', place: 6, direction: 'out', type: { base: TYPE.queue }, passesOn: PORT.handle },
    ],
    source: { form: 'class', path: 'src/nav/nav_filter.cpp', symbol: 'nav::NavFilter', target: '//src/nav:nav_filter' },
    lowLevel: [{ id: 'LLR-1', title: 'Filter the altitude' }], highLevel: [{ id: 'HLR-1', title: 'Know the altitude', url: 'https://example.com/HLR-1' }],
  },
  {
    id: BLOCK.monitor, name: 'monitor', kind: 'logic', parent: BLOCK.exec, rateHz: 25, startStep: 2,
    ports: [
      { id: PORT.value, name: 'value', place: 1, direction: 'in', type: { base: 'double', unit: 'ft' }, from: PORT.altitude, delayed: true, rateChange: true },
      { id: PORT.alarm, name: 'alarm', place: 2, direction: 'out', type: { base: 'bool' }, from: `${BLOCK.monitor}-E100002` },
    ],
    logic: {
      elements: [
        { id: `${BLOCK.monitor}-E100001`, name: 'too_high', description: 'From the flight test.', kind: 'compare', from: { 1: PORT.value }, op: '>', value: ['50'], type: { base: 'double', unit: 'ft' } },
        { id: `${BLOCK.monitor}-E100002`, kind: 'on-delay', from: { 1: `${BLOCK.monitor}-E100001` }, time: { value: 2, unit: 's' } },
      ],
    },
  },
  {
    id: BLOCK.modes, name: 'modes', kind: 'chart', parent: BLOCK.exec,
    ports: [
      { id: PORT.modesAlarm, name: 'alarm', place: 1, direction: 'in', type: { base: 'bool' }, from: PORT.alarm },
      { id: PORT.mode, name: 'mode', place: 2, direction: 'out', type: { base: TYPE.mode }, initial: `${TYPE.mode}-V100001` },
    ],
    chart: {
      start: standby,
      states: [
        { id: standby, name: 'Standby', entry: [{ id: `${standby}-A100001`, port: PORT.mode, value: 'Mode::Standby' }] },
        { id: active, name: 'Active', description: 'The filter is in use.', during: [{ id: `${active}-A100001`, port: PORT.mode, value: 'Mode::Active' }] },
      ],
      transitions: [
        { id: `${BLOCK.modes}-T100001`, description: 'Two seconds are longer than any gap.', from: standby, to: active, condition: 'duration(alarm, sec) > 2', order: 1 },
        { id: `${BLOCK.modes}-T100002`, from: active, to: standby, condition: '!alarm', order: 1 },
      ],
    },
  },
];
export const blockTypes = (): BlockType[] => [
  { id: TYPE.navState, name: 'NavState', kind: 'struct', description: 'What the filter knows.', members: [{ id: `${TYPE.navState}-M100001`, name: 'altitude', place: 1, type: { base: 'double', unit: 'ft' }, initial: '0' }, { id: `${TYPE.navState}-M100002`, name: 'flags', place: 2, type: { base: 'uint8', length: 64 } }] },
  { id: TYPE.mode, name: 'Mode', kind: 'enum', base: 'uint8', values: [{ id: `${TYPE.mode}-V100001`, name: 'Standby', place: 1, number: '0' }, { id: `${TYPE.mode}-V100002`, name: 'Active', place: 2, number: '1', description: 'In use' }] },
  { id: TYPE.queue, name: 'Queue', kind: 'opaque', header: 'queue/handle.hpp', cppName: 'queue::Handle', target: '//src/queue:handle', initial: 'queue::Handle{nullptr}' },
];
export const blockPlaces = (): BlockPlaces[] => [
  { id: BLOCK.exec, at: { [BLOCK.filter]: { x: 40, y: 40 }, [BLOCK.monitor]: { x: 360, y: 40 } } },
  { id: BLOCK.monitor, at: { [`${BLOCK.monitor}-E100001`]: { x: 20, y: 30 } } },
];
export const blockSettings = (): BlockSettings => ({ sourceRoot: '../code', generatedFolder: '../code/generated', requirementFiles: ['requirements/low.sdoc'], requirementLevels: { by: 'id', high: ['HLR-*'], low: ['LLR-*'] } });

/** The sample with that program. The root runs on the first LRU, and its ports are signals of the ICD. */
export function withBlocks(p: Project = sampleProject()): Project {
  const [exec, ...rest] = blocks();
  const lru = p.devices[0].uid ?? p.devices[0].id;
  const [pitch, alarm] = exec.ports;
  const root: SoftwareBlock = { ...exec, lrus: [lru], ports: [{ ...pitch, icd: [{ id: `${pitch.id}-B100001`, lru, signal: p.signals[0].id, message: p.messages.find((m) => m.signalIds.includes(p.signals[0].id))!.id }] }, alarm] };
  return { ...p, blocks: [root, ...rest], blockTypes: blockTypes(), blockPlaces: blockPlaces(), blockSettings: blockSettings() };
}
