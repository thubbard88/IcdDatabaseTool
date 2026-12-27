import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hasReal, type Server } from './postgresServer';

/**
 * The commands of docs/operations.md, run with the tools of PostgreSQL. Those have to be as new as the server, so they are taken from its
 * own container (ICD_TEST_PG_CONTAINER, as in CI) or from the folder that ICD_TEST_PG_BIN names.
 */
const container = process.env.ICD_TEST_PG_CONTAINER;
const bin = process.env.ICD_TEST_PG_BIN;
/** On the build server missing tools must fail, not skip. */
export const hasTools = hasReal && !!(container || bin || process.env.CI);

/** The commands on the page, in their order: the lines of each block. */
export const commandsOn = (page: string, language: string) => [...readFileSync(join(__dirname, '../docs', page), 'utf8').replaceAll('\r\n', '\n').matchAll(new RegExp(`\`\`\`${language}\\n([^]*?)\`\`\``, 'g'))].map((m) => m[1].trim());

export interface Tools { run(line: string, as?: { user: string; password: string }): string; refused(line: string, as?: { user: string; password: string }): string; stop(): void }

/** `name`: the database that stands for `icd`. Files of a command are its own too. */
export function toolsFor(server: Server, name: string): Tools {
  const at = server.at('');
  const dir = bin ? mkdtempSync(join(tmpdir(), 'icd-tools-')) : '/tmp';
  const files = ['icd.dump', 'accounts.sql', 'part.list'];
  const place = (f: string) => `${dir}/${name}.${f}`;
  const run: Tools['run'] = (line, { user, password } = { user: at.user, password: server.password }) => {
    const mine = files.reduce((l, f) => l.replaceAll(f, place(f)), line).replaceAll('icd_restored', `${name}_restored`).replace(/ icd$/, ` ${name}`)
      .replaceAll('--host=db.example.com', bin ? `--host=${at.host} --port=${at.port}` : '--host=localhost').replaceAll('--username=postgres', `--username=${user}`);
    // Nothing of whoever runs the tests: neither their password file nor their settings.
    return bin ? execFileSync('/bin/sh', ['-c', mine], { stdio: 'pipe', encoding: 'utf8', env: { PATH: `${bin}:/usr/bin:/bin`, HOME: dir, PGPASSFILE: join(dir, 'none'), PGPASSWORD: password, LC_ALL: 'C' } })
      : execFileSync('docker', ['exec', '-e', `PGPASSWORD=${password}`, container!, 'sh', '-c', mine], { stdio: 'pipe', encoding: 'utf8' });
  };
  return {
    run,
    refused: (line, as) => { try { run(line, as); } catch (e) { return String((e as { stderr: string }).stderr); } throw new Error(`${line} worked`); },
    stop: () => { if (bin) rmSync(dir, { recursive: true, force: true }); else run(`rm -f ${files.join(' ')}`); },
  };
}
