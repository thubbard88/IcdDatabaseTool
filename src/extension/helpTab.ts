/** Where a how-to page is shown. No import of vscode, so that it is tested without it. */

const GROUPS = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth'];

interface Tab { label: string; input: unknown }
/** What is read of an editor group and its tabs. */
export interface Group<T extends Tab = Tab> {
  viewColumn: number;
  tabs: readonly T[];
}
export interface HelpPlan<T extends Tab = Tab> {
  /** Previews of the help that lie over the workbench. They are closed, as the page opens beside it. */
  close: T[];
  /** The column that has to be the active one before the command runs, and the command that makes it so. */
  first?: { column: number; command: string };
  show: 'markdown.showPreview' | 'markdown.showPreviewToSide';
}

const viewType = (t: Tab) => (t.input as { viewType?: string } | undefined)?.viewType ?? '';

/**
 * How to show a page in the one preview of the help. VS Code reads the column of neither the preview nor any other
 * webview: "showPreview" takes the column of the active text editor, and the first column where there is none, and that is
 * the workbench. "showPreviewToSide" takes the preview that is right of the active column. So a preview in the second
 * column or further on is reached from the column before it.
 */
export function helpPlan<T extends Tab>(groups: readonly Group<T>[], pages: readonly string[]): HelpPlan<T> {
  const isHelp = (t: T) => viewType(t).includes('markdown.preview') && pages.some((page) => t.label.endsWith(` ${page}`));
  const bench = groups.find((g) => g.tabs.some((t) => viewType(t).endsWith('icdWorkbench')))?.viewColumn;
  const from = (column: number) => (GROUPS[column - 1] ? { column, command: `workbench.action.focus${GROUPS[column - 1]}EditorGroup` } : undefined);
  const close = groups.filter((g) => g.viewColumn === bench).flatMap((g) => g.tabs.filter(isHelp));
  const at = groups.find((g) => g.viewColumn !== bench && g.tabs.some(isHelp))?.viewColumn;
  if (at === 1) return { close, first: from(1), show: 'markdown.showPreview' };
  if (at) return { close, first: from(at - 1), show: 'markdown.showPreviewToSide' };
  // Beside the workbench, so that a step can be read where it is done.
  return bench ? { close, first: from(bench), show: 'markdown.showPreviewToSide' } : { close, show: 'markdown.showPreview' };
}
