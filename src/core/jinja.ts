/**
 * A small Jinja subset, enough for header templates. Pure: text and context in,
 * text out. Supports:
 *   {{ a.b.c | filter | filter }}   dotted paths, string and number literals
 *   {% for x in list %}...{% endfor %}   with loop.index, index0, first, last
 *   {% if c %}...{% elif c %}...{% else %}...{% endif %}   c: path, not c, a == b, a != b
 *   {# comment #}
 * Filters: upper, lower, snake, length.
 *
 * Whitespace: indentation before a {% %} or {# #} tag is dropped, and so is the
 * newline straight after one, so block tags on their own lines leave no blank lines.
 * Anything else raises a TemplateError with a message fit to show the user.
 */

export class TemplateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TemplateError';
  }
}

export type Context = Record<string, unknown>;

type Node =
  | { k: 't'; s: string }
  | { k: 'v'; e: string }
  | { k: 'for'; n: string; e: string; body: Node[] }
  | { k: 'if'; arms: [cond: string | null, body: Node[]][] };

const fail = (m: string): never => {
  throw new TemplateError(m);
};

const own = (o: unknown, k: string): boolean =>
  o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);

export const FILTERS: Record<string, (v: unknown) => unknown> = {
  upper: (v) => String(v).toUpperCase(),
  lower: (v) => String(v).toLowerCase(),
  snake: (v) =>
    String(v)
      .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
      .replace(/[^A-Za-z0-9]+/g, '_')
      .toLowerCase(),
  length: (v) => {
    if (typeof v === 'string' || Array.isArray(v)) return v.length;
    if (v !== null && typeof v === 'object') return Object.keys(v).length;
    return fail('"length" needs a list or text');
  },
};

function atom(raw: string, sc: Context): unknown {
  const parts = raw.split('|').map((x) => x.trim());
  const p = parts[0];
  let v: unknown;
  if (/^(["']).*\1$/.test(p)) v = p.slice(1, -1);
  else if (/^-?\d+(\.\d+)?$/.test(p)) v = Number(p);
  else if (/^[A-Za-z_]\w*(\.\w+)*$/.test(p)) {
    v = sc;
    for (const k of p.split('.')) {
      if (!own(v, k)) fail('"' + p + '" is not defined');
      v = (v as Record<string, unknown>)[k];
    }
  } else fail('This preview can’t read "' + raw.trim() + '"');
  for (const n of parts.slice(1)) {
    if (!own(FILTERS, n)) fail('This preview has no filter "' + n + '"');
    v = FILTERS[n](v);
  }
  return v;
}

const truthy = (v: unknown): boolean => (Array.isArray(v) ? v.length > 0 : !!v);

function test(raw: string, sc: Context): boolean {
  const t = raw.trim();
  if (!t) fail('A condition is empty');
  if (/^not\s/.test(t)) return !test(t.slice(4), sc);
  const m = /^(.+?)\s*(==|!=)\s*(.+)$/.exec(t);
  if (m) return (atom(m[1], sc) === atom(m[3], sc)) === (m[2] === '==');
  return truthy(atom(t, sc));
}

function show(v: unknown): string {
  if (v === undefined || v === null) return '';
  return String(v);
}

function parse(text: string): Node[] {
  const src = text
    .replace(/\r\n/g, '\n')
    .replace(/(^|\n)[ \t]+(?=\{[%#])/g, '$1')
    .replace(/(\{%[^]*?%\}|\{#[^]*?#\})\n/g, '$1');
  const toks = src.split(/(\{\{[^]*?\}\}|\{%[^]*?%\}|\{#[^]*?#\})/);
  let i = 0;
  const block = (ends: string[]): { body: Node[]; end?: string; arg?: string } => {
    const out: Node[] = [];
    while (i < toks.length) {
      const t = toks[i++];
      if (t.startsWith('{{')) out.push({ k: 'v', e: t.slice(2, -2) });
      else if (t.startsWith('{#')) continue;
      else if (t.startsWith('{%')) {
        const s = t.slice(2, -2).replace(/^-|-$/g, '').trim();
        const w = s.split(/\s+/)[0];
        if (ends.includes(w)) return { body: out, end: w, arg: s.slice(w.length) };
        if (w === 'for') {
          const m = /^for\s+(\w+)\s+in\s+(.+)$/.exec(s) ?? fail('Can’t read "' + s + '"');
          out.push({ k: 'for', n: m[1], e: m[2], body: block(['endfor']).body });
        } else if (w === 'if') {
          const arms: [string | null, Node[]][] = [];
          let cond: string | null = s.slice(2);
          for (;;) {
            const r = block(cond === null ? ['endif'] : ['elif', 'else', 'endif']);
            arms.push([cond, r.body]);
            if (r.end === 'endif') break;
            cond = r.end === 'else' ? null : (r.arg ?? '');
          }
          out.push({ k: 'if', arms });
        } else fail('This preview doesn’t support "' + w + '" here');
      } else if (t) {
        if (t.includes('{{') || t.includes('{%') || t.includes('{#')) fail('A tag is not closed');
        out.push({ k: 't', s: t });
      }
    }
    if (ends.length) fail('Missing ' + ends[ends.length - 1]);
    return { body: out };
  };
  return block([]).body;
}

function run(nodes: Node[], sc: Context): string {
  return nodes
    .map((n) => {
      if (n.k === 't') return n.s;
      if (n.k === 'v') return show(atom(n.e, sc));
      if (n.k === 'if') {
        const a = n.arms.find((x) => x[0] === null || test(x[0], sc));
        return a ? run(a[1], sc) : '';
      }
      const list = atom(n.e, sc);
      if (!Array.isArray(list)) fail('"' + n.e.trim() + '" is not a list');
      const items = list as unknown[];
      return items
        .map((x, j) =>
          run(n.body, {
            ...sc,
            loop: { index: j + 1, index0: j, first: j === 0, last: j === items.length - 1, length: items.length },
            [n.n]: x,
          }),
        )
        .join('');
    })
    .join('');
}

/** Renders a template. Throws TemplateError on a template mistake. */
export function renderTemplate(text: string, ctx: Context): string {
  return run(parse(text), ctx);
}

/** Renders a template, reporting a mistake as `error` instead of throwing. */
export function tryRender(text: string, ctx: Context): { output: string; error: string } {
  try {
    return { output: renderTemplate(text, ctx), error: '' };
  } catch (e) {
    if (e instanceof TemplateError) return { output: '', error: e.message };
    throw e;
  }
}
