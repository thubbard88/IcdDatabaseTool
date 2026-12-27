// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect as dial, createServer, type AddressInfo, type Server as NetServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TLSSocket } from 'node:tls';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { database } from '../src/cli/history';
import { run } from '../src/cli/run';
import type { DatabaseLocation } from '../src/storage/location';
import { connect, isEncrypted, isLocal, type Security } from '../src/storage/postgresDriver';
import { RefusedError } from '../src/storage/postgresRepository';
import { UnreachableError } from '../src/storage/repository';
import { embedded, type Server } from './postgresServer';

const SECRET = 'S3cret-in-the-clear';
const failure = (work: Promise<unknown>): Promise<any> => work.then(() => expect.fail('It was not refused.'), (e) => e);

it('encrypts unless the server is this computer', () => {
  for (const h of ['localhost', 'LOCALHOST', '127.0.0.1', '127.1.2.3', '::1', '/var/run/postgresql']) expect(isLocal(h)).toBe(true);
  for (const h of ['db.example.com', '10.0.0.4', 'localhost.example.com', '127.example.com', '::2', '128.0.0.1', '']) expect(isLocal(h)).toBe(false);
  expect(isEncrypted('db', 'auto')).toBe(true);
  expect(isEncrypted('db', 'never')).toBe(false);
  expect(isEncrypted('localhost', 'auto')).toBe(false);
  expect(isEncrypted('localhost', 'always')).toBe(true);
  // Anything that is not one of the three counts as the safe one.
  expect(isEncrypted('db', 'nonsense' as never)).toBe(true);
});

/** A server that answers the first message with the given bytes and keeps all it is sent. */
let listening: NetServer[] = [];
afterEach(() => { listening.forEach((s) => s.close()); listening = []; vi.unstubAllEnvs(); });
async function listen(onSocket: (s: Socket) => void): Promise<number> {
  const s = createServer(onSocket);
  listening.push(s);
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  return (s.address() as AddressInfo).port;
}
const at = (port: number, host = 'localhost'): DatabaseLocation => ({ kind: 'postgres', host, port, database: 'postgres', user: 'postgres', project: 'p' });

it('sends nothing to a server that offers no encryption, whatever the environment says', async () => {
  vi.stubEnv('PGSSLMODE', 'disable');
  let got: Buffer = Buffer.alloc(0);
  const port = await listen((s) => s.on('data', (d: Buffer) => { got = Buffer.concat([got, d]); s.write('N'); }));
  const e = await failure(connect(at(port), SECRET, { encryption: 'always' }));
  expect(e).toBeInstanceOf(RefusedError);
  expect(e.message).toMatch(/does not offer an encrypted connection/);
  // Only the question whether it does.
  expect(got).toEqual(Buffer.from([0, 0, 0, 8, 4, 210, 22, 47]));
});

it('says that a server cannot be reached, without the password', async () => {
  const port = await listen(() => {});
  listening.pop()!.close();
  const e = await failure(connect(at(port), SECRET, { encryption: 'auto' }));
  expect(e).toBeInstanceOf(UnreachableError);
  expect(e).not.toBeInstanceOf(RefusedError);
  expect(e.message).toMatch(/could not be reached/);
});

it('takes the password out of what a server says', async () => {
  const port = await listen((s) => s.once('data', () => {
    const body = Buffer.from(`SFATAL\0VFATAL\0C28000\0Mno entry with ${SECRET}\0\0`);
    const head = Buffer.alloc(5);
    head.write('E');
    head.writeInt32BE(body.length + 4, 1);
    s.end(Buffer.concat([head, body]));
  }));
  const e = await failure(connect(at(port), SECRET, { encryption: 'auto' }));
  expect(e.message).toMatch(/no entry with \[password\]/);
  expect(JSON.stringify([e.message, e.stack, { ...e }])).not.toContain(SECRET);
});

const openssl = (() => {
  // On the build server a missing program must fail, not skip.
  try { execFileSync('openssl', ['version'], { stdio: 'ignore' }); return true; } catch { return !!process.env.CI; }
})();
describe.skipIf(!openssl)('with certificates', () => {
  let dir: string;
  let server: Server;
  const file = (name: string) => readFileSync(join(dir, name), 'utf8');
  /** Speaks TLS on the outside and hands everything on to the embedded engine. */
  const front = (name: string) => listen((s) => s.once('data', () => {
    s.write('S');
    const inside = new TLSSocket(s, { isServer: true, key: file(`${name}.key`), cert: file(`${name}.pem`) });
    const back = dial(server.at('').port, '127.0.0.1');
    inside.pipe(back).pipe(inside);
    inside.on('error', () => back.destroy());
    back.on('error', () => inside.destroy());
  }));
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'icd-tls-'));
    const run = (...args: string[]) => execFileSync('openssl', args, { cwd: dir, stdio: 'ignore' });
    run('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.pem', '-days', '2', '-subj', '/CN=Test authority');
    for (const name of ['localhost', 'elsewhere']) {
      writeFileSync(join(dir, 'ext'), `subjectAltName=DNS:${name}\n`);
      run('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${name}.key`, '-out', 'csr', '-subj', `/CN=${name}`);
      run('x509', '-req', '-in', 'csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '2', '-extfile', 'ext', '-out', `${name}.pem`);
    }
    server = await embedded();
  }, 60_000);
  afterAll(async () => { await server?.stop(); rmSync(dir, { recursive: true, force: true }); });

  it('connects to a server whose certificate is good', async () => {
    const c = await connect(at(await front('localhost')), SECRET, { encryption: 'always', ca: file('ca.pem') });
    expect((await c.query('select 1 as one')).rows).toEqual([{ one: 1 }]);
    c.close();
  });

  it('leads the command line tool to its own variable when the password is wrong', async () => {
    vi.stubEnv('ICD_WORKBENCH_PASSWORD', SECRET);
    const port = await listen((s) => s.once('data', () => {
      const body = Buffer.from('SFATAL\0VFATAL\0C28P01\0Mno\0\0');
      const head = Buffer.alloc(5);
      head.write('E');
      head.writeInt32BE(body.length + 4, 1);
      s.end(Buffer.concat([head, body]));
    }));
    const r = await run(['govern', 'history', 'Demo', '--database', `postgresql://ann@localhost:${port}/postgres`, '--out', join(dir, 'x.json')]);
    expect([r.code, r.stderr]).toEqual([30, 'The database did not accept the password for "ann". Look at ICD_WORKBENCH_PASSWORD.\n']);
  });

  it('leads the command line tool to its own option when the certificate is not trusted', async () => {
    vi.stubEnv('ICD_WORKBENCH_PASSWORD', SECRET);
    const to = vi.spyOn(database, 'connect').mockImplementation((where, password, ca) => connect(where, password, { encryption: 'always', ca }));
    const r = await run(['govern', 'history', 'Demo', '--database', `postgresql://ann@localhost:${await front('localhost')}/postgres`, '--out', join(dir, 'x.json')]);
    to.mockRestore();
    expect([r.code, r.stderr]).toEqual([30, expect.stringMatching(/could not be verified.*with --ca\./)]);
    expect(r.stderr).not.toContain('icdWorkbench.');
    expect(r.stderr).not.toContain(SECRET);
  });

  it.each<[string, string, () => Security, string]>([
    ['from an authority it does not know', 'localhost', () => ({ encryption: 'always' }), 'localhost'],
    ['made out to another server', 'elsewhere', () => ({ encryption: 'always', ca: file('ca.pem') }), 'localhost'],
    ['that does not cover the address', 'localhost', () => ({ encryption: 'always', ca: file('ca.pem') }), '127.0.0.1'],
  ])('refuses a certificate %s, whatever the environment says', async (_what, name, security, host) => {
    vi.stubEnv('PGSSLMODE', 'no-verify');
    vi.stubEnv('NODE_TLS_REJECT_UNAUTHORIZED', '0');
    const e = await failure(connect(at(await front(name), host), SECRET, security()));
    expect(e).toBeInstanceOf(RefusedError);
    expect(e.message).toMatch(/certificate of the server .* could not be verified, so the connection was broken off before the password was sent/);
    expect(e.message).not.toContain(SECRET);
  });
});
