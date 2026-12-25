import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cleanName, nameProblem } from '../webview/lib/people';

/**
 * The name that is recorded with every change: the setting, else Git's
 * user.name, else what the person answers when asked, which then becomes the
 * setting. Never the computer's user name by itself: that is only proposed.
 * Knows nothing of the editor, so it can be tested on its own.
 */

export interface NameSources {
  setting(): string | undefined;
  git(): Promise<string | undefined>;
  /** Name to propose when there is nothing better. */
  computer(): string | undefined;
  /** Undefined when it is dismissed. */
  ask(proposal: string): Promise<string | undefined>;
  /** Writes the setting. */
  keep(name: string): Promise<void>;
}

export class UserName {
  /** The name as last looked up. */
  known?: string;
  /** Given in this window, for when the setting could not be written. */
  private given?: string;
  private asking?: Promise<string | undefined>;

  constructor(private readonly from: NameSources) {}

  async refresh(): Promise<string | undefined> {
    const usable = (name: string | undefined) => (name !== undefined && !nameProblem(name) ? cleanName(name) : undefined);
    return (this.known = this.given ?? usable(this.from.setting()) ?? usable(await this.from.git()));
  }

  /** The name to record now. Asks for it when there is none; undefined when there is no answer. */
  async need(): Promise<string | undefined> {
    return (await this.refresh()) ?? this.change();
  }

  /** Asks for another name. A second request while the question is open waits for the same answer. */
  change(): Promise<string | undefined> {
    return (this.asking ??= (async () => {
      const answer = await this.from.ask(this.known ?? this.from.computer() ?? '');
      return answer === undefined ? undefined : this.set(answer);
    })().finally(() => { this.asking = undefined; }));
  }

  /** Records a name as the person's own. Undefined when it cannot be used as one. */
  async set(name: string): Promise<string | undefined> {
    if (nameProblem(name)) return undefined;
    this.known = cleanName(name);
    // Holds while the setting is being written, as a save can follow at once, and for good when it cannot be.
    const mine = (this.given = this.known);
    try {
      await this.from.keep(mine);
      if (this.given === mine) this.given = undefined;
    } catch { /* The name counts in this window. */ }
    return mine;
  }
}

const run = (file: string, args: string[], cwd?: string) => new Promise<string | undefined>((done) => {
  execFile(file, args, { cwd, timeout: 3000, windowsHide: true }, (error, out) => done(error ? undefined : out.trim() || undefined));
});

/** Git's user.name as it applies in the first of these folders that has one. The email address is never read. */
export async function gitUserName(folders: (string | undefined)[], git = 'git'): Promise<string | undefined> {
  // Without the developer tools, git on a Mac is a stand-in that opens a window offering to install them.
  if (process.platform === 'darwin' && (git === 'git' || git === '/usr/bin/git') && !(await run('/usr/bin/xcode-select', ['-p']))) return undefined;
  for (const folder of folders) {
    if (!folder || !existsSync(folder)) continue;
    const name = await run(git, ['config', '--get', 'user.name'], folder);
    if (name) return name;
  }
  return undefined;
}
