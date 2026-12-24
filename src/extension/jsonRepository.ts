import * as vscode from 'vscode';
import { FILES, fromFiles, sameFiles, toFiles, type FileSet } from '../storage/jsonFiles';
import type { ProjectRepository } from '../storage/repository';
import type { Project } from '../webview/model/types';

/** Keeps the project as JSON files in a folder of the workspace. */
export class JsonRepository implements ProjectRepository {
  /** What is on disk as far as we know, to skip unchanged files and our own writes. */
  private known: FileSet = {};

  constructor(private readonly folder: vscode.Uri) {}

  private uri(name: string) {
    return vscode.Uri.joinPath(this.folder, name);
  }

  private async read(): Promise<FileSet | undefined> {
    const files: FileSet = {};
    let found = 0;
    for (const name of Object.keys(FILES)) {
      try {
        files[name] = new TextDecoder().decode(await vscode.workspace.fs.readFile(this.uri(name)));
        found += 1;
      } catch {
        // Missing file: reported by fromFiles unless the whole project is absent.
      }
    }
    return found === 0 ? undefined : files;
  }

  async load(): Promise<Project | undefined> {
    const files = await this.read();
    if (!files) return undefined;
    const project = fromFiles(files);
    this.known = files;
    return project;
  }

  async save(project: Project): Promise<void> {
    const files = toFiles(project);
    await vscode.workspace.fs.createDirectory(this.folder);
    for (const [name, text] of Object.entries(files)) {
      if (this.known[name] === text) continue;
      this.known[name] = text;
      await vscode.workspace.fs.writeFile(this.uri(name), new TextEncoder().encode(text));
    }
  }

  watch(onChange: (project: Project) => void): vscode.Disposable {
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(this.folder, '*.json'));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        try {
          const files = await this.read();
          if (!files || sameFiles(files, this.known)) return;
          const project = fromFiles(files);
          this.known = files;
          onChange(project);
        } catch (e) {
          void vscode.window.showWarningMessage(`ICD Workbench: ${(e as Error).message}`);
        }
      }, 200);
    };
    watcher.onDidChange(check);
    watcher.onDidCreate(check);
    watcher.onDidDelete(check);
    return { dispose: () => { clearTimeout(timer); watcher.dispose(); } };
  }
}
