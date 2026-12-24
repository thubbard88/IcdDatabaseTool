import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { ToHost, ToWebview } from '../storage/messages';
import { JsonRepository } from '../storage/jsonRepository';
import { checked } from '../storage/checked';
import { labelOf, sameLocation, type Location } from '../storage/location';
import type { ProjectRepository } from '../storage/repository';
import { dataFolder } from './dataFolder';
import { emptyProject } from '../webview/model/empty';
import type { Project } from '../webview/model/types';
import { nameProblem } from '../webview/lib/people';
import { exportFile } from './exportFile';
import { SessionHost } from './session';
import { Sidebar } from './sidebar';
import { gitUserName, UserName } from './userName';

const SETTING = 'dataFolder';
const NAME_SETTING = 'userName';

/** The one place that chooses the storage backend. */
function backend(at: Location): ProjectRepository {
  switch (at.kind) {
    case 'folder': return new JsonRepository(at.path, { watchFolder });
  }
}

/** Everything the extension reads or writes goes through here, and so through the checks. */
const openRepository = (at: Location) => checked(backend(at));

function watchFolder(folder: string, onEvent: () => void): vscode.Disposable {
  const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(folder), '*.json'));
  watcher.onDidChange(onEvent);
  watcher.onDidCreate(onEvent);
  watcher.onDidDelete(onEvent);
  return watcher;
}

/** Name of the account on this computer. Only ever proposed, never recorded unasked. */
function computerName(): string | undefined {
  try {
    return os.userInfo().username || undefined;
  } catch {
    return undefined;
  }
}

/** The Git that the editor uses, which is not always the one on the path. */
function gitPath(): string | undefined {
  try {
    return (vscode.extensions.getExtension('vscode.git')?.exports as { getAPI(version: 1): { git: { path: string } } } | undefined)?.getAPI(1).git.path;
  } catch {
    return undefined; // Git is switched off in the editor.
  }
}

const names = () => new UserName({
  setting: () => vscode.workspace.getConfiguration('icdWorkbench').get<string>(NAME_SETTING),
  git: () => gitUserName([currentFolder(), vscode.workspace.workspaceFolders?.[0]?.uri.fsPath, os.homedir()], gitPath()),
  computer: computerName,
  ask: async (proposal) => vscode.window.showInputBox({
    title: 'ICD Workbench: your name', prompt: 'Recorded with every change you save, and kept in your own settings. Others on the project can see it. It is not checked.',
    value: proposal, ignoreFocusOut: true, validateInput: (text) => nameProblem(text),
  }),
  keep: async (name) => vscode.workspace.getConfiguration('icdWorkbench').update(NAME_SETTING, name, vscode.ConfigurationTarget.Global),
});

function currentFolder(): string | undefined {
  const setting = vscode.workspace.getConfiguration('icdWorkbench').get<string>(SETTING, 'icd');
  const workspace = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  return dataFolder(setting, workspace, os.homedir());
}

/** Where the settings say the project is kept. A backend of another kind reads its own setting here. */
function currentLocation(): Location | undefined {
  const path = currentFolder();
  return path === undefined ? undefined : { kind: 'folder', path };
}

/** Opens the ICD Workbench webview. The UI itself is the React app in src/webview. */
export function activate(context: vscode.ExtensionContext): void {
  let panel: vscode.WebviewPanel | undefined;
  /** The project as last loaded or saved, for the side bar. */
  let latest: Project | undefined;
  /** Screen to show once the panel has loaded. */
  let pending: { screen: string; param?: string } | undefined;

  const send = (message: ToWebview) => void panel?.webview.postMessage(message);

  const person = names();
  const sayName = () => send({ type: 'user', user: person.known });

  const sidebar = new Sidebar(async () => {
    if (latest) return latest;
    try {
      const at = currentLocation();
      latest = (at ? (await openRepository(at).load())?.project : undefined) ?? emptyProject();
      return latest;
    } catch {
      // Not an empty project: there is data that cannot be read. Not remembered, so the next refresh tries again.
      return undefined;
    }
  });

  const host = new SessionHost(openRepository, {
    post: send,
    ask: async (message, detail, ...choices) => vscode.window.showWarningMessage(message, { modal: true, detail }, ...choices),
    error: (message) => void vscode.window.showErrorMessage(`ICD Workbench: ${message}`),
    show: (project) => {
      latest = project ?? emptyProject();
      sidebar.refresh();
    },
    reopen: () => open(),
  }, person);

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
          await person.refresh();
          await host.start(currentLocation());
          if (pending) send({ type: 'navigate', ...pending });
          pending = undefined;
        } else if (message.type === 'name') {
          await (message.name === undefined ? person.change() : person.set(message.name));
          sayName();
        } else if (message.type === 'export' || message.type === 'exportBytes') {
          const base = vscode.workspace.workspaceFolders?.[0]?.uri ?? vscode.Uri.file(os.homedir());
          const answer = await exportFile(message, {
            choose: async (name) => vscode.window.showSaveDialog({ defaultUri: vscode.Uri.joinPath(base, name), title: 'Save ' + name }),
            write: async (target, bytes) => vscode.workspace.fs.writeFile(target, bytes),
          });
          if (answer) send(answer);
        } else {
          await host.receive(message);
        }
      } catch (e) {
        send({ type: 'error', message: (e as Error).message });
      }
    });
    view.html = html(view, root);
    panel.onDidDispose(() => {
      panel = undefined;
      void host.closed();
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
    vscode.commands.registerCommand('icdWorkbench.refresh', () => { latest = undefined; sidebar.refresh(); if (panel) void host.refresh(); }),
    vscode.commands.registerCommand('icdWorkbench.open', open),

    vscode.commands.registerCommand('icdWorkbench.chooseDataFolder', async () => {
      const picked = await vscode.window.showOpenDialog({
        canSelectFiles: false, canSelectFolders: true, canSelectMany: false,
        defaultUri: currentFolder() ? vscode.Uri.file(currentFolder()!) : vscode.workspace.workspaceFolders?.[0]?.uri,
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
      // Change over first. The setting follows only if that worked, so it never points somewhere the workbench is not.
      if (panel && !(await host.switchTo({ kind: 'folder', path: chosen }))) return;
      await vscode.workspace.getConfiguration('icdWorkbench').update(SETTING, value, target);
      // Show the result: open the workbench, or bring it forward if it is already open.
      open();
    }),

    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('icdWorkbench.' + NAME_SETTING)) void person.refresh().then(sayName);
      if (!e.affectsConfiguration('icdWorkbench.' + SETTING)) return;
      latest = undefined;
      sidebar.refresh();
      const at = currentLocation();
      if (!panel || sameLocation(at, host.location)) return;
      void host.switchTo(at).then((moved) => {
        if (!moved) void vscode.window.showWarningMessage(`ICD Workbench: still using ${host.location ? labelOf(host.location) : 'no folder'}, although the setting now names ${at ? labelOf(at) : 'no folder'}.`);
      });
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
