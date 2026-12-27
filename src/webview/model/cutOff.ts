import { deltaOf, toText } from '../../core/delta';
import type { Handover } from '../../storage/messages';
import { toSend } from '../../core/stored/records';
import { keptText } from '../lib/guided';
import type { Project } from '../../core/model/types';

/**
 * Finds out that the extension host that made this page has gone, and hands what was not saved to the one that came after
 * it. After a restart of the extensions the editor leaves an open tab as it is: it keeps running, and what it posts goes
 * nowhere. No answer is not taken to mean that, as a host can be busy for long. What tells is the file of extension/alive.ts,
 * which the editor reads for the page without the host.
 */

export interface PageRun {
  run: string;
  /** Address of the file that is there while the run is. */
  mark: string;
  /** Address of a file beside it that is always there. */
  control: string;
}

/** From the page the extension wrote. None in a browser. */
export function pageRun(doc: Document = document): PageRun | undefined {
  const meta = doc.querySelector<HTMLMetaElement>('meta[name="icd-run"]');
  const { mark, control } = meta?.dataset ?? {};
  return meta && mark && control ? { run: meta.content, mark, control } : undefined;
}

const EVERY = 2000;
const AGAIN = 500;
let asked = 0;
const statusOf = async (address: string) => (await fetch(`${address}?n=${++asked}`, { cache: 'no-store' })).status;

/**
 * Calls `gone` once, when the file has been there and is not any more, while the other one still is, twice in a row. With
 * the connection to a remote computer down neither can be read, and that says nothing about the host there.
 */
export function watchHost({ mark, control }: PageRun, gone: () => void, read: (address: string) => Promise<number> = statusOf): () => void {
  let seen = false;
  let missed = 0;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  const look = async () => {
    try {
      const status = await read(mark);
      if (status === 200) { seen = true; missed = 0; }
      else missed = seen && status === 404 && (await read(control)) === 200 ? missed + 1 : 0;
    } catch {
      missed = 0;
    }
    if (stopped) return;
    if (missed >= 2) return gone();
    timer = setTimeout(() => void look(), missed ? AGAIN : EVERY);
  };
  void look();
  return () => { stopped = true; clearTimeout(timer); };
}

export interface Held {
  folder?: string;
  /** Something is stored where the project is kept. */
  stored: boolean;
  base: string;
  saved: Project;
  working: Project;
}

/** The link that opens the project again, with what is not saved. See `Handover`. */
export function handoverLink(run: string, { folder, stored, base, saved, working }: Held): string {
  const before = stored ? toSend(saved) : undefined;
  const changes = working === saved ? undefined : deltaOf(before ?? {}, toSend(working));
  const adding = keptText(working);
  const handover: Handover = { run, folder, base, ...(changes ? { stored: before, changes } : {}), ...(adding === undefined ? {} : { adding }) };
  return `command:icdWorkbench.takeOver?${encodeURIComponent(JSON.stringify([toText(handover)]))}`;
}
