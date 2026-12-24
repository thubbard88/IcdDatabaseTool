/** Just enough of the VS Code API for the side bar's provider and the picker. */
export class TreeItem { constructor(public label: string, public collapsibleState: number) {} }
export const TreeItemCollapsibleState = { None: 0, Collapsed: 1, Expanded: 2 };
export class ThemeIcon { constructor(public id: string) {} }
export class EventEmitter {
  private listeners: ((e: unknown) => void)[] = [];
  event = (f: (e: unknown) => void) => { this.listeners.push(f); return { dispose() {} }; };
  fire(e?: unknown) { for (const f of this.listeners) f(e); }
}
export const commands = { executeCommand: async (..._args: unknown[]) => undefined };
export class ThemeColor { constructor(public id: string) {} }
export class FileDecoration { constructor(public badge?: string, public tooltip?: string, public color?: ThemeColor) {} }
export const Uri = { parse: (value: string) => { const [scheme, path] = value.split(':'); return { scheme, path }; } };

/** A Quick Pick with nobody in front of it: a test types, chooses and dismisses through these. */
export class QuickPickStub {
  title = ''; placeholder = ''; value = ''; items: Record<string, unknown>[] = []; selectedItems: Record<string, unknown>[] = []; sortByLabel = true; shown = false; disposed = false;
  private on: Record<string, (x: never) => void> = {};
  onDidChangeValue(f: (x: string) => void) { this.on.value = f; }
  onDidAccept(f: () => void) { this.on.accept = f; }
  onDidHide(f: () => void) { this.on.hide = f; }
  show() { this.shown = true; }
  hide() { this.shown = false; this.on.hide(undefined as never); }
  dispose() { this.disposed = true; }
  type(text: string) { this.value = text; this.on.value(text as never); }
  accept(item = this.items[0]) { this.selectedItems = item ? [item] : []; this.on.accept(undefined as never); }
}
export const boxes: QuickPickStub[] = [];
export const window = { createQuickPick: () => { boxes.push(new QuickPickStub()); return boxes[boxes.length - 1]; } };
