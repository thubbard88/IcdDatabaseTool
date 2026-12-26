import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { allTargets } from '../webview/lib/bindings/data';
import { catalogueOf, foundText, unassignedText, readCatalogue, readChannels, resolveNames } from '../webview/lib/bindings/names';
import { plural } from '../webview/lib/routing';
import { sha256 } from '../webview/lib/sha256';
import type { Output } from './output';
import type { Opened } from './project';
import { EXIT, Refusal, section, type Classes, type Result } from './result';

/** `names export` and `names resolve`: the catalogue of a recorder, and the lookup that the page makes too. */

export const NAMES_CLASSES: Classes = { unresolved: 'failing' };

const because = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function namesExport(o: Opened, asked: string, out: Output, file: string): Promise<Result> {
  if (o.project.integrationNewer !== undefined) throw new Refusal(EXIT.invalid, `${o.folder} has software endpoints and signal bindings made by a newer version of ICD Workbench, which this one does not read.`);
  const recorders = allTargets(o.project).filter((t) => t.kind === 'observer');
  const t = recorders.find((x) => x.id === asked || x.key!.toLowerCase() === asked.toLowerCase());
  if (!t) throw new Refusal(EXIT.usage, `There is no recorder "${asked}". ${recorders.length ? `There is ${recorders.map((x) => `${x.key} (${x.id})`).join(', ')}.` : 'The project has none yet.'}`);
  const { catalogue, text, unassigned } = catalogueOf(o.project, t.id);
  const bytes = new TextEncoder().encode(text);
  const state = await out.put(basename(file), bytes);
  const made = { key: 'names', path: basename(file), state, sha256: sha256(bytes), bytes: bytes.length, reason: null };
  return {
    data: { target: catalogue.target, catalogue: catalogue.sha256, unassigned, files: [made] },
    text: [...section('Files', [`${made.path}: ${state}, sha256 ${made.sha256}`]), '', `${plural(Object.keys(catalogue.names).length, 'name')} of ${t.name} in catalogue ${catalogue.sha256}.`, ...(unassigned ? [unassignedText(unassigned)] : [])],
    counts: {}, fault: false,
  };
}

export async function namesResolve(catalogueFile: string, channelFile: string): Promise<Result> {
  const read = async (file: string) => {
    try { return await readFile(file, 'utf8'); } catch (e) { throw new Refusal(EXIT.invalid, `${file} cannot be read: ${because(e)}`); }
  };
  const [catalogueText, channelText] = [await read(catalogueFile), await read(channelFile)];
  let looked;
  let identity;
  try {
    const { catalogue, edited } = readCatalogue(catalogueText);
    // What a result is recorded with has to be what was looked up.
    if (edited) throw new Error('The catalogue was changed after it was made: its content is not that of its checksum. Export it again.');
    identity = catalogue.sha256;
    looked = resolveNames(catalogue, readChannels(channelText));
  } catch (e) {
    throw new Refusal(EXIT.invalid, because(e));
  }
  const open = looked.filter((x) => x.level === 'error');
  const warned = looked.filter((x) => x.level === 'warning');
  return {
    data: {
      catalogue: identity,
      names: looked.map(({ id, entry, found, level }) => ({ id, primary: entry.primary, level, ...found })),
      summary: { resolved: looked.length - open.length - warned.length, warnings: warned.length, errors: open.length },
    },
    text: [...section('Names', looked.map((x) => `${x.id} ${x.entry.primary}: ${foundText(x.found)}.`)), '', `Catalogue ${identity}: ${plural(looked.length, 'name')}, ${open.length} unresolved.`],
    counts: { unresolved: open.length }, fault: false,
  };
}
