import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { editRecords } from '../src/webview/lib/editRecords';
import { named } from '../src/storage/names';
import type { Project } from '../src/webview/model/types';
import { jsonRepository } from './present';

/** The sample aircraft Puffin P-212, read from a copy of its folder. */
export async function puffin(): Promise<Project> {
  const copy = await mkdtemp(path.join(tmpdir(), 'puffin-'));
  try {
    await cp('samples/puffin-p212/icd', copy, { recursive: true });
    return named((await jsonRepository(copy).load())!.project);
  } finally { await rm(copy, { recursive: true, force: true }); }
}

/**
 * The same aircraft with a second attitude unit: AHRS-2, like AHRS-1, on a bus of its own that comes to port A429-RX2 of
 * PFD-1. `own`: it sends a message of its own, in which the code 00 of the SSM of each word means something else.
 */
export async function withSecondAhrs(own = false): Promise<Project> {
  const got = editRecords(await puffin(), (d) => {
    const next = structuredClone(d);
    const first = next.devices.find((x) => x.name === 'AHRS-1')!;
    const sent = next.messages.find((x) => x.publisher === first.id)!;
    const on = next.realizations.find((x) => x.messageId === sent.id)!;
    let definition = sent.definition;
    if (own) {
      const copy = structuredClone(next.definitions.find((x) => x.revisions.some((r) => r.id === sent.definition))!);
      const text = JSON.stringify({ ...copy, revisions: copy.revisions.slice(0, 1) }).replaceAll(copy.id, 'ICD-DEF-900001').replace(/00 = [^·,"]+/g, '00 = Test');
      next.definitions.push(JSON.parse(text));
      definition = next.definitions.at(-1)!.revisions[0].id;
      next.definitions.at(-1)!.revisions[0].name = 'AH4_ATTITUDE';
    }
    next.buses.push({ ...structuredClone(next.buses.find((x) => x.name === 'A429-AHRS-1')!), id: 'ICD-BUS-900001', name: 'A429-AHRS-2' });
    next.devices.push({ ...structuredClone(first), id: 'ICD-DEV-900001', name: 'AHRS-2', ports: first.ports.map((x) => ({ ...x, bus: x.bus && 'ICD-BUS-900001' })), ...(own ? { interfaceRevision: undefined } : {}) });
    next.messages.push({ ...structuredClone(sent), id: 'ICD-MSG-900001', publisher: 'ICD-DEV-900001', definition, ...(own ? { output: undefined } : {}) });
    next.realizations.push(JSON.parse(JSON.stringify({ ...on, id: 'ICD-PHY-900001', messageId: 'ICD-MSG-900001', bus: 'ICD-BUS-900001', frames: on.frames.map((f, i) => ({ ...f, id: `ICD-PHY-900001-F${i + 1}` })) }).replaceAll(on.encodingId!, own ? on.encodingId!.replace(/ICD-DEF-\d+/, 'ICD-DEF-900001') : on.encodingId!).replace(/"of":"ICD-DEF-\d+/g, (x) => (own ? '"of":"ICD-DEF-900001' : x))));
    next.devices.find((x) => x.name === 'PFD-1')!.ports.find((x) => x.name === 'A429-RX2')!.bus = 'ICD-BUS-900001';
    return { design: next, problems: [], notes: [] };
  });
  return got.project;
}
