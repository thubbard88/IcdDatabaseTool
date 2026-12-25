import * as vscode from 'vscode';
import { named } from '../storage/names';
import { historyWaits, stepHistory } from '../webview/lib/checks';
import type { Project } from '../webview/model/types';
import { countText, indexFindings, keyOf, type FindingIndex, type Ref } from './explorerFindings';
import { EMPTY, clearRecent, pin, touch, unpin, type Memory } from './explorerMemory';
import { sidebarTree, type Node } from './sidebarTree';

/** Where what is pinned and recent is kept, for the project that is open. */
export interface Remember {
  read(): Memory;
  write(memory: Memory): void;
}

/** The checks run this long after the tree was shown, so that showing it never waits for them. */
const AFTER_MS = 400;

/** The pauses before an item that was not selected is selected again. */
const AGAIN_MS = [200, 400, 800, 1600];

export class Sidebar implements vscode.TreeDataProvider<Node>, vscode.FileDecorationProvider {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly decorated = new vscode.EventEmitter<vscode.Uri[] | undefined>();
  readonly onDidChangeFileDecorations = this.decorated.event;

  /** Set once the view exists. */
  view?: vscode.TreeView<Node>;
  /** The way up from every item handed out, by ID: a refresh makes new items, and the IDs stay. */
  private readonly parents = new Map<string, Node | undefined>();
  private readonly known = new Map<string, Node>();
  /** What the checks found, for the project object it was worked out for. A new revision is a new object. */
  private checked?: { project: Project; index: FindingIndex };
  private scheduled?: { project: Project; timer: ReturnType<typeof setTimeout> };
  /** Counts what was asked to be selected, so that an earlier request does not come back over a later one. */
  private asked = 0;

  constructor(
    private readonly project: () => Promise<Project | undefined>,
    private readonly remember: Remember = { read: () => EMPTY, write: () => undefined },
    private readonly check: (project: Project) => FindingIndex = (p) => indexFindings(named(p)),
  ) {}

  refresh(): void {
    this.changed.fire();
  }

  getTreeItem(node: Node): vscode.TreeItem {
    const state = !node.children ? vscode.TreeItemCollapsibleState.None
      : node.expanded ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed;
    const item = new vscode.TreeItem(node.label, state);
    item.id = node.id;
    item.description = node.description;
    item.tooltip = node.tooltip;
    item.contextValue = this.contextOf(node);
    if (node.icon) item.iconPath = new vscode.ThemeIcon(node.icon);
    if (node.counts) item.resourceUri = vscode.Uri.parse(`icd-explorer:/${encodeURIComponent(node.id)}`);
    if (node.open) item.command = { command: 'icdWorkbench.openItem', title: 'Open', arguments: [node.id, node.open.screen, node.open.param, node.open.target] };
    return item;
  }

  /** What the menus ask about an item: what it is, whether it is pinned, whether the checks found something. */
  private contextOf(node: Node): string {
    // Padded, so that a menu can ask for a word with spaces round it.
    return ' ' + [
      // Pinned and unpinned as any record. The menu has no Add, Edit or Delete for these.
      node.ref && `${node.ref.kind === 'definition' || node.ref.kind === 'interface' ? 'shared' : 'record'} kind-${node.ref.kind} ${node.pinned ? 'pinned' : 'unpinned'}`,
      node.adds && `heading kind-${node.adds}`,
      node.counts && 'findings',
      node.id === 'recent' && 'recent',
    ].filter(Boolean).join(' ') + ' ';
  }

  provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
    if (uri.scheme !== 'icd-explorer') return undefined;
    const counts = this.known.get(decodeURIComponent(uri.path.slice(1)))?.counts;
    if (!counts || !(counts.errors + counts.warnings)) return undefined;
    const n = counts.errors + counts.warnings;
    return new vscode.FileDecoration(n > 9 ? '9+' : String(n), countText(counts), new vscode.ThemeColor(counts.errors ? 'list.errorForeground' : 'list.warningForeground'));
  }

  async getChildren(node?: Node): Promise<Node[]> {
    let children: Node[];
    if (node) children = node.children?.() ?? [];
    else {
      const project = await this.project();
      const memory = this.remember.read();
      children = sidebarTree(project, { pinned: memory.pinned, recent: memory.recent, findings: project && this.checked?.project === project ? this.checked.index : undefined });
      if (project) this.later(project);
    }
    for (const child of children) {
      this.parents.set(child.id, node && this.known.get(node.id));
      this.known.set(child.id, child);
    }
    return children;
  }

  /** Runs the checks once for this revision of the project, after the tree is on the screen, and shows what they found. */
  private later(project: Project): void {
    if (this.checked?.project === project || this.scheduled?.project === project) return;
    if (this.scheduled) clearTimeout(this.scheduled.timer);
    const work = () => {
      try {
        if (historyWaits(project)) {
          stepHistory(project);
          this.scheduled = { project, timer: setTimeout(work) };
          return;
        }
        this.scheduled = undefined;
        const index = this.check(project);
        this.checked = { project, index };
        const total = index.total.errors + index.total.warnings;
        if (this.view) this.view.badge = total ? { value: total, tooltip: countText(index.total) } : undefined;
        this.changed.fire();
        this.decorated.fire(undefined);
      } catch {
        // The checks are an addition: a project they cannot read still shows its tree.
        this.scheduled = undefined;
      }
    };
    this.scheduled = { project, timer: setTimeout(work, AFTER_MS) };
  }

  getParent(node: Node): Node | undefined {
    return this.parents.get(node.id);
  }

  /** The record an item stands for. */
  refOf(id: string): Ref | undefined {
    return this.known.get(id)?.ref;
  }

  nodeOf(id: string): Node | undefined {
    return this.known.get(id);
  }

  /** Pinned or not, and which records were opened last. Kept for the project that is open. */
  private change(f: (m: Memory) => Memory): void {
    this.remember.write(f(this.remember.read()));
    this.refresh();
  }
  pin(r: Ref): void { this.change((m) => pin(m, r)); }
  unpin(r: Ref): void { this.change((m) => unpin(m, r)); }
  /** Puts the record first in Recent and draws the tree again. The item that was clicked keeps its ID, so it stays selected where it is. */
  opened(r: Ref): void { this.change((m) => touch(m, r)); }
  clearRecent(): void { this.change(clearRecent); }
  isPinned(r: Ref): boolean { return this.remember.read().pinned.some((x) => keyOf(x) === keyOf(r)); }

  /** Selects an item, gives the tree the focus and opens it, as a click on it does. Already open stays open. */
  async show(id: string): Promise<void> {
    const node = this.known.get(id);
    if (!node || !this.view) return;
    this.asked++;
    await this.view.reveal(node, { select: true, focus: true, expand: !!node.children });
    // The panel can take the focus when it has loaded, after the item was shown: ask for it back.
    await vscode.commands.executeCommand('icdWorkbench.explorer.focus');
  }

  /** Selects an item that may never have been opened, and leaves the focus where it is. Does nothing when there is no such item. */
  async select(id: string): Promise<void> {
    // The ID of an item starts with that of the one it is under. A heading that only groups others is looked through.
    const find = async (parent?: Node): Promise<Node | undefined> => {
      for (const n of await this.getChildren(parent)) {
        if (n.id === id) return n;
        if (id.startsWith(`${n.id}/`)) return find(n);
        if (n.group) { const inside = await find(n); if (inside) return inside; }
      }
      return undefined;
    };
    const { view } = this;
    if (!view) return;
    const mine = ++this.asked;
    const selected = () => view.selection.map((n) => n.id).join();
    const before = selected();
    // An editor that is drawing the tree again at that moment, as when the workbench has just loaded, selects nothing and
    // does not say so, or says that it cannot find the item. So look at what is selected, and ask again.
    for (const pause of [...AGAIN_MS, undefined]) {
      const node = await find();
      if (!node || mine !== this.asked) return;
      try {
        await view.reveal(node, { select: true, focus: false, expand: false });
      } catch (e) {
        if (pause === undefined) throw e;
      }
      // Done, or the user has selected another item or closed the side bar meanwhile.
      if (pause === undefined || selected() !== before || selected() === id || !view.visible) return;
      await new Promise((go) => setTimeout(go, pause));
      if (mine !== this.asked || selected() !== before || !view.visible) return;
    }
  }
}
