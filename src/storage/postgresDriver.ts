import { isIP } from 'node:net';
// The client itself, not the package's front door: that one looks for a compiled driver, which is not in the package.
import Client from 'pg/lib/client.js';
import { serverOf, type DatabaseLocation } from './location';
import { RefusedError, type Connection } from './postgresRepository';
import { UnreachableError } from './repository';

/** Connects to a PostgreSQL server with the `pg` driver, encrypted unless the server is this very computer. */

/**
 * "auto": encrypted, except to this computer. "always": also to this computer.
 * "never": not encrypted, whoever may be listening.
 */
export type Encryption = 'auto' | 'always' | 'never';

export interface Security {
  encryption: Encryption;
  /** Certificates, in PEM form, of an authority to trust in place of the well-known ones. */
  ca?: string;
}

/** This computer: a loopback address, or the folder of a Unix socket. */
export function isLocal(host: string): boolean {
  const h = host.toLowerCase();
  return h === 'localhost' || h.startsWith('/') || h === '::1' || (isIP(h) === 4 && h.startsWith('127.'));
}

export const isEncrypted = (host: string, encryption: Encryption) => encryption === 'always' || (encryption !== 'never' && !isLocal(host));

/** Problems with the certificate, as Node and OpenSSL name them. */
const CERTIFICATE = /CERT|SELF_SIGNED|UNABLE_TO_(GET|VERIFY|DECODE)|INVALID_(CA|PURPOSE)|HOSTNAME_MISMATCH/;

/** Turns what went wrong while connecting into something to act on. Never holds the password. */
function reason(e: unknown, at: DatabaseLocation, password: string): Error {
  const { code = '', message = '' } = e as { code?: string; message?: string };
  const said = password ? message.split(password).join('[password]') : message;
  const server = `the server at ${at.host}, port ${at.port}`;
  if (code === '28P01' || /client password must be a/.test(message)) return new RefusedError(`The database did not accept the password for "${at.user}". Run "ICD Workbench: Connect to Database" to enter it again.`);
  if (code === '28000') return new RefusedError(`The server at ${at.host} does not let "${at.user}" into ${at.database}. It said: ${said}`);
  if (code === '3D000') return new RefusedError(`There is no database named ${at.database} at ${at.host}.`);
  if (code === '42501') return new RefusedError(`The account "${at.user}" may not connect to ${at.database}.`);
  if (/does not support SSL/.test(message)) return new RefusedError(`T${server.slice(1)} does not offer an encrypted connection, so nothing was sent to it, and no password. Ask whoever runs the database to turn on TLS.`);
  if (CERTIFICATE.test(code)) {
    return new RefusedError(`The certificate of ${server} could not be verified, so the connection was broken off before the password was sent. ${said}. If your organisation issues its own certificates, name the file with its root certificate in the setting icdWorkbench.postgresCertificate.`);
  }
  if (message === 'timeout expired') return new UnreachableError(`T${server.slice(1)} did not answer in time.`);
  return new UnreachableError(`T${server.slice(1)} could not be reached. ${said || code}`);
}

/** A database error has a five character code and a severity. Anything else is about the way there. */
const fromServer = (e: unknown) => typeof (e as { severity?: unknown }).severity === 'string';

export async function connect(at: DatabaseLocation, password: string, security: Security): Promise<Connection> {
  // All of these are given, because the driver takes one that is left out from an environment variable such as PGSSLMODE.
  const client = new Client({
    host: at.host, port: at.port, database: at.database, user: at.user,
    // As a function: the driver would replace an empty password with one from PGPASSWORD or ~/.pgpass.
    password: () => password,
    ssl: isEncrypted(at.host, security.encryption) ? { rejectUnauthorized: true, minVersion: 'TLSv1.2', ...(security.ca ? { ca: security.ca } : {}) } : false,
    sslnegotiation: 'postgres', application_name: 'ICD Workbench', client_encoding: 'UTF8',
    connectionTimeoutMillis: 10_000, query_timeout: 60_000, keepAlive: true,
  });
  // Without a listener, a connection that breaks while idle would take the whole extension host with it. The next use takes a new one.
  let lost = false;
  client.on('error', () => { lost = true; });
  client.on('end', () => { lost = true; });
  const close = () => void client.end().catch(() => {});
  try {
    await client.connect();
    // Names of the server are looked for in the server alone. Otherwise a function that somebody else put into the schema "public", or into
    // one named like this account, could be called in place of one of the server, with the rights of whoever is signed in here.
    await client.query('set search_path = pg_catalog, pg_temp');
  } catch (e) {
    close();
    throw reason(e, at, password);
  }
  return {
    close,
    get lost() { return lost; },
    query: async (sql, values) => {
      try {
        return await client.query(sql, values);
      } catch (e) {
        if (fromServer(e)) throw e;
        throw new UnreachableError(`The connection to the database ${serverOf(at)} was lost. ${(e as Error).message}`);
      }
    },
  };
}
