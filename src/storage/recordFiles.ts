import { createHash } from 'node:crypto';
import type { Baseline, Revision } from '../core/model/types';
import type { FolderPlace, Held, Obj } from './layout';
import { ownFiles } from '../core/stored/order';

/**
 * Commits and releases, one file for each, so that two Git branches add two
 * files and have nothing to settle. Such a file is never changed once it is
 * written. It starts with a checksum of the rest of its text, by which a later
 * change is noticed.
 */

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
/** As it was written: Git may have changed the line ends, and an editor may have put a mark in front. Neither means anything. */
export const plainText = (text: string) => {
  const own = text.startsWith('\uFEFF') ? text.slice(1) : text;
  return own.includes('\r\n') ? own.replace(/\r\n/g, '\n') : own;
};

export function sealed(body: Obj): string {
  const rest = JSON.stringify(body, null, 2).slice(2) + '\n';
  return `{\n  "sum": "${sha(rest)}",\n${rest}`;
}

/** Whether a text is still what `sealed` made. */
export function intact(text: string): boolean {
  const all = plainText(text);
  const head = /^\{\n {2}"sum": "([0-9a-f]{64})",\n/.exec(all);
  return !!head && sha(all.slice(head[0].length)) === head[1];
}

const changedText = (name: string, what: string) => `${name} has been changed since it was written, and ${what} never is. Put back the version from Git.`;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/* ---------- Commits ---------- */

const EARLIER = 'earlier.json';
/** An ID made by the workbench is a file name as it is. Any other text, from a script, stands for itself through its checksum. */
export const commitFile = (id: string) => `${/^[0-9a-f]{24}$/.test(id) ? id : `x-${sha(id).slice(0, 24)}`}.json`;

export const HISTORY: FolderPlace = {
  folder: 'history', key: 'history',
  owns: (name) => name === EARLIER || /^(x-)?[0-9a-f]{24}\.json$/.test(name),
  needs: [EARLIER],
  fixed: 'a commit',
  write(records, had) {
    const history = records as Revision[];
    const end = ownFiles(history);
    const before = (had?.records ?? []) as Revision[];
    const from = had ? ownFiles(before) : 0;
    const own = new Set(before.slice(0, from));
    const textOf = (r: Revision) => { const name = commitFile(r.id!); return [name, (own.has(r) ? had!.text(name) : undefined) ?? sealed({ commit: r })]; };
    const earlier = history.slice(end);
    const still = had && earlier.length === before.length - from && earlier.every((r, i) => r === before[from + i]) ? had.text(EARLIER) : undefined;
    return { files: { ...Object.fromEntries(history.slice(0, end).map(textOf)), [EARLIER]: still ?? sealed({ commits: earlier }) } };
  },
  // In no order that means anything: `inOrder` finds it from what each commit was made on.
  read(held) {
    const records: unknown[] = [];
    const places: string[] = [];
    const warnings: string[] = [];
    const earlier = held.filter((h) => h.name === EARLIER);
    for (const { name, text, value } of [...held.filter((h) => h.name !== EARLIER), ...earlier]) {
      const what = name === EARLIER ? 'commits' : 'commit';
      if (!isObj(value) || !(what in value)) throw new Error(`history/${name} has no "${what}".`);
      if (!intact(text)) warnings.push(changedText(`history/${name}`, 'a commit'));
      if (name === EARLIER) {
        if (!Array.isArray(value.commits)) throw new Error(`history/${name} at commits: expected a list.`);
        value.commits.forEach((r, i) => { records.push(r); places.push(`${name} at commits[${i}]`); });
        continue;
      }
      const commit = value.commit as Partial<Revision> | null;
      if (!isObj(commit) || typeof commit.id !== 'string' || commitFile(commit.id) !== name) {
        throw new Error(`history/${name} does not hold the commit it is named after${isObj(commit) && typeof commit.id === 'string' ? `, but ${commit.id}` : ''}. A commit is kept in the file with its ID as the name.`);
      }
      records.push(commit);
      places.push(`${name} at commit`);
    }
    return { records, places, warnings };
  },
};

/* ---------- Releases ---------- */

/**
 * A label is free text, so the name is made from what every disk takes, in
 * lower case, and a checksum of the label, which tells "Rev A" from "rev a" and
 * "1/2" from "1-2". The same label gives the same name, so two branches that
 * both release 2.4 meet in one file, and Git asks.
 */
export function releaseFile(label: string, copy = 0): string {
  const plain = label.toLowerCase().replace(/[^a-z0-9.]+/g, '-').replace(/^[-.]+/, '').slice(0, 40).replace(/[-.]+$/, '');
  return `${plain || 'release'}-${sha(copy ? `${label}\0${copy}` : label).slice(0, 12)}.json`;
}

/**
 * What changes about a release after it was made is not in its file but in this
 * list in project.json, newest first. The list also tells when a file is gone.
 */
interface Listed { file: string; state: string }
const isListed = (v: unknown): v is Listed => isObj(v) && typeof v.file === 'string' && typeof v.state === 'string';

export const BASELINES: FolderPlace = {
  folder: 'baselines', key: 'baselines',
  owns: (name) => /^[a-z0-9][a-z0-9.-]*-[0-9a-f]{12}\.json$/.test(name),
  needs: [],
  fixed: 'a release',
  index: 'releases',
  write(records, had) {
    const files: Record<string, string> = {};
    // From the oldest on, so that a release put in front does not give another one a new name.
    const named = (list: readonly unknown[]) => {
      const seen = new Map<string, number>();
      return [...(list as readonly Baseline[])].reverse().map((release) => {
        const copy = seen.get(release.label) ?? 0;
        seen.set(release.label, copy + 1);
        return { file: releaseFile(release.label, copy), release };
      });
    };
    const before = new Map(named(had?.records ?? []).map((x) => [x.file, x.release]));
    const releases = named(records).map(({ file, release }): Listed => {
      const { state, ...b } = release;
      files[file] = (before.get(file) === release ? had!.text(file) : undefined) ?? sealed({ release: b });
      return { file, state };
    });
    return { files, index: releases.reverse() };
  },
  read(held, index) {
    const list = index ?? [];
    if (!Array.isArray(list) || !list.every(isListed)) throw new Error('project.json at releases: expected a list with the "file" and the "state" of each release.');
    const files = new Map(held.map((h) => [h.name, h]));
    const gone = list.filter((x) => !files.has(x.file));
    if (gone.length) {
      throw new Error(`${gone.map((x) => `baselines/${x.file}`).join(', ')} ${gone.length === 1 ? 'is' : 'are'} missing, and a release is never removed. Put it back from Git. If it is lost for good, take it out of "releases" in project.json.`);
    }
    const warnings: string[] = [];
    const releaseOf = ({ name, text, value }: Held, state: string) => {
      const release = isObj(value) ? value.release : undefined;
      if (!isObj(release)) throw new Error(`baselines/${name} has no "release".`);
      if (!intact(text)) warnings.push(changedText(`baselines/${name}`, 'a release'));
      const { label, format, ...rest } = release;
      if (typeof label === 'string' && !held.some((_, copy) => releaseFile(label, copy) === name)) {
        throw new Error(`baselines/${name} does not hold the release it is named after, but ${label}. Put back the version from Git.`);
      }
      return { label, ...(format === undefined ? {} : { format }), state, ...rest };
    };
    const listed = new Set(list.map((x) => x.file));
    // Left out of the list when a Git merge of project.json was settled. It was released all the same.
    const extra = held.filter((h) => !listed.has(h.name)).map((h) => ({ name: h.name, release: releaseOf(h, 'Superseded') }))
      .sort((a, b) => { const [x, y] = [a, b].map((e) => `${String((e.release as { date?: unknown }).date ?? '')} ${e.name}`); return x < y ? 1 : -1; });
    for (const x of extra) warnings.push(`baselines/${x.name} is a release that "releases" in project.json does not list. It is shown after the others, as superseded, and is listed with the next save.`);
    const current = list.filter((x) => x.state === 'Released').length;
    if (current > 1) warnings.push(`${current} releases are marked as the current one in "releases" in project.json. Only the latest should be.`);
    const all = [...list.map((x) => ({ name: x.file, release: releaseOf(files.get(x.file)!, x.state) })), ...extra];
    const labels = new Map<string, string>();
    for (const { name, release } of all) {
      const label = String(release.label).trim().toLowerCase();
      if (labels.has(label)) warnings.push(`baselines/${labels.get(label)} and baselines/${name} are two releases with the label ${String(release.label)}.`);
      else labels.set(label, name);
    }
    return { records: all.map((x) => x.release), places: all.map((x) => `${x.name} at release`), warnings };
  },
};
