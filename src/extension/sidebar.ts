import * as vscode from 'vscode';
import type { Project } from '../webview/model/types';
import { sidebarTree, type Node } from './sidebarTree';

export class Sidebar implements vscode.TreeDataProvider<Node> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;

  /** Set once the view exists. */
  view?: vscode.TreeView<Node>;
  /** The way up from every item handed out, by ID: a refresh makes new items, and the IDs stay. */
  private readonly parents = new Map<string, Node | undefined>();
  private readonly known = new Map<string, Node>();

  constructor(private readonly project: () => Promise<Project | undefined>) {}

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
    if (node.icon) item.iconPath = new vscode.ThemeIcon(node.icon);
    if (node.open) item.command = { command: 'icdWorkbench.openItem', title: 'Open', arguments: [node.id, node.open.screen, node.open.param, node.open.target] };
    return item;
  }

  async getChildren(node?: Node): Promise<Node[]> {
    const children = node ? node.children?.() ?? [] : sidebarTree(await this.project());
    for (const child of children) {
      this.parents.set(child.id, node && this.known.get(node.id));
      this.known.set(child.id, child);
    }
    return children;
  }

  getParent(node: Node): Node | undefined {
    return this.parents.get(node.id);
  }

  /** Selects an item, gives the tree the focus and opens it, as a click on it does. Already open stays open. */
  async show(id: string): Promise<void> {
    const node = this.known.get(id);
    if (!node || !this.view) return;
    await this.view.reveal(node, { select: true, focus: true, expand: !!node.children });
    // The panel can take the focus when it has loaded, after the item was shown: ask for it back.
    await vscode.commands.executeCommand('icdWorkbench.explorer.focus');
  }

  /** Selects an item that may never have been opened, and leaves the focus where it is. Does nothing when there is no such item. */
  async select(id: string): Promise<void> {
    let node: Node | undefined;
    // The ID of an item starts with that of the one it is under.
    do node = (await this.getChildren(node)).find((n) => id === n.id || id.startsWith(`${n.id}/`));
    while (node && node.id !== id);
    if (node) await this.view?.reveal(node, { select: true, focus: false, expand: false });
  }
}
