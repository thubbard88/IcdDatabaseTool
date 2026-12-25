import type { Location } from '../storage/location';
import type { PageAddress } from '../storage/messages';
import { currentRoute } from '../webview/lib/currentName';
import type { Target } from '../webview/lib/router';
import { SCREENS } from '../webview/lib/screens';
import { missingParts } from '../webview/lib/targets';
import { isEmptyProject } from '../webview/model/empty';
import type { Project } from '../webview/model/types';
import { projectKey } from './explorerMemory';

/** The page that was open last, for each project: an address with permanent IDs, in the editor's workspace storage. */

interface Memory { get(key: string): unknown; update(key: string, value: unknown): unknown }

export class LastPlaces {
  private readonly waiting = new Map<string, PageAddress>();
  private timer?: ReturnType<typeof setTimeout>;

  constructor(private readonly memory: Memory, private readonly quietMs = 500) {}

  get(at: Location | undefined): unknown {
    const key = projectKey('place', at);
    return this.waiting.get(key) ?? this.memory.get(key);
  }

  /** Written a moment later, as going down a list opens one after the other. The next one does not put it off, as the editor may close at any time. */
  set(at: Location | undefined, page: PageAddress): void {
    this.waiting.set(projectKey('place', at), page);
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      for (const [key, value] of this.waiting) this.memory.update(key, value);
      this.waiting.clear();
    }, this.quietMs);
  }
}

const isText = (x: unknown): x is string | undefined => x === undefined || typeof x === 'string';

/**
 * Where to open a project, from what was kept. Nothing for one that is empty, which begins on the opening page, and for what
 * cannot be read. A record that is gone since leads to its screen.
 */
export function placeIn(p: Project | undefined, kept: unknown): PageAddress | undefined {
  if (!p || typeof kept !== 'object' || kept === null || isEmptyProject(p)) return undefined;
  const { screen, param, target } = kept as Record<string, unknown>;
  const known = SCREENS.find((s) => s.id === screen);
  if (!known || !isText(param)) return undefined;
  const whole = typeof target === 'object' && target !== null && Object.values(target).every(isText);
  const route = currentRoute(p, { screen: known.id, param, ...(whole ? { target: target as Target } : {}) });
  // Software goes by "FCC-A~ICD-SIG-0611", and a port by "FCC-A CAN1".
  const looks = [route.param, ...[/~.*$/s, / [^ ]*$/].map((end) => route.param?.replace(end, ''))].map((param) => missingParts(p, { ...route, param }));
  const gone = looks.find((x) => !x.some((y) => y.main)) ?? looks[0];
  const main = gone.some((x) => x.main);
  return { screen: route.screen, ...(route.param === undefined || main ? {} : { param: route.param }), ...(route.target && !gone.length ? { target: route.target as Record<string, string> } : {}) };
}
