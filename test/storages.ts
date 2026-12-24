import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Project } from '../src/model/types';
import { PROJECT_KEYS } from '../src/storage/checked';
import { toFiles } from '../src/storage/jsonFiles';
import { JsonRepository, replaceFile, type RepositoryOptions } from '../src/storage/jsonRepository';
import { ConflictError, EMPTY, type ProjectRepository, type Stored } from '../src/storage/repository';

/** The same for storage that cannot answer at once. */
export type AsyncStorage = Pick<Storage, 'path' | 'open' | 'openBroken' | 'notify'>
  & { [K in 'put' | 'held' | 'label' | 'spoil' | 'addUnknown' | 'makeNewer' | 'dispose']: (...given: Parameters<Storage[K]>) => ReturnType<Storage[K]> | Promise<ReturnType<Storage[K]>> };

/** One place that holds one project, or nothing yet, and what a test has to be able to do to it behind the repository's back. */
export interface Storage {
  /** Names it in a location. */
  path: string;
  /** Opens it, as one more program would. */
  open(): ProjectRepository;
  /** Opens it so that a save breaks off part of the way. */
  openBroken(): ProjectRepository;
  /** Stores a project without going through a repository. */
  put(project: Project): void;
  /** Everything that is held, to compare. */
  held(): unknown;
  label(): string;
  /** Puts any value in the place of a collection. */
  spoil(collection: 'signals' | 'buses', value: unknown): void;
  /** Adds something that this version does not know. */
  addUnknown(text: string): void;
  /** Marks it as written by a newer version. */
  makeNewer(): void;
  /** Lets those who watch know. Some backends hear of a change by themselves. */
  notify(): void;
  dispose(): void;
}

export function jsonStorage(): Storage {
  const path = mkdtempSync(join(tmpdir(), 'icd-storage-'));
  const watchers = new Set<() => void>();
  const open = (options: RepositoryOptions = {}) => new JsonRepository(path, {
    settleMs: 5, ...options,
    watchFolder: (_folder, onEvent) => { watchers.add(onEvent); return { dispose: () => watchers.delete(onEvent) }; },
  });
  const read = (name: string) => readFileSync(join(path, name), 'utf8');
  const change = (how: (v: Record<string, unknown>) => void) => { const v = JSON.parse(read('project.json')); how(v); writeFileSync(join(path, 'project.json'), JSON.stringify(v)); };
  return {
    path, open,
    openBroken: () => {
      let writes = 0;
      return open({ replace: async (file, text) => { writes += 1; if (writes === 2) throw new Error('disk full'); await replaceFile(file, text); } });
    },
    put: (p) => Object.entries(toFiles(p)).forEach(([n, t]) => writeFileSync(join(path, n), t)),
    held: () => Object.fromEntries(readdirSync(path).sort().map((n) => [n, read(n)])),
    label: () => JSON.parse(read('project.json')).baselineLabel,
    spoil: (collection, value) => writeFileSync(join(path, `${collection}.json`), JSON.stringify(value)),
    addUnknown: (text) => change((v) => { v.unknownThing = text; }),
    makeNewer: () => change((v) => { v.formatVersion = 99; }),
    notify: () => watchers.forEach((w) => w()),
    dispose: () => rmSync(path, { recursive: true, force: true }),
  };
}

/** What the program and its other openings share: one row, so to speak. */
interface Memory { format: number; content?: Record<string, unknown>; watchers: Set<() => void> }

/**
 * The smallest backend that keeps the rules, to show that the interface is
 * enough. It checks nothing itself: `checked` has to do that.
 */
export class MemoryRepository implements ProjectRepository {
  private known = '';
  constructor(private readonly memory: Memory, private readonly broken = false) {}

  private now(): Stored | undefined {
    if (this.memory.format > 1) throw new Error(`The data is in format ${this.memory.format}, which is newer than this version knows.`);
    const { content } = this.memory;
    return content && { project: structuredClone(content) as unknown as Project, revision: createHash('sha256').update(JSON.stringify(content)).digest('hex') };
  }
  async load() {
    const stored = this.now();
    this.known = stored?.revision ?? EMPTY;
    return stored;
  }
  async save(project: Project, base: string) {
    const stored = this.now();
    const unknown = Object.entries(this.memory.content ?? {}).filter(([k]) => !(PROJECT_KEYS as string[]).includes(k));
    const content = structuredClone({ ...project, ...Object.fromEntries(unknown) });
    if (stored && JSON.stringify(content) === JSON.stringify(this.memory.content)) return stored.revision;
    if ((stored?.revision ?? EMPTY) !== base) throw new ConflictError(stored);
    if (this.broken) throw new Error('disk full');
    this.memory.content = content;
    return (this.known = this.now()!.revision);
  }
  watch(onChange: (stored: Stored) => void, onError: (error: Error) => void) {
    const check = () => {
      try {
        const stored = this.now();
        if (!stored || stored.revision === this.known) return;
        this.known = stored.revision;
        onChange(stored);
      } catch (e) {
        onError(e as Error);
      }
    };
    this.memory.watchers.add(check);
    return { dispose: () => void this.memory.watchers.delete(check) };
  }
}

let made = 0;
export function memoryStorage(): Storage {
  const memory: Memory = { format: 1, watchers: new Set() };
  return {
    path: `memory ${++made}`,
    open: () => new MemoryRepository(memory),
    openBroken: () => new MemoryRepository(memory, true),
    put: (p) => { memory.content = structuredClone({ ...p }); },
    held: () => structuredClone({ format: memory.format, content: memory.content }),
    label: () => memory.content!.baselineLabel as string,
    spoil: (collection, value) => { memory.content = { ...memory.content, [collection]: value }; },
    addUnknown: (text) => { memory.content = { ...memory.content, unknownThing: text }; },
    makeNewer: () => { memory.format = 99; },
    notify: () => memory.watchers.forEach((w) => w()),
    dispose: () => {},
  };
}
