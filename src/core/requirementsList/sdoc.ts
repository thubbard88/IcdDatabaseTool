/**
 * Reads the requirements of one StrictDoc file (.sdoc). The form is described in
 * the StrictDoc user guide (https://strictdoc.readthedocs.io). [REQUIREMENT] and
 * [[REQUIREMENT]] blocks are requirements, and blocks with a name that the user
 * gives. It never throws: what it does not understand is in `problems`.
 */
import { LISTED, onOneLine, Problems, type Found, type Item } from './types';

const HEADER = /^(?:\[\[\/?([A-Z][A-Z0-9_]*)\]\]|\[\/?([A-Z][A-Z0-9_]*)\])\s*$/;
const FIELD = /^([A-Z][A-Za-z0-9_-]*):(?: (.*))?$/;
const MULTI = /^[A-Z][A-Za-z0-9_-]*: >>>\s*$/;
const CLOSE = /^<<<\s*$/;

/** Blocks that hold no requirement and need no word. */
const QUIET = new Set(['SECTION', 'TEXT']);
/** Fields that StrictDoc itself has and that the list does not need. Any other field is reported, but for those that the file declares in its [GRAMMAR]. */
const KNOWN = new Set(['UID', 'TITLE', 'STATUS', 'MID', 'TAGS', 'STATEMENT', 'RATIONALE', 'COMMENT']);
/** What a relation may hold, by its type. */
const PARTS: ReadonlyMap<string, readonly string[]> = new Map([
  ['Parent', ['VALUE', 'ROLE']], ['Child', ['VALUE', 'ROLE']],
  ['File', ['ROLE', 'FORMAT', 'PATH', 'ELEMENT', 'ID', 'LINE_RANGE', 'HASH']],
]);
/** Blocks with a form of their own. A blank line ends them. */
const HEAD = new Set(['DOCUMENT', 'GRAMMAR']);
/** In a [GRAMMAR]: the kind of block that the lines after it are about, and one field of it. */
const DECLARES = { block: /^- TAG: *(\S+)\s*$/, field: /^\s+- TITLE: *(\S+)\s*$/ };

interface Block {
  /** Not there in a damaged block, which was reported where it starts. */
  tag?: string;
  line: number;
  fields: Map<string, string>;
  parents: string[];
  children: string[];
}

export function readSdoc(text: string, file: string, requirementBlocks: readonly string[] = []): Found {
  const counts = new Set(['REQUIREMENT', ...requirementBlocks]);
  /** The name in a line that starts a block of a requirement, also a damaged one such as ` [REQUIREMENT]`. */
  const started = (line: string) => { const h = HEADER.exec(line); const tag = h && (h[1] ?? h[2]); return tag && !line.includes('/') && counts.has(tag) ? tag : undefined; };
  const damaged = (line: string) => counts.has(/^\s*\[*([A-Z][A-Z0-9_]*)\]/.exec(line)?.[1] ?? '');
  const lines = text.replace(/^\uFEFF+/, '').split(/\r\n|\r|\n/);
  const items: Item[] = [];
  const problems = new Problems(LISTED.file, file);
  const say = (at: number, message: string) => { problems.add({ file, line: at + 1, text: message }); };
  let block: Block | undefined;
  const unread = new Set<string>();
  /** The fields that the grammar of this file declares, by the kind of block. The kind that is being declared. */
  const declared = new Map<string, Set<string>>();
  let declares: Set<string> | undefined;
  /** A file that the grammar takes its fields from. It is not read. */
  let imported: string | undefined;
  /** Names of other blocks without a UID that were reported, such as notes: there can be many. */
  const noUid = new Set<string>();
  /** The type of the relation that the lines belong to, inside RELATIONS. */
  let relations: { type?: string; at: number; value: boolean } | undefined;

  const endRelation = () => {
    if (relations && (relations.type === 'Parent' || relations.type === 'Child') && !relations.value) {
      say(relations.at, `A ${relations.type} relation has no VALUE.`);
    }
    if (relations) relations = { at: relations.at, value: false };
  };
  const end = () => {
    endRelation();
    relations = undefined;
    const b = block;
    block = undefined;
    if (!b?.tag || (!counts.has(b.tag) && (HEAD.has(b.tag) || QUIET.has(b.tag)))) return;
    const id = b.fields.get('UID') ?? '';
    if (!counts.has(b.tag)) {
      if (id) say(b.line, `${id} is in a [${b.tag}] block, not in a [REQUIREMENT] block. It is not read.`);
      else if (!noUid.has(b.tag)) say(b.line, `This [${b.tag}] block has no UID. It is not read. This is said once for each file.`);
      if (!id) noUid.add(b.tag);
    } else if (!id) say(b.line, b.tag === 'REQUIREMENT' ? 'This requirement has no UID. It is not read.' : `This [${b.tag}] requirement has no UID. It is not read.`);
    else {
      items.push({
        id, title: b.fields.get('TITLE') ?? '', status: b.fields.get('STATUS') ?? '',
        parents: b.parents, children: b.children, levels: [], line: b.line + 1,
      });
    }
  };

  const declare = (line: string) => {
    imported ??= /^IMPORT_FROM_FILE: *(\S.*?)\s*$/.exec(line)?.[1];
    const tag = DECLARES.block.exec(line)?.[1];
    if (tag !== undefined) {
      declares = declared.get(tag) ?? new Set();
      declared.set(tag, declares);
    } else {
      const field = DECLARES.field.exec(line)?.[1];
      if (field !== undefined) declares?.add(field);
    }
  };

  /** The numbers of the lines that close a text, to find the next one fast. */
  const closes = lines.flatMap((l, i) => (CLOSE.test(l) ? [i] : []));
  let nextClose = 0;

  /** The text that starts with >>> at line `at`, and the line to go on with. */
  const multiline = (at: number): { value: string; next: number } => {
    while (nextClose < closes.length && closes[nextClose] <= at) nextClose++;
    const close = closes[nextClose] ?? lines.length;
    let header: number | undefined;
    const inside: number[] = [];
    let missing = close === lines.length;
    for (let i = at + 1; i < close; i++) {
      if (missing && header !== undefined) break;
      if (HEADER.test(lines[i])) {
        header ??= i;
        // A block that the user did not name is no requirement, but with a UID it may be one that is lost.
        if (started(lines[i]) || (!lines[i].includes('/') && /^UID:/.test(lines[i + 1] ?? ''))) inside.push(i);
      } else if (header !== undefined && MULTI.test(lines[i])) { missing = true; break; }
    }
    if (missing) {
      // The text ends before the next block, so that the blocks after it are read.
      say(at, 'The text that starts with >>> here is not closed with <<<. The lines up to the next block are not read.');
      return { value: '', next: header ?? lines.length };
    }
    for (const requirement of inside) {
      const h = HEADER.exec(lines[requirement])!;
      say(requirement, `This [${h[1] ?? h[2]}] line is inside a text between >>> and <<<. It is not read. Is a <<< missing above it?`);
    }
    return { value: lines.slice(at + 1, close).join('\n').trim(), next: close + 1 };
  };

  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    if (line.trim() === '') { end(); i++; continue; }

    const header = HEADER.exec(line);
    if (header) {
      end();
      const tag = header[1] ?? header[2];
      if (line.includes('/')) { i++; continue; }
      block = { tag, line: i, fields: new Map(), parents: [], children: [] };
      if (tag === 'DOCUMENT_FROM_FILE') {
        say(i, 'A [DOCUMENT_FROM_FILE] block is not followed. The file that it names must be read too.');
        block.tag = undefined;
      }
      i++;
      continue;
    }
    if (line.startsWith('[')) {
      end();
      say(i, 'This block starts with a damaged line. The block is not read.');
      block = { line: i, fields: new Map(), parents: [], children: [] };
      i++;
      continue;
    }
    if (block?.tag && HEAD.has(block.tag)) {
      if (!damaged(line)) {
        if (block.tag === 'GRAMMAR') declare(line);
        i++;
        continue;
      }
      end();
    }

    const field = FIELD.exec(line);
    if (!block) {
      say(i, 'This line is not in a block. It is not read, and neither are the lines up to the next block.');
      block = { line: i, fields: new Map(), parents: [], children: [] };
      i = field?.[2]?.trim() === '>>>' ? multiline(i).next : i + 1;
      continue;
    }

    if (field) {
      endRelation();
      relations = undefined;
      const [, name, rest = ''] = field;
      if ((name === 'RELATIONS' || name === 'REFS') && rest.trim() === '') {
        relations = { at: i, value: false };
        i++;
        continue;
      }
      const at = i;
      if (name === 'UID' && block.tag && block.fields.has('UID')) {
        say(i, `A second UID, ${rest.trim()}, is in the block of ${block.fields.get('UID')}. Is a [REQUIREMENT] line missing above it? It is not read, and neither are the lines up to the next block.`);
        end();
        block = { line: i, fields: new Map(), parents: [], children: [] };
      }
      if (block.tag && counts.has(block.tag) && !KNOWN.has(name)) {
        if (name === 'RELATIONS' || name === 'REFS') say(i, `There is text behind ${name}: in this line. These relations are not read.`);
        // A field of their own that the authors declared is known to them. One that is not declared can be a wrong letter.
        else if (!unread.has(name) && !declared.get(block.tag)?.has(name)) { say(i, `The field "${name}" is not read${imported === undefined ? '' : `. Whether the grammar in ${imported} declares it is not known, as that file is not read either`}. This is said once for each file.`); unread.add(name); }
      }
      let value = rest.trim();
      if (value === '>>>') ({ value, next: i } = multiline(i));
      else i++;
      if (name === 'UID' || name === 'TITLE' || name === 'STATUS') {
        value = onOneLine(value);
        if (block.fields.has(name)) { if (block.tag) say(at, `${name} is here a second time. The first one counts.`); }
        else block.fields.set(name, value);
      }
      continue;
    }

    if (relations) {
      const type = /^- TYPE:(.*)$/.exec(line);
      const more = /^ +([A-Z_]+):(.*)$/.exec(line);
      if (type) {
        endRelation();
        relations = { type: type[1].trim(), at: i, value: false };
        if (block.tag && !PARTS.has(relations.type!)) {
          say(i, `The relation type "${relations.type}" is not known. The relation is not read.`);
        }
        i++;
        continue;
      }
      if (more && relations.type !== undefined) {
        const value = more[2].trim();
        if (more[1] === 'VALUE' && value && (relations.type === 'Parent' || relations.type === 'Child')) {
          (relations.type === 'Parent' ? block.parents : block.children).push(value);
          relations.value = true;
        }
        const parts = PARTS.get(relations.type);
        if (block.tag && parts && !parts.includes(more[1])) say(i, `${more[1]} does not belong in a ${relations.type} relation. It is not read.`);
        i++;
        continue;
      }
    }
    if (block.tag) say(i, 'This line is not understood.');
    i++;
  }
  end();
  return { items, problems: problems.all() };
}
