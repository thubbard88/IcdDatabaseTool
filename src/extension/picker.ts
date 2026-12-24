import * as vscode from 'vscode';
import type { Answers } from './find';

type Item<T> = vscode.QuickPickItem & { value?: T };

/**
 * A Quick Pick that shows just what it is given, in that order. Left to itself it hides what does not match its own
 * reading of what was typed, and puts matches in the label first. `alwaysShow` stops the one. For the other there is
 * only a property that is not in the API: an editor without it still shows every row, though perhaps in another order.
 */
export function pick<T>(title: string, placeholder: string, answers: (text: string) => Answers<T>): Promise<T | undefined> {
  return new Promise((resolve) => {
    const box = vscode.window.createQuickPick<Item<T>>();
    (box as unknown as { sortByLabel: boolean }).sortByLabel = false;
    box.placeholder = placeholder;
    // So that the letters that were found are marked in every part.
    box.matchOnDescription = true;
    box.matchOnDetail = true;
    const show = (text: string) => {
      const { rows, note, none } = answers(text);
      box.title = note ? `${title} · ${note}` : title;
      box.items = rows.length
        ? rows.map((r) => ({ label: r.label, description: r.description, detail: r.detail, ...(r.icon ? { iconPath: new vscode.ThemeIcon(r.icon) } : {}), alwaysShow: true, value: r.value }))
        : [{ label: `Nothing matches "${text.trim()}"`, detail: `${none ?? ''} Press Enter to clear the box.`.trim(), iconPath: new vscode.ThemeIcon('search-stop'), alwaysShow: true }];
    };
    let chosen: T | undefined;
    box.onDidChangeValue(show);
    box.onDidAccept(() => {
      const [item] = box.selectedItems;
      if (!item) return;
      if (item.value === undefined) {
        box.value = '';
        show('');
        return;
      }
      chosen = item.value;
      box.hide();
    });
    box.onDidHide(() => {
      box.dispose();
      resolve(chosen);
    });
    show('');
    box.show();
  });
}
