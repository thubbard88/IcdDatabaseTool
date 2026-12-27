/** Where a how-to page is shown. No import of vscode, so that it is tested without it. */

const GROUPS = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth'];

/** What is read of an editor group and its tabs. */
export interface Group {
  viewColumn: number;
  tabs: readonly { label: string; input: unknown }[];
}

/**
 * The commands that show a page. Where a preview of a help page is open already, its column is taken: beside the column
 * that has the focus would be one more column each time the help is asked for from the help.
 */
export function showHelp(groups: readonly Group[], pages: readonly string[], workbenchOpen: boolean): string[] {
  const at = groups.find((g) => g.tabs.some((t) => (t.input as { viewType?: string } | undefined)?.viewType?.includes('markdown.preview')
    && pages.some((page) => t.label.endsWith(` ${page}`))));
  const group = at && GROUPS[at.viewColumn - 1];
  if (group) return [`workbench.action.focus${group}EditorGroup`, 'markdown.showPreview'];
  // Beside the workbench, so that a step can be read where it is done.
  return [workbenchOpen ? 'markdown.showPreviewToSide' : 'markdown.showPreview'];
}
