import { spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import * as path from 'node:path';

/**
 * Asks Git, and never changes anything in a clone. Git gets its arguments one by one and no shell reads them. Nothing that a
 * clone says can start a program: no hook, no watcher of files, no pager, and nothing is fetched. A file is read as Git keeps
 * it, so no filter runs.
 */

/** What Git cannot do here, in a sentence for people. */
export class GitError extends Error {}

const QUIET = ['--no-pager', '--literal-pathspecs', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'protocol.allow=never'];
/** Variables of these names lead Git to another clone, or add settings, as they do within a hook. */
const KEPT = /^GIT_(EXEC_PATH|CONFIG_(GLOBAL|SYSTEM|NOSYSTEM)|CEILING_DIRECTORIES|DISCOVERY_ACROSS_FILESYSTEM|TEMPLATE_DIR)$/i;
const surroundings = (): NodeJS.ProcessEnv => ({
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k) || KEPT.test(k))),
  LC_ALL: 'C', GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none', GIT_TERMINAL_PROMPT: '0',
});

/** On Windows a program of this name in the folder one is in would come first. So it is looked for where programs are. */
function program(): string {
  if (process.platform !== 'win32') return 'git';
  const isThere = (file: string) => { try { return statSync(file).isFile(); } catch { return false; } };
  const at = (process.env.PATH ?? process.env.Path ?? '').split(path.delimiter).filter((x) => path.isAbsolute(x)).map((x) => path.join(x, 'git.exe')).find(isThere);
  if (!at) throw new GitError(NO_GIT);
  return at;
}
const NO_GIT = 'Git was not found on this computer. This command needs it, as it reads the versions from the clone.';

interface Answer { code: number; out: Buffer; err: string }
function start(file: string, args: string[], input?: string): Promise<Answer> {
  return new Promise((done, fail) => {
    const child = spawn(file, args, { env: surroundings(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const [out, err]: Buffer[][] = [[], []];
    child.stdout.on('data', (x: Buffer) => out.push(x));
    child.stderr.on('data', (x: Buffer) => err.push(x));
    child.on('error', (e: NodeJS.ErrnoException) => fail(e.code === 'ENOENT' ? new GitError(NO_GIT) : e));
    child.on('close', (code) => done({ code: code ?? -1, out: Buffer.concat(out), err: Buffer.concat(err).toString('utf8').trim() }));
    // It can stop before it has read everything, and then says why.
    child.stdin.on('error', () => {});
    child.stdin.end(input ?? '');
  });
}

/** Without the developer tools, git on a Mac is a stand-in that opens a window offering to install them. */
const standsIn = async (): Promise<boolean> => process.platform === 'darwin' && (await start('/usr/bin/xcode-select', ['-p']).then((x) => x.code !== 0, () => false)) && !(process.env.PATH ?? '').split(':').some((x) => x !== '/usr/bin' && path.isAbsolute(x) && statSync(path.join(x, 'git'), { throwIfNoEntry: false })?.isFile());

/** A file of a commit: its path from the folder asked for, and what it is. */
export interface TreeFile { name: string; mode: string; id: string }

export class Git {
  private constructor(private readonly folder: string, private readonly file: string) {}

  /** For a folder by its full and real path. */
  static async in(folder: string): Promise<Git> {
    const file = program();
    if (await standsIn()) throw new GitError(NO_GIT);
    return new Git(folder, file);
  }

  ask(args: string[], input?: string): Promise<Answer> { return start(this.file, [...QUIET, '-C', this.folder, ...args], input); }

  /** What Git says, without the line end that it adds. A name can end in another one. */
  async say(...args: string[]): Promise<string> {
    const { code, out, err } = await this.ask(args);
    if (code !== 0) throw new GitError(`Git could not answer "${args[0]}": ${err || `it ended with ${code}`}`);
    return out.toString('utf8').replace(/\r?\n$/, '');
  }

  /** The ID behind a name, or undefined when there is none. */
  async id(name: string): Promise<string | undefined> {
    const { code, out } = await this.ask(['rev-parse', '-q', '--verify', '--end-of-options', name]);
    return code === 0 ? out.toString('utf8').trim() : undefined;
  }

  /** The best common commits of two: none, one, or several. */
  async common(a: string, b: string): Promise<string[]> {
    const { code, out, err } = await this.ask(['merge-base', '--all', a, b]);
    if (code !== 0 && err) throw new GitError(`Git could not find the common commit: ${err}`);
    return out.toString('utf8').split('\n').filter(Boolean);
  }

  /** The files at which Git has stopped and nobody has settled, in all of the clone, each by its path from the top. */
  async unsettled(): Promise<string[]> {
    const up = await this.say('rev-parse', '--show-cdup');
    const { code, out, err } = await this.ask([...(up ? ['-C', up] : []), 'ls-files', '-u', '-z']);
    if (code !== 0) throw new GitError(`Git could not list the files it has stopped at: ${err}`);
    return [...new Set(out.toString('utf8').split('\0').filter(Boolean).map((line) => line.slice(line.indexOf('\t') + 1)))];
  }

  /** All files below a tree. */
  async files(tree: string): Promise<TreeFile[]> {
    const { code, out, err } = await this.ask(['ls-tree', '-r', '-z', '--full-tree', tree]);
    if (code !== 0) throw new GitError(`Git could not list the files of ${tree}: ${err}`);
    return out.toString('utf8').split('\0').filter(Boolean).map((line) => { const at = line.indexOf('\t'); const [mode, , id] = line.slice(0, at).split(' '); return { mode, id, name: line.slice(at + 1) }; });
  }

  /** The texts behind these IDs, as Git keeps them. */
  async texts(ids: Iterable<string>): Promise<Map<string, string>> {
    const all = [...new Set(ids)];
    const found = new Map<string, string>();
    if (!all.length) return found;
    const { out, err } = await this.ask(['cat-file', '--batch'], all.map((x) => `${x}\n`).join(''));
    let at = 0;
    for (const id of all) {
      const end = out.indexOf(10, at);
      const [, kind, size] = end < 0 ? [] : out.toString('latin1', at, end).split(' ');
      if (kind !== 'blob') throw new GitError(`Git does not have all files of these versions here${err ? `: ${err}` : ''}. A clone that was made with a filter lacks some. Make a full one.`);
      found.set(id, out.toString('utf8', end + 1, end + 1 + Number(size)));
      at = end + 2 + Number(size);
    }
    return found;
  }

  /** Those of these names, from the folder, that Git is told to ignore. */
  async ignored(names: string[]): Promise<Set<string>> {
    if (!names.length) return new Set();
    const { out } = await this.ask(['check-ignore', '-z', '--stdin'], names.map((x) => `${x}\0`).join(''));
    return new Set(out.toString('utf8').split('\0').filter(Boolean));
  }
}
