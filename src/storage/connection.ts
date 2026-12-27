/** The part of a database driver that is used here. */
export interface Connection {
  /** One statement with its values, or several without any. Rejects with UnreachableError when the connection, and not the statement, is at fault. */
  query(sql: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  close(): void;
  /** It broke while nobody was using it. */
  readonly lost: boolean;
}
