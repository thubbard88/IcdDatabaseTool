import type { BlockType, Project, SoftwareBlock } from '../../src/core/model/types';
import { BLOCK, PORT, TYPE } from './fixture';

export type Edit = (p: Project) => Project;
/** Edits by hand: the door for them is another file, and these have to make what no edit would. */
export const block = (id: string, change: (b: SoftwareBlock) => void): Edit => (p) => ({ ...p, blocks: p.blocks!.map((b) => { if (b.id !== id) return b; const next = structuredClone(b) as SoftwareBlock; change(next); return next; }) as Project['blocks'] });
export const type = (id: string, change: (b: BlockType) => void): Edit => (p) => ({ ...p, blockTypes: p.blockTypes!.map((b) => { if (b.id !== id) return b; const next = structuredClone(b) as BlockType; change(next); return next; }) as Project['blockTypes'] });

const CALL = `${PORT.clock}-A100001`;
const ENTRY = (b: SoftwareBlock) => b.chart!.states[0].entry![0];
/** The table "Fields that are one value" of the design page: two halves of one thing. */
export const ONE: [what: string, a: Edit, b: Edit][] = [
  ['the line of a port', block(BLOCK.monitor, (b) => { b.ports[0].from = PORT.navState; }), block(BLOCK.monitor, (b) => { delete b.ports[0].delayed; })],
  ['a type and its initial value', block(BLOCK.filter, (b) => { b.ports[1].type = { base: 'double', unit: 'm' }; }), block(BLOCK.filter, (b) => { b.ports[1].initial = '100'; })],
  ['the unit and the base of a type', block(BLOCK.filter, (b) => { b.ports[0].type!.unit = 'rad'; }), block(BLOCK.filter, (b) => { b.ports[0].type!.base = 'float'; })],
  ['the type of a parameter', block(BLOCK.filter, (b) => { b.ports[3].call!.parameters[0].type.base = 'int8'; }), block(BLOCK.filter, (b) => { b.ports[3].call!.parameters.find((x) => x.id === CALL)!.type.unit = 's'; })],
  ['what a call gives back', block(BLOCK.filter, (b) => { b.ports[3].call!.returns!.base = 'int8'; }), block(BLOCK.filter, (b) => { b.ports[3].call!.returns!.unit = 's'; })],
  ['the type of a member', type(TYPE.navState, (t) => { t.members![0].type.unit = 'm'; }), type(TYPE.navState, (t) => { t.members![0].initial = '5'; })],
  ['what an element does', block(BLOCK.monitor, (b) => { b.logic!.elements[0].op = '<'; }), block(BLOCK.monitor, (b) => { b.logic!.elements[0].value = ['60']; })],
  ['a time and its unit', block(BLOCK.monitor, (b) => { b.logic!.elements[1].time = { value: 500, unit: 'ms' }; }), block(BLOCK.monitor, (b) => { b.logic!.elements[1].time!.value = 3; })],
  ['a transition', block(BLOCK.modes, (b) => { b.chart!.transitions[0].to = b.chart!.transitions[0].from; }), block(BLOCK.modes, (b) => { b.chart!.transitions[0].condition = 'alarm'; })],
  ['an action', block(BLOCK.modes, (b) => { ENTRY(b).value = '5'; }), block(BLOCK.modes, (b) => { ENTRY(b).unit = 'm'; })],
  ['when a block runs', block(BLOCK.monitor, (b) => { b.rateHz = 50; }), block(BLOCK.monitor, (b) => { b.startStep = 4; })],
  ['a value of an enumeration', type(TYPE.mode, (t) => { t.values![1].name = 'Running'; }), type(TYPE.mode, (t) => { t.values![1].number = '7'; })],
  ['which existing type is used', type(TYPE.queue, (t) => { t.header = 'other.hpp'; }), type(TYPE.queue, (t) => { t.cppName = 'other::Handle'; })],
  ['a binding', block(BLOCK.exec, (b) => { delete b.ports[0].icd![0].message; }), block(BLOCK.exec, (b) => { delete b.ports[0].icd![0].lru; })],
  ['the LRUs that run it', block(BLOCK.exec, (b) => { b.lrus = [...b.lrus!, 'ICD-DEV-999998']; }), block(BLOCK.exec, (b) => { b.lrus = [...b.lrus!, 'ICD-DEV-999999']; })],
];
