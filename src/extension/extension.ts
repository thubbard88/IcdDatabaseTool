import * as vscode from 'vscode';
import type { ToHost, ToWebview } from '../storage/messages';
import type { ProjectRepository } from '../storage/repository';
import { JsonRepository } from './jsonRepository';

/** Folder in the workspace that holds the project files. */
const FOLDER = 'icd';

/** The one place that chooses the storage backend. */
function openRepository(workspace: vscode.Uri): ProjectRepository {
  return new JsonRepository(vscode.Uri.joinPath(workspace, FOLDER));
}

/** Opens the ICD Workbench webview. The UI itself is the React app in src/webview. */
export function activate(context: vscode.ExtensionContext): void {
  let panel: vscode.WebviewPanel | undefined;

  context.subscriptions.push(
    vscode.commands.registerCommand('icdWorkbench.open', () => {
      if (panel) {
        panel.reveal();
        return;
      }
      const root = vscode.Uri.joinPath(context.extensionUri, 'dist', 'webview');
      panel = vscode.window.createWebviewPanel('icdWorkbench', 'ICD Workbench', vscode.ViewColumn.One, {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [root],
      });
      const view = panel.webview;
      const send = (message: ToWebview) => void view.postMessage(message);
      const workspace = vscode.workspace.workspaceFolders?.[0]?.uri;
      const repository = workspace ? openRepository(workspace) : undefined;
      const watching = repository?.watch?.((project) => send({ type: 'project', project, folder: FOLDER }));

      view.onDidReceiveMessage(async (message: ToHost) => {
        try {
          if (message.type === 'ready') {
            if (!repository) send({ type: 'error', message: 'Open a folder to save changes. Edits are kept in memory only.' });
            send({ type: 'project', project: await repository?.load(), folder: FOLDER });
          } else if (message.type === 'save') {
            await repository?.save(message.project);
          }
        } catch (e) {
          send({ type: 'error', message: (e as Error).message });
        }
      });
      view.html = html(view, root);
      panel.onDidDispose(() => { watching?.dispose(); panel = undefined; }, null, context.subscriptions);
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
    `font-src ${webview.cspSource}`,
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
