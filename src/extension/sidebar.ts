import * as vscode from 'vscode';
import type { Project } from '../webview/model/types';
import { sidebarTree, type Node } from './sidebarTree';

export class Sidebar implements vscode.TreeDataProvider<Node> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;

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
    if (node.open) item.command = { command: 'icdWorkbench.open', title: 'Open', arguments: [node.open.screen, node.open.param, node.open.target] };
    return item;
  }

  async getChildren(node?: Node): Promise<Node[]> {
    return node ? node.children?.() ?? [] : sidebarTree(await this.project());
  }
}
