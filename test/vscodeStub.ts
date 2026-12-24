/** Just enough of the VS Code API for the side bar's provider. */
export class TreeItem { constructor(public label: string, public collapsibleState: number) {} }
export const TreeItemCollapsibleState = { None: 0, Collapsed: 1, Expanded: 2 };
export class ThemeIcon { constructor(public id: string) {} }
export class EventEmitter { event = () => ({ dispose() {} }); fire() {} }
export const commands = { executeCommand: async (..._args: unknown[]) => undefined };
