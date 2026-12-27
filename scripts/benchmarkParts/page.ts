import type { Project } from '../../src/core/model/types';
import { named } from '../../src/core/stored/names';
import { received, toSend } from '../../src/core/stored/records';
import type { ToHost, ToWebview } from '../../src/storage/messages';
import { fromHost, HandOver, putTogether } from '../../src/webview/model/handOver';
import * as copy from '../../src/webview/model/workingCopy';

const ABOUT = { kind: 'folder' };

/** As the extension sends it to the page, and as text on the way, as between a webview and VS Code. */
export const asText = (m: ToWebview): string => JSON.stringify('project' in m && m.project ? { ...m, project: toSend(m.project as Project) } : m);

/** The page without a screen: the working copy, what it hands to the host, and what it makes of the answers. Not in it: what VS Code does itself, and drawing. */
export class Page {
  state!: copy.State;
  private readonly over: HandOver;

  constructor(private readonly post: (text: string) => void) {
    this.over = new HandOver((m: ToHost) => this.post(JSON.stringify(m)));
  }

  edit(change: (p: Project) => Project): void {
    const made = copy.edit(this.state, change, ABOUT);
    if ('refused' in made) throw new Error(made.refused);
    this.state = made.state;
  }
  /** Tells the host of the edits, as the page does after each. */
  tell(): void {
    this.hand('draft');
  }
  save(): void {
    const next = copy.startSave(this.state, ABOUT);
    if (!next?.saving) throw new Error('The page would not save.');
    this.state = next;
    this.hand('save');
  }
  private hand(type: 'draft' | 'save'): void {
    const { session, version, base, working, saved } = this.state;
    this.over.send({ type, session, version, base }, working, saved);
  }

  /** What the host said. Gives how the save ended, when it is about that. */
  hear(text: string): 'opened' | 'saved' | 'refused' | undefined {
    const m = JSON.parse(text) as ToWebview;
    if (m.type === 'project') {
      const got = m.set !== undefined ? fromHost(copy.versionsHeld(this.state), m.set, m.lastChanged) : m.project && received(m.project);
      if (!got) throw new Error(m.set !== undefined ? 'The page could not use what the host sent.' : 'Nothing is stored.');
      const disk = named(got);
      if (m.reason === 'load') { this.state = copy.open(disk, { session: m.session, base: m.revision }).state; return 'opened'; }
      this.go(copy.arrived(this.state, { disk, revision: m.revision }, ABOUT));
      return undefined;
    }
    if (m.type === 'wanted') throw new Error('The host could not use what the page sent.');
    if (m.type === 'error') throw new Error(m.message);
    if (m.type === 'saved') {
      const all = m.onTop && putTogether(this.state.saving!.project, m.onTop, m.lastChanged);
      if (m.onTop && !all) throw new Error('The page could not use what the host sent.');
      this.over.heard(m.session, m.no);
      this.go(copy.confirmed(this.state, { ...m, stored: m.stored && named(received(m.stored)), onTop: m.onTop && { ...m.onTop, project: named(all!) } }, ABOUT));
      return 'saved';
    }
    if (m.type === 'conflict') {
      const got = m.set !== undefined ? fromHost(copy.versionsHeld(this.state), m.set, m.lastChanged) : m.project && received(m.project);
      if (!got) throw new Error('The page could not use what the host sent.');
      this.go(copy.overtaken(this.state, { disk: named(got), revision: m.revision }, ABOUT, m.why));
      return 'refused';
    }
    if (m.type === 'saveFailed') {
      if (!/Another program is saving/.test(m.message)) throw new Error(m.message);
      this.go(copy.failed(this.state, m.message, m.unsure, ABOUT));
      return 'refused';
    }
    return undefined;
  }
  private go({ state, then }: copy.Step): void {
    this.state = state;
    if (then) this.go(copy.arrived(this.state, then, ABOUT));
  }
}
