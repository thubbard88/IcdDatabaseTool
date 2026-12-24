/**
 * The few parts of the `pg` driver that are used. Its own type package brings
 * in the types of the newest Node, and the extension host is checked against
 * an older one (tsconfig.host.json).
 */
declare module 'pg/lib/client.js' {
  import type { ConnectionOptions } from 'node:tls';
  import type { EventEmitter } from 'node:events';

  export interface ClientConfig {
    host: string;
    port: number;
    database: string;
    user: string;
    password: () => string;
    ssl: false | ConnectionOptions;
    sslnegotiation: 'postgres';
    application_name: string;
    client_encoding: string;
    connectionTimeoutMillis: number;
    query_timeout: number;
    keepAlive: boolean;
  }
  export default class Client extends EventEmitter {
    constructor(config: ClientConfig);
    connect(): Promise<unknown>;
    query(sql: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
    end(): Promise<void>;
  }
}
