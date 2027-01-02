import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { Handover, ToHost, ToWebview } from '../storage/messages';
import { fromText } from '../core/delta';
import { helpPlan } from './helpTab';
import { markRun, type Mark } from './alive';
import { JsonRepository } from '../storage/jsonRepository';
import { watchPattern } from '../storage/layout';
import { checked } from '../storage/checked';
import { inMemory } from '../storage/inMemory';
import { sameObjects } from '../storage/sameObjects';
import { toSend } from '../core/stored/records';
import type { StoredProject } from '../core/stored/storedProject';
import { labelOf, sameLocation, type DatabaseLocation, type Location } from '../storage/location';
import type { Encryption } from '../storage/postgresDriver';
import { PostgresRepository } from '../storage/postgresRepository';
import type { ProjectRepository } from '../storage/repository';
import { askForDatabase, connectTo, databaseLocation, type Questions, type Surroundings } from './database';
import { dataFolder } from './dataFolder';
import { copySample, earlierCopy, SAMPLE } from './sample';
import { HELP_PAGES, isHelpPage, type HelpPage } from '../webview/lib/help';
import { Find, type Shown } from './find';
import { pick } from './picker';
import type { Place } from '../core/objectIndex';
import { emptyProject } from '../core/model/empty';
import type { Project } from '../core/model/types';
import { nameProblem } from '../core/people';
import { sumWith } from '../core/sha256';
import { exportFile } from './exportFile';
import { noLinks } from './notice';
import { workbenchPage } from './page';
import { Pictures } from './pictures';
import { BlockSources, type SourceSpot } from './blockSources';
import { RequirementFiles } from './requirements';
import { Places } from './places';
import { KeptEdits } from './keptEdits';
import { LastPlaces } from './lastPlace';
import { savingNotice } from './savingNotice';
import { SessionHost } from './session';
import { EMPTY, memoryKey, readMemory } from './explorerMemory';
import type { Node } from './sidebarTree';
import { Sidebar, type Remember } from './sidebar';
import { actionFor, actionMessage, type Action, type Asked } from './explorerActions';
import { gitUserName, UserName } from './userName';

const SETTING = 'dataFolder';
const settings = () => vscode.workspace.getConfiguration('icdWorkbench');
const NAME_SETTING = 'userName';
const SIGNAL_DRAFT = 'signalDraft';
/** The folders of generated files that the person has agreed to write into. */
const WRITTEN_INTO = 'blocksWrittenInto';
/** Run by the link on a page that is cut off, and not offered anywhere else. */
const TAKE_OVER = 'icdWorkbench.takeOver';
/** Of the workbench, as they are now. */
const ourTabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => t.input instanceof vscode.TabInputWebview && t.input.viewType.endsWith('icdWorkbench'));

/** No Cancel: a project half in one form and half in another is no use, and an interrupted save is finished at the next opening. */
const noticeOf = (what: Parameters<typeof savingNotice>[1]) => savingNotice((title, work) => void vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `ICD Workbench: ${title}`, cancellable: false },
  (progress) => work((message, increment) => progress.report({ message, increment }))), what);

/** The one place that chooses the storage backend. */
function backend(at: Location, around: Surroundings): ProjectRepository<StoredProject> {
  switch (at.kind) {
    case 'folder': return new JsonRepository(at.path, { watchFolder, finishing: () => noticeOf('finishing') });
    case 'postgres': return new PostgresRepository(at.project, { connect: () => connectTo(at, around), user: at.user });
  }
}

function surroundings(secrets: vscode.SecretStorage): Surroundings {
  return {
    secrets,
    trusted: () => vscode.workspace.isTrusted,
    // Both settings can only be made for the machine, so that a workspace cannot weaken the connection.
    security: async () => {
      const file = dataFolder(settings().get<string>('postgresCertificate', ''), undefined, os.homedir());
      const encryption = settings().get<Encryption>('postgresEncryption', 'auto');
      try {
        return { encryption, ...(file ? { ca: await readFile(file, 'utf8') } : {}) };
      } catch (e) {
        throw new Error(`The file named in icdWorkbench.postgresCertificate could not be read, so no connection was made. ${(e as Error).message}`);
      }
    },
    connect: async (...how) => (await import('../storage/postgresDriver')).connect(...how),
  };
}

const questions: Questions = {
  input: ({ title, prompt, value, password, check }) => vscode.window.showInputBox({ title, prompt, value, password, ignoreFocusOut: true, validateInput: check }),
  pick: (title, choices) => vscode.window.showQuickPick(choices, { title, ignoreFocusOut: true }),
  ask: (message, detail, ...choices) => vscode.window.showInformationMessage(message, { modal: true, detail }, ...choices),
  showSql: async (content) => vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ language: 'sql', content })),
};

function watchFolder(folder: string, onEvent: () => void): vscode.Disposable {
  // The folders by their own names too: one that is removed whole does not report each file in it.
  const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(folder), watchPattern()));
  watcher.onDidChange(onEvent);
  watcher.onDidCreate(onEvent);
  watcher.onDidDelete(onEvent);
  return watcher;
}

/** Opens a hand-written file beside the workbench, or where it is open already, with the name selected. Answers where that is. */
async function openSource(file: string, find?: (text: string) => SourceSpot | undefined): Promise<SourceSpot | undefined> {
  const uri = vscode.Uri.file(file);
  // As the editor holds it, with what is not saved.
  const document = await vscode.workspace.openTextDocument(uri);
  const at = find?.(document.getText());
  const shown = vscode.window.tabGroups.all.find((g) => g.tabs.some((t) => t.input instanceof vscode.TabInputText && t.input.uri.toString() === uri.toString()));
  const start = at ? new vscode.Position(at.line, at.column) : new vscode.Position(0, 0);
  await vscode.window.showTextDocument(document, { viewColumn: shown?.viewColumn ?? vscode.ViewColumn.Beside, selection: new vscode.Range(start, at ? start.translate(0, at.length) : start) });
  return at;
}

/** Every file below a folder: for the requirement files, which can have any place in it. */
function watchAll(folder: string, onEvent: () => void): vscode.Disposable {
  const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(folder), '**'));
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
  const setting = settings().get<string>(SETTING, 'icd');
  const workspace = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  return dataFolder(setting, workspace, os.homedir());
}

const currentDatabase = (): DatabaseLocation => databaseLocation(settings().get('postgres'));

/** Where the settings say the project is kept. */
function currentLocation(): Location | undefined {
  if (settings().get('storage') === 'postgres') return currentDatabase();
  const path = currentFolder();
  return path === undefined ? undefined : { kind: 'folder', path };
}

let ending: (() => Promise<void>) | undefined;

/** Opens the ICD Workbench webview. The UI itself is the React app in src/webview. */
export function activate(context: vscode.ExtensionContext): void {
  sumWith((content) => createHash('sha256').update(content).digest('hex'));
  let panel: vscode.WebviewPanel | undefined;
  /** The project as last loaded or saved, for the side bar. */
  let latest: Project | undefined;
  /** What was last read while the workbench was closed. Read again it is the same object, unless it changed. */
  let read: (Shown & { revision: string }) | undefined;
  /** The panel has started, so it can be told what to show. */
  let started = false;
  /** What to ask of the workbench once it has loaded: a form to open. */
  let pendingAction: Asked | undefined;
  /** Screen to show once the panel has loaded. */
  let pending: { screen: string; param?: string; target?: Record<string, string> } | undefined;

  const around = surroundings(context.secrets);
  /** Everything the extension reads or writes goes through here, and so through the checks. */
  const openRepository = (at: Location) => { const { open, close } = sameObjects(); return inMemory(checked(backend(at, around)), open, close); };
  const complain = (e: unknown) => void vscode.window.showErrorMessage(noLinks(`ICD Workbench: ${(e as Error).message}`));

  // The host works with projects as they are in memory. Between it and the workbench they go as they are kept.
  const send = (message: ToWebview) => void panel?.webview.postMessage('project' in message && message.project ? { ...message, project: toSend(message.project as Project) } : message);

  const person = names();
  const sayName = () => send({ type: 'user', user: person.known });

  const remember: Remember = {
    read: () => { const at = currentLocation(); return at ? readMemory(context.workspaceState.get(memoryKey(at))) : EMPTY; },
    write: (memory) => { const at = currentLocation(); if (at) void context.workspaceState.update(memoryKey(at), memory); },
  };
  const readStored = async (): Promise<Shown> => {
    const at = currentLocation();
    const stored = at && await openRepository(at).load();
    const revision = stored?.revision ?? '';
    if (!read || read.revision !== revision || !sameLocation(read.at, at)) read = { at, revision, project: stored?.project ?? emptyProject() };
    return read;
  };

  const sidebar = new Sidebar(async () => {
    if (latest) return latest;
    try {
      latest = (await readStored()).project;
      return latest;
    } catch {
      // Not an empty project: there is data that cannot be read. Not remembered, so the next refresh tries again.
      return undefined;
    }
  }, remember);

  const tree = vscode.window.createTreeView('icdWorkbench.explorer', { treeDataProvider: sidebar });
  sidebar.view = tree;

  // With the workspace where there is one. Never in the data folder: it is one person's unfinished work, and Git would see it.
  const keptEdits = new KeptEdits(path.join((context.storageUri ?? context.globalStorageUri).fsPath, 'unsaved'), {
    onError: (e) => void vscode.window.showWarningMessage(noLinks(`ICD Workbench: unsaved edits cannot be kept in case the window closes, so save often. ${e.message}`)),
  });
  // There before any page is made. Without it the workbench works, and only cannot tell when it is cut off.
  let mark: Mark | undefined;
  try {
    mark = markRun(path.join(context.globalStorageUri.fsPath, 'alive'), keptEdits.run);
  } catch (e) {
    console.error(e);
  }
  // Tabs that are there already were left by an earlier run: nothing answers them.
  let orphans = ourTabs();
  ending = () => { mark?.remove(); return keptEdits.dispose(); };
  const pictures = new Pictures(path.join((context.storageUri ?? context.globalStorageUri).fsPath, 'pictures'));

  const host = new SessionHost(openRepository, {
    post: (message) => {
      send(message);
      // What is stored, or what may be done with it, is another one now.
      if (message.type === 'project' || message.type === 'saved' || message.type === 'savedAs' || message.type === 'conflict' || message.type === 'checked' || message.type === 'access') { if (panel) blocks.look(); }
    },
    ask: async (message, detail, ...choices) => vscode.window.showWarningMessage(message, { modal: true, detail }, ...choices),
    error: (message) => void vscode.window.showErrorMessage(noLinks(`ICD Workbench: ${message}`)),
    saving: (converting) => noticeOf(converting ? 'converting' : 'saving'),
    show: (project) => {
      find.drop();
      latest = project ?? emptyProject();
      sidebar.refresh();
      requirements.look();
    },
    reopen: () => open(),
  }, person, {
    // Kept with the workspace, not in the data folder: it is one person's unfinished work, and no part of the project.
    get: () => context.workspaceState.get<string>(SIGNAL_DRAFT),
    set: (text) => void context.workspaceState.update(SIGNAL_DRAFT, text),
  }, keptEdits, new LastPlaces(context.workspaceState), pictures);

  const requirements: RequirementFiles = new RequirementFiles(() => host.shown, send, watchAll);
  const written = () => context.workspaceState.get<string[]>(WRITTEN_INTO, []);
  const blocks: BlockSources = new BlockSources(() => host.stored, () => host.shown, send, openSource, (context.extension.packageJSON as { version: string }).version,
    () => vscode.workspace.isTrusted, { has: (at) => written().includes(at), add: (at) => void context.workspaceState.update(WRITTEN_INTO, [...written(), at]) },
    () => (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === 'file').map((f) => f.uri.fsPath), watchAll);
  context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(() => { if (panel) blocks.look(); }));
  // A hand-written file can have been changed, or the files generated, while the editor was not looked at.
  context.subscriptions.push(vscode.window.onDidChangeWindowState((e) => { if (e.focused && panel) blocks.look(); }));

  /** A how-to page of the package, as Markdown is shown: its links and pictures are beside it. */
  const openHelp = async (page: HelpPage) => {
    try {
      const uri = vscode.Uri.joinPath(context.extensionUri, 'docs', 'help', page);
      const plan = helpPlan(vscode.window.tabGroups.all, HELP_PAGES);
      if (plan.close.length) await vscode.window.tabGroups.close(plan.close);
      if (plan.first) {
        const { column, command } = plan.first;
        await vscode.commands.executeCommand(command);
        // The extensions hear of the new focus a little later, and the Markdown extension goes by what it has heard.
        const heard = () => vscode.window.tabGroups.activeTabGroup.viewColumn === column && (vscode.window.activeTextEditor?.viewColumn ?? column) === column;
        for (let i = 0; i < 40 && !heard(); i++) await new Promise((r) => setTimeout(r, 25));
      }
      await vscode.commands.executeCommand(plan.show, uri);
    } catch (e) {
      complain(e);
    }
  };

  const open = (screen?: string, param?: string, target?: Record<string, string>, keepFocus = false) => {
    const route = typeof screen === 'string' ? { screen, param, target } : undefined;
    if (panel) {
      panel.reveal(undefined, keepFocus);
      if (route && started) send({ type: 'navigate', ...route });
      else if (route) pending = route;
      return;
    }
    pending = route;
    started = false;
    const root = vscode.Uri.joinPath(context.extensionUri, 'dist', 'webview');
    panel = vscode.window.createWebviewPanel('icdWorkbench', 'ICD Workbench', { viewColumn: vscode.ViewColumn.One, preserveFocus: keepFocus }, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [root, ...(mark ? [vscode.Uri.file(path.dirname(mark.file))] : [])],
      enableCommandUris: [TAKE_OVER],
    });
    const view = panel.webview;
    /** Folders chosen for files, by the message that asked. */
    const exportFolders = new Map<number, vscode.Uri>();
    panel.onDidChangeViewState((e) => { if (e.webviewPanel.active) blocks.look(); }, null, context.subscriptions);
    view.onDidReceiveMessage(async (message: ToHost) => {
      try {
        if (message.type === 'ready') {
          await person.refresh();
          await host.start(currentLocation(), message.sets);
          requirements.fresh();
          started = true;
          if (pending) send({ type: 'navigate', ...pending });
          pending = undefined;
          if (pendingAction) send(actionMessage(pendingAction));
          pendingAction = undefined;
        } else if (message.type === 'name') {
          await (message.name === undefined ? person.change() : person.set(message.name));
          sayName();
        } else if (message.type === 'export' || message.type === 'exportBytes') {
          const base = vscode.workspace.workspaceFolders?.[0]?.uri ?? vscode.Uri.file(os.homedir());
          const answer = await exportFile(message, {
            choose: async (name) => vscode.window.showSaveDialog({ defaultUri: vscode.Uri.joinPath(base, name), title: 'Save ' + name }),
            write: async (target, bytes) => vscode.workspace.fs.writeFile(target, bytes),
          }, (id) => {
            const root = exportFolders.get(id);
            return root && {
              read: async (name) => {
                try {
                  return await vscode.workspace.fs.readFile(vscode.Uri.joinPath(root, name));
                } catch (e) {
                  if (e instanceof vscode.FileSystemError && e.code === 'FileNotFound') return undefined;
                  throw e;
                }
              },
              write: async (name, bytes) => vscode.workspace.fs.writeFile(vscode.Uri.joinPath(root, name), bytes),
            };
          });
          if (answer) send(answer);
        } else if (message.type === 'chooseFolder') {
          await vscode.commands.executeCommand('icdWorkbench.chooseDataFolder');
        } else if (message.type === 'openSample') {
          await vscode.commands.executeCommand('icdWorkbench.openSample');
        } else if (message.type === 'help') {
          if (isHelpPage(message.page)) await openHelp(message.page);
        } else if (message.type === 'exportFolder') {
          const picked = await vscode.window.showOpenDialog({
            canSelectFiles: false, canSelectFolders: true, canSelectMany: false, defaultUri: vscode.workspace.workspaceFolders?.[0]?.uri ?? vscode.Uri.file(os.homedir()),
            openLabel: 'Put Files Here', title: 'Folder for the files of the release',
          });
          if (picked?.[0]) exportFolders.set(message.id, picked[0]);
          send({ type: 'exportFolder', id: message.id, ...(picked?.[0] ? { path: picked[0].fsPath } : {}) });
        } else if (message.type === 'blocks') {
          await blocks.receive(message);
        } else {
          // An edit: what was searched is out of date.
          if (message.type === 'draft') find.drop();
          await host.receive(message);
          // The setting can be among the edits.
          if (message.type === 'draft' || message.type === 'save') requirements.look();
        }
      } catch (e) {
        send({ type: 'error', message: (e as Error).message });
      }
    });
    view.html = workbenchPage(view.cspSource, (name) => view.asWebviewUri(vscode.Uri.joinPath(root, 'assets', name)).toString(),
      mark && { id: keptEdits.run, mark: view.asWebviewUri(vscode.Uri.file(mark.file)).toString(), control: view.asWebviewUri(vscode.Uri.file(mark.control)).toString() });
    panel.onDidDispose(() => {
      panel = undefined;
      find.drop();
      requirements.dispose();
      blocks.dispose();
      void host.closed();
    }, null, context.subscriptions);
  };

  /** Opens the project again for a page that an earlier run made, with what was not saved in it. */
  const takeOver = async (text: unknown) => {
    try {
      const sent = typeof text === 'string' ? fromText(text) as Handover : undefined;
      // A link to this in a text of the project, or one that is not from a page: nothing is taken from it.
      if (!sent || sent.run === keptEdits.run) return open();
      const at = currentLocation();
      if (sent.changes && sent.folder !== (at && labelOf(at))) throw new Error(`The edits of that tab are of ${sent.folder ?? 'a project with no folder'}, and the setting names another one now. Choose that one again, then press the button in the tab once more.`);
      if (sent.changes && host.unsaved) {
        panel?.reveal();
        throw new Error('There are unsaved edits here. Save or discard them, then press the button in the other tab once more. It keeps its edits until then.');
      }
      // A page that is open here started without them.
      if (sent.changes) panel?.dispose();
      host.takeOver(at, sent);
      if (sent.changes) await keptEdits.dropRun(at, sent.run);
      // With one tab left behind it can only be the one that asked. With more, another may still hold edits.
      const [left, ...more] = orphans.filter((t) => ourTabs().includes(t));
      orphans = [];
      if (left && !more.length) await vscode.window.tabGroups.close(left);
      open();
    } catch (e) {
      complain(e);
    }
  };

  const writeLocation = async (at: Location) => {
    const workspace = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    const target = workspace ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
    const set = (name: string, value: unknown) => settings().update(name, value, target);
    if (at.kind === 'folder') {
      // Inside the workspace, store a relative path so the setting works for everyone who clones it.
      const inside = workspace && (at.path === workspace || at.path.startsWith(workspace + path.sep));
      await set(SETTING, inside ? path.relative(workspace, at.path) || '.' : at.path);
      if (settings().get('storage') !== 'folder') await set('storage', 'folder');
    } else {
      const { kind: _kind, ...where } = at;
      await set('postgres', where);
      await set('storage', 'postgres');
    }
  };

  const places = new Places(host, { named: currentLocation, write: writeLocation }, () => !!panel, (named) => {
    void vscode.window.showWarningMessage(noLinks(`ICD Workbench: still using ${host.location ? labelOf(host.location) : 'no folder'}, although the setting now names ${named ? labelOf(named) : 'no folder'}.`));
  });

  const moveTo = async (at: Location): Promise<boolean> => {
    if (!(await places.moveTo(at))) return false;
    latest = undefined;
    sidebar.refresh();
    // Show the result: open the workbench, or bring it forward if it is already open.
    open();
    return true;
  };

  const pickFolder = async (openLabel: string, title: string): Promise<Location | undefined> => {
    const picked = await vscode.window.showOpenDialog({
      canSelectFiles: false, canSelectFolders: true, canSelectMany: false,
      defaultUri: currentFolder() ? vscode.Uri.file(currentFolder()!) : vscode.workspace.workspaceFolders?.[0]?.uri,
      openLabel, title,
    });
    return picked?.[0] && { kind: 'folder', path: picked[0].fsPath };
  };

  /** A copy of the sample aircraft in a folder of the user's choice, opened as any data folder is. */
  const openSample = async () => {
    const picked = await vscode.window.showOpenDialog({
      canSelectFiles: false, canSelectFolders: true, canSelectMany: false,
      defaultUri: vscode.workspace.workspaceFolders?.[0]?.uri ?? vscode.Uri.file(os.homedir()),
      openLabel: 'Put the Sample Here', title: 'Folder for the sample aircraft',
    });
    const parent = picked?.[0]?.fsPath;
    if (!parent) return;
    let folder = await earlierCopy(parent);
    if (folder) {
      const choice = await vscode.window.showInformationMessage(noLinks(`There is already a sample in ${folder}.`), { modal: true }, 'Open It', 'Make a New Copy');
      if (!choice) return;
      if (choice === 'Make a New Copy') folder = undefined;
    }
    try {
      folder ??= await copySample(path.join(context.extensionPath, 'samples', SAMPLE), parent);
    } catch (e) {
      throw new Error(`The sample could not be put in ${parent}. Choose a folder that you can write in. ${(e as Error).message}`);
    }
    if (!(await moveTo({ kind: 'folder', path: path.join(folder, 'icd') }))) {
      void vscode.window.showInformationMessage(noLinks(`ICD Workbench: the sample is in ${folder}. It was not opened.`));
      return;
    }
    void vscode.commands.executeCommand('setContext', 'icdWorkbench.sampleOpened', true);
    void vscode.window.showInformationMessage(noLinks(`ICD Workbench: the sample aircraft is open, in the folder "${path.basename(folder)}" of ${path.dirname(folder)}. The files of its suppliers are in "supplier" there.`));
  };

  const find = new Find({
    shown: async () => {
      if (panel && host.shown) return host.shown;
      const stored = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: 'ICD Workbench: reading the project' }, readStored);
      // Changed on disk while nothing was watching it.
      if (!panel && latest !== stored.project) {
        latest = stored.project;
        sidebar.refresh();
      }
      return stored;
    },
    pick,
    say: async (message, ...choices) => vscode.window.showInformationMessage(noLinks(`ICD Workbench: ${message}`), ...choices),
    open: (to: Place) => open(to.screen, to.param, to.target && { ...to.target }),
    select: (node) => sidebar.select(node),
  });
  const task = (name: string, run: () => void | Promise<void>) => vscode.commands.registerCommand(`icdWorkbench.${name}`, async () => {
    try {
      await run();
    } catch (e) {
      // The data cannot be read. The workbench says more, and does not write over it.
      if ((await vscode.window.showErrorMessage(noLinks(`ICD Workbench: ${(e as Error).message}`), 'Open Workbench')) !== undefined) open();
    }
  });

  // A visible way in, so the workbench does not depend on knowing the command name.
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 0);
  status.text = '$(circuit-board) ICD Workbench';
  status.tooltip = 'Open the ICD Workbench';
  status.command = 'icdWorkbench.open';
  status.show();

  context.subscriptions.push(
    status,
    tree,
    vscode.commands.registerCommand('icdWorkbench.refresh', () => { latest = undefined; sidebar.refresh(); if (panel) { void host.refresh(); requirements.look(true); } }),
    vscode.commands.registerCommand('icdWorkbench.open', (screen?: string, param?: string, target?: Record<string, string>) => {
      // A step of the walkthrough is done once its screen, or the part of one that it names, was asked for.
      if (typeof screen === 'string') void vscode.commands.executeCommand('setContext', `icdWorkbench.opened.${target?.show ?? screen}`, true);
      // A link gives null where nothing is named.
      open(screen, param ?? undefined, target);
    }),
    vscode.commands.registerCommand('icdWorkbench.openSample', async () => {
      try {
        await openSample();
      } catch (e) {
        complain(e);
      }
    }),
    vscode.commands.registerCommand('icdWorkbench.help', (page?: unknown) => openHelp(isHelpPage(page) ? page : 'start.md')),
    vscode.commands.registerCommand(TAKE_OVER, takeOver),
    // What an item in the side bar runs: show its record, then select the item, open it and keep the focus in the tree.
    vscode.commands.registerCommand('icdWorkbench.openItem', async (id: string, screen: string, param?: string, target?: Record<string, string>) => {
      open(screen, param, target, true);
      const ref = sidebar.refOf(id);
      // An item of Recent that is clicked stays where it is: moving it to the top would take it from under the pointer.
      if (ref && !id.startsWith('recent/')) sidebar.opened(ref);
      await sidebar.show(id);
    }),
    vscode.window.registerFileDecorationProvider(sidebar),
    vscode.commands.registerCommand('icdWorkbench.pin', (node?: Node) => { const ref = node?.ref; if (ref) sidebar.pin(ref); }),
    vscode.commands.registerCommand('icdWorkbench.unpin', (node?: Node) => { const ref = node?.ref; if (ref) sidebar.unpin(ref); }),
    vscode.commands.registerCommand('icdWorkbench.clearRecent', () => sidebar.clearRecent()),
    vscode.commands.registerCommand('icdWorkbench.showFindings', (node?: Node) => {
      if (!node) return;
      // A message has a list of its own on Checks; for the rest the first finding is opened, with the others beside it.
      if (node.ref?.kind === 'message') open('checks', node.ref.id, undefined, true);
      else if (node.finding) open('checks', undefined, { finding: node.finding }, true);
      else open('checks', undefined, undefined, true);
    }),
    ...(['add', 'quick', 'edit', 'delete'] as Action[]).map((action) => vscode.commands.registerCommand(`icdWorkbench.${action}Record`, (node?: Node) => {
      const to = node && actionFor(action, node);
      if (!to) return;
      // The forms and the previews are the workbench's: it holds the unsaved edits. This only opens the one asked for.
      // While the panel is still starting it would not hear it: that waits for the load, as a screen does.
      if (panel && started) { panel.reveal(undefined, false); send(actionMessage(to)); }
      else if (panel) { panel.reveal(undefined, false); pendingAction = to; }
      else { pendingAction = to; open(); }
    })),

    task('findObject', () => find.object()),
    task('addSignal', () => find.addSignal()),
    task('addMessage', () => find.addMessage()),
    task('addLru', () => find.addLru()),
    task('addBus', () => find.addBus()),
    task('importDbc', () => find.importDbc()),
    task('importSpreadsheet', () => find.importSpreadsheet()),
    task('replaceLru', () => find.replaceLru()),
    task('combineLrus', () => find.combineLrus()),
    task('changeSignalRate', () => find.changeRate()),
    task('resolveDelivery', () => find.resolveDelivery()),
    task('showPublishedMessages', () => find.publishedBy()),
    task('showOverloadedBuses', () => find.overloadedBuses()),
    task('showUnassignedSignals', () => find.unassignedSignals()),
    task('generateLatencyReport', () => find.latencyReport()),
    task('compareWithBaseline', () => find.compareBaseline()),
    task('definePhysicalInterface', () => find.defineInterface()),
    task('prepareRelease', () => find.prepareRelease()),

    vscode.commands.registerCommand('icdWorkbench.chooseDataFolder', async () => {
      try {
        const at = await pickFolder('Use for ICD data', 'Folder that holds the ICD data files');
        if (at) await moveTo(at);
      } catch (e) {
        complain(e);
      }
    }),

    vscode.commands.registerCommand('icdWorkbench.connectDatabase', async () => {
      try {
        const at = await askForDatabase(questions, around, currentDatabase());
        if (at) await moveTo(at);
      } catch (e) {
        complain(e);
      }
    }),

    vscode.commands.registerCommand('icdWorkbench.copyProject', async () => {
      try {
        const from = host.location ?? currentLocation();
        if (!from) throw new Error('No project is stored yet, so there is nothing to copy. Run "ICD Workbench: Choose Data Folder" to save this one in an empty folder.');
        if (host.unsaved) throw new Error('There are unsaved changes. A copy is made of what is stored, so save or cancel them first.');
        const kind = await questions.pick(`Copy ${labelOf(from)} to`, ['A folder', 'A database']);
        if (!kind) return;
        const to = kind === 'A folder' ? await pickFolder('Copy here', 'Folder for the copy. It must not hold ICD data yet') : await askForDatabase(questions, around, currentDatabase(), 'new');
        if (!to) return;
        const { unknown } = await host.copy(from, to);
        const more = unknown.length ? ` It includes values this version does not know, which were copied as they are: ${unknown.join(', ')}.` : '';
        const choice = await vscode.window.showInformationMessage(noLinks(`Copied ${labelOf(from)} to ${labelOf(to)}, and compared the two.${more} The workbench still uses the original.`), 'Use the copy');
        if (choice) await moveTo(to);
      } catch (e) {
        complain(e);
      }
    }),

    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('icdWorkbench.' + NAME_SETTING)) void person.refresh().then(sayName);
      if (places.writing || !e.affectsConfiguration('icdWorkbench')) return;
      latest = undefined;
      sidebar.refresh();
      void places.settingsChanged([SETTING, 'storage', 'postgres'].some((name) => e.affectsConfiguration('icdWorkbench.' + name)));
    }),
  );
}

/** The editor may not wait for it. What was unsaved for longer than a few seconds is on disk already. */
export const deactivate = (): Promise<void> | undefined => ending?.();
