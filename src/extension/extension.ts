import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { ToHost, ToWebview } from '../storage/messages';
import type { ProjectRepository } from '../storage/repository';
import { dataFolder } from './dataFolder';
import { sampleProject } from '../webview/model/sample';
import type { Project } from '../webview/model/types';
import { JsonRepository } from './jsonRepository';
import { Sidebar } from './sidebar';

const SETTING = 'dataFolder';

/** The one place that chooses the storage backend. */
function openRepository(folder: vscode.Uri): ProjectRepository {
  return new JsonRepository(folder);
}

function currentFolder(): vscode.Uri | undefined {
  const setting = vscode.workspace.getConfiguration('icdWorkbench').get<string>(SETTING, 'icd');
  const workspace = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  const folder = dataFolder(setting, workspace, os.homedir());
  return folder ? vscode.Uri.file(folder) : undefined;
}

/** Opens the ICD Workbench webview. The UI itself is the React app in src/webview. */
export function activate(context: vscode.ExtensionContext): void {
  let panel: vscode.WebviewPanel | undefined;
  let repository: ProjectRepository | undefined;
  let watching: { dispose(): void } | undefined;

  /** The project as last loaded or saved, for the side bar. */
  let latest: Project | undefined;
  /** The panel's working copy while it has unsaved edits. */
  let unsaved: Project | undefined;
  /** Unsaved edits to put back when the panel is reopened. */
  let restore: Project | undefined;
  /** Screen to show once the panel has loaded. */
  let pending: { screen: string; param?: string } | undefined;

  const send = (message: ToWebview) => void panel?.webview.postMessage(message);

  const sidebar = new Sidebar(async () => {
    if (latest) return latest;
    try {
      const folder = currentFolder();
      latest = (folder ? await openRepository(folder).load() : undefined) ?? sampleProject();
    } catch {
      latest = sampleProject();
    }
    return latest;
  });
  const show = (project: Project | undefined) => {
    latest = project ?? sampleProject();
    sidebar.refresh();
  };

  /** Points storage at the configured folder and sends the webview what is there. */
  const connect = async () => {
    watching?.dispose();
    const folder = currentFolder();
    repository = folder ? openRepository(folder) : undefined;
    watching = repository?.watch?.((project) => { show(project); send({ type: 'project', project, folder: folder?.fsPath }); });
    try {
      if (!repository) send({ type: 'error', message: 'No data folder. Run "ICD Workbench: Choose Data Folder" to save changes; until then edits are kept in memory only.' });
      const project = await repository?.load();
      show(project);
      send({ type: 'project', project, folder: folder?.fsPath });
    } catch (e) {
      send({ type: 'error', message: (e as Error).message });
    }
  };

  const open = (screen?: string, param?: string) => {
    const route = typeof screen === 'string' ? { screen, param } : undefined;
    if (panel) {
      panel.reveal();
      if (route) send({ type: 'navigate', ...route });
      return;
    }
    pending = route;
    const root = vscode.Uri.joinPath(context.extensionUri, 'dist', 'webview');
    panel = vscode.window.createWebviewPanel('icdWorkbench', 'ICD Workbench', vscode.ViewColumn.One, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [root],
    });
    const view = panel.webview;
    view.onDidReceiveMessage(async (message: ToHost) => {
      try {
        if (message.type === 'ready') {
          await connect();
          if (restore) send({ type: 'restore', project: restore });
          restore = undefined;
          if (pending) send({ type: 'navigate', ...pending });
          pending = undefined;
        } else if (message.type === 'save') {
          await repository?.save(message.project);
          unsaved = undefined;
          show(message.project);
        } else if (message.type === 'draft') {
          unsaved = message.project;
        }
        else if (message.type === 'export') {
          const base = vscode.workspace.workspaceFolders?.[0]?.uri ?? vscode.Uri.file(os.homedir());
          const target = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.joinPath(base, message.name), title: 'Save ' + message.name });
          if (target) await vscode.workspace.fs.writeFile(target, new TextEncoder().encode(message.text));
        }
      } catch (e) {
        send({ type: 'error', message: (e as Error).message });
      }
    });
    view.html = html(view, root);
    panel.onDidDispose(async () => {
      const draft = unsaved;
      const store = repository;
      watching?.dispose();
      watching = undefined;
      repository = undefined;
      panel = undefined;
      unsaved = undefined;
      if (!draft) return;
      // A webview panel cannot refuse to close, so ask straight afterwards; nothing is lost until an answer is given.
      const choice = await vscode.window.showWarningMessage(
        'The ICD Workbench was closed with unsaved changes.',
        { modal: true, detail: 'Save writes them to the data folder. Reopen puts them back in the workbench, still unsaved. Cancel discards them.' },
        'Save', 'Reopen',
      );
      if (choice === 'Save') {
        try {
          if (!store) throw new Error('No data folder is set. Reopening the workbench instead.');
          await store.save(draft);
          show(draft);
        } catch (e) {
          void vscode.window.showErrorMessage(`ICD Workbench: could not save. ${(e as Error).message}`);
          restore = draft;
          open();
        }
      } else if (choice === 'Reopen') {
        restore = draft;
        open();
      }
    }, null, context.subscriptions);
  };

  // A visible way in, so the workbench does not depend on knowing the command name.
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 0);
  status.text = '$(circuit-board) ICD Workbench';
  status.tooltip = 'Open the ICD Workbench';
  status.command = 'icdWorkbench.open';
  status.show();

  context.subscriptions.push(
    status,
    vscode.window.registerTreeDataProvider('icdWorkbench.explorer', sidebar),
    vscode.commands.registerCommand('icdWorkbench.refresh', () => { latest = undefined; sidebar.refresh(); }),
    vscode.commands.registerCommand('icdWorkbench.open', open),

    vscode.commands.registerCommand('icdWorkbench.chooseDataFolder', async () => {
      const picked = await vscode.window.showOpenDialog({
        canSelectFiles: false, canSelectFolders: true, canSelectMany: false,
        defaultUri: currentFolder() ?? vscode.workspace.workspaceFolders?.[0]?.uri,
        openLabel: 'Use for ICD data',
        title: 'Folder that holds the ICD data files',
      });
      if (!picked?.[0]) return;
      const workspace = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      const chosen = picked[0].fsPath;
      // Inside the workspace, store a relative path so the setting works for everyone who clones it.
      const inside = workspace && (chosen === workspace || chosen.startsWith(workspace + path.sep));
      const value = inside ? path.relative(workspace, chosen) || '.' : chosen;
      const target = workspace ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
      await vscode.workspace.getConfiguration('icdWorkbench').update(SETTING, value, target);
      // Show the result: open the workbench, or bring it forward if it is already open.
      open();
    }),

    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!e.affectsConfiguration('icdWorkbench.' + SETTING)) return;
      latest = undefined;
      sidebar.refresh();
      if (panel) void connect();
    }),
  );
}

export function deactivate(): void {}

function html(webview: vscode.Webview, root: vscode.Uri): string {
  const asset = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(root, 'assets', name)).toString();
  const nonce = Array.from({ length: 32 }, () => Math.floor(Math.random() * 36).toString(36)).join('');
  const csp = [
    "default-src 'none'",
    `style-src ${webview.cspSource} 'unsafe-inline'`,
    `font-src ${webview.cspSource} data:`,
    `img-src ${webview.cspSource} data:`,
    `script-src 'nonce-${nonce}'`,
  ].join('; ');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ICD Workbench</title>
<link rel="stylesheet" href="${asset('index.css')}">
</head>
<body>
<div id="root"></div>
<script type="module" nonce="${nonce}" src="${asset('index.js')}"></script>
</body>
</html>`;
}
