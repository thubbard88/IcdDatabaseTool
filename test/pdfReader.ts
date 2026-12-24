/** Reads back the files our writer makes, from the format's own rules rather than the writer's code. */

export interface PdfText { page: number; x: number; y: number; size: number; bold: boolean; text: string }

const latin = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join('');
const winAnsi = new TextDecoder('windows-1252');

export function readPdf(bytes: Uint8Array) {
  const file = latin(bytes);
  const start = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(file)![1]);
  const [, count] = /^xref\n0 (\d+)\n/.exec(file.slice(start))!;
  const entries = file.slice(start).split('\n').slice(2, 2 + Number(count)).map((l) => ({ line: l, at: Number(l.slice(0, 10)), used: l[17] === 'n' }));
  const object = (n: number) => {
    const from = entries[n].at;
    return file.slice(from, file.indexOf('\nendobj', from));
  };
  const streamOf = (n: number) => {
    const body = object(n);
    const length = Number(/\/Length (\d+)/.exec(body)![1]);
    const at = body.indexOf('stream\n') + 7;
    if (body.slice(at + length, at + length + 10) !== '\nendstream') throw new Error(`Stream ${n} is not as long as it says.`);
    return body.slice(at, at + length);
  };
  const root = Number(/\/Root (\d+)/.exec(file.slice(start))![1]);
  const pagesAt = Number(/\/Pages (\d+)/.exec(object(root))![1]);
  const kids = [.../(\d+) 0 R/g[Symbol.matchAll](/\/Kids \[([^\]]*)\]/.exec(object(pagesAt))![1])].map((m) => Number(m[1]));
  const declared = Number(/\/Count (\d+)/.exec(object(pagesAt))![1]);
  const unicode = (fontObject: number) => new Map([...streamOf(Number(/\/ToUnicode (\d+)/.exec(object(fontObject))![1])).matchAll(/<([0-9A-F]{2})> <([0-9A-F]{4})>/g)].map((m) => [parseInt(m[1], 16), String.fromCharCode(parseInt(m[2], 16))]));
  const texts: PdfText[] = [];
  kids.forEach((n, page) => {
    const body = object(n);
    const fonts = Object.fromEntries([.../\/(F\d) (\d+) 0 R/g[Symbol.matchAll](body)].map((m) => [m[1], Number(m[2])]));
    for (const block of streamOf(Number(/\/Contents (\d+)/.exec(body)![1])).matchAll(/BT (.*?) ET$/gm)) {
      const [, x, y] = /(-?[\d.]+) (-?[\d.]+) Td/.exec(block[1])!;
      let text = '';
      let bold = false;
      let size = 0;
      for (const run of block[1].matchAll(/\/(F\d) ([\d.]+) Tf \(((?:\\.|[^\\)])*)\) Tj/g)) {
        const codes: number[] = [];
        for (const c of run[3].matchAll(/\\(\d{3})|\\(.)|(.)/g)) codes.push(c[1] ? parseInt(c[1], 8) : (c[2] ?? c[3]).charCodeAt(0));
        size = Number(run[2]);
        const font = object(fonts[run[1]]);
        bold ||= font.includes('Helvetica-Bold');
        const map = font.includes('ToUnicode') ? unicode(fonts[run[1]]) : undefined;
        text += map ? codes.map((c) => map.get(c) ?? '\ufffd').join('') : winAnsi.decode(new Uint8Array(codes));
      }
      texts.push({ page, x: Number(x), y: 792 - Number(y), size, bold, text });
    }
  });
  return { file, entries, object, pages: kids.length, declared, texts, text: texts.map((t) => t.text).join('\n') };
}

/** Rows of a CSV, quotes and all. */
export function readCsv(text: string): string[][] {
  const rows: string[][] = [[]];
  let cell = '';
  let quoted = false;
  const s = text.replace(/^\ufeff/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) { if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; }
    else if (c === '"') quoted = true;
    else if (c === ',') { rows[rows.length - 1].push(cell); cell = ''; }
    else if (c === '\n') { rows[rows.length - 1].push(cell); cell = ''; rows.push([]); }
    else if (c !== '\r') cell += c;
  }
  return rows.slice(0, -1);
}
