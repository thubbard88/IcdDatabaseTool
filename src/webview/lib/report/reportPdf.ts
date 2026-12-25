import { TERMS, type DelayPart } from '../delayModel';
import { list, plural } from '../routing';
import { keyList, percent, short, signed } from './format';
import { Flow, INK, MARGIN, WIDTH, type Cell, type TableRow } from './flow';
import { textWidth, wrap } from './pdf';
import { delayOf, marginOf, partText, resultText, sumText, type AnalogTerm, type Explanation, type Figures, type Parts, type ReceiverSummary, type Report, type Row } from './reportModel';

/** Words and draws a report as a PDF. It adds up nothing and leaves nothing out: every count comes from the report. */

const tone = (f: Figures) => (f.late ? INK.bad : f.status === 'bounded' ? INK.good : INK.text);
const small = (text: string, color: string = INK.soft) => ({ text, size: 7.5, color });
const none = (values: string[]) => (values.length ? values.join(', ') : 'None');

/** Fills that stay apart without colour: dark, white, middle and pale, each with its own letter. */
const PARTS = [
  { letter: 'S', label: TERMS.specified.label, fill: '#1f4e79', ink: '#ffffff' },
  { letter: 'B', label: 'Bus access + transmission', fill: '#ffffff', ink: '#000000' },
  { letter: 'C', label: 'Analog conversion + filters', fill: '#d8c48c', ink: '#000000' },
  { letter: 'R', label: TERMS.receive.label, fill: '#7fa8c9', ink: '#000000' },
  { letter: 'M', label: TERMS.method.label, fill: '#dfe7ee', ink: '#000000' },
] as const;

/** The slowest value of each part, as far as it can be placed on an axis. */
function lengths({ parts: { specified, access, frame, conversion, receive, method }, status }: Figures): number[] {
  const of = (p: Parts['specified']) => ('none' in p ? 0 : p.worst);
  if (conversion) return status === 'overloaded' ? [] : [of(specified), 0, of(conversion), of(receive), of(method)];
  // Past a wait without limit there is no place on the axis for the rest.
  return 'none' in access ? [of(specified)] : [of(specified), of(access) + of(frame), 0, of(receive), of(method)];
}

function facts(f: Flow, r: Report): void {
  const s = r.subscriptions;
  f.table({
    columns: [{ title: 'About this report', width: 24 }, { title: '', width: 76 }],
    rows: ([
      ['Project', r.projectName],
      ['Version', [{ text: r.snapshot.title, bold: true }, { text: r.snapshot.state }]],
      ['Snapshot checksum', [{ text: r.snapshot.checksum }, small('SHA-256 of the design. Equal checksums mean equal inputs.')]],
      ['Generated', `${r.generated} by ${r.tool}`],
      ['Scope', `${r.scope}. Filters: ${r.filters}.`],
      ['Paths shown', `${r.tally.paths} of ${r.total}, ${r.excluded} left out. All bus traffic is counted, whatever the scope.`],
      ['Subscriptions', `${s.requested} requested = ${s.modelled} modelled + ${s.uncovered} not modelled. ${s.excluded} outside the scope.`],
      ['Timing basis', 'End to end, from a new value at the publisher to its use in the receiver. Nominal and slowest modelled delay.'],
    ] as [string, Cell][]).map(([label, value]) => ({ cells: [{ text: label, bold: true }, value] })),
  });
}

function counts(f: Flow, r: Report): void {
  const t = r.tally;
  const items: [string, number, boolean][] = [
    ['Unique signals', t.signals, false], ['Receiver paths', t.paths, false], ['Over the limit', t.over, t.over > 0], ['No limit set', t.unlimited, false], ['Sent too slowly', t.slow, t.slow > 0], ['Incomplete', t.incomplete, false],
    ['Overloaded', t.overloaded, t.overloaded > 0], ['Not modelled', r.subscriptions.uncovered, false],
  ];
  const w = WIDTH / items.length;
  f.draw((page, y) => items.forEach(([label, n, bad], i) => {
    const x = MARGIN + i * w;
    page.box(x, y, w - 5, 42, { stroke: INK.rule, line: 0.6 });
    page.text(x + 6, y + 20, String(n), { size: 15, face: 'bold', color: bad ? INK.bad : INK.band });
    page.text(x + 6, y + 34, label, { size: 7.5, color: INK.soft });
  }), 50);
  if (t.overIncomplete) f.paragraph(`${t.overIncomplete} of the paths over the limit ${t.overIncomplete === 1 ? 'is' : 'are'} incomplete as well: the known part alone is over, and is counted in both.`, { size: 8, color: INK.soft });
}

const minimum = (m: { minMarginMs?: number }, t: { paths: number; unlimited: number }) => (m.minMarginMs !== undefined ? signed(m.minMarginMs) : t.paths && t.paths === t.unlimited ? 'No limit' : t.paths ? 'None finite' : 'No path');

function receiverTable(f: Flow, r: Report): void {
  f.heading('Receivers', { then: 80 });
  f.paragraph('The slowest delay and the margin are in ms. The margin is the end-to-end limit minus the slowest modelled delay, for signals that have a limit. Below zero is over the limit. Limiting paths have the smallest margin of the receiver, or the slowest delay where no signal has a limit.', { size: 8.5, color: INK.soft });
  if (!r.receivers.length) { f.paragraph('No receiver is in this report.'); return; }
  const c = !!r.comparison;
  f.table({
    columns: [
      { title: 'Receiver', width: 14 }, { title: 'Bus', width: 13 }, { title: 'Slowest delay', width: 10, right: true }, { title: 'Reads at', width: 12 }, { title: 'Paths', width: 8, right: true }, { title: 'Over limit', width: 8, right: true },
      { title: 'Incomplete', width: 13, right: true }, { title: 'Overloaded', width: 13, right: true }, { title: 'Not modelled', width: 12, right: true }, { title: 'Smallest margin', width: 12, right: true },
      ...(c ? [{ title: 'With candidate', width: 13, right: true }] : []), { title: 'Limiting paths', width: 14 },
    ],
    rows: r.receivers.map((x) => ({
      cells: [
        { text: x.receiver, bold: true, ...(x.tally.paths ? { to: `receiver:${x.receiver}` } : {}) }, none(x.buses), x.slowestMs === undefined ? 'None finite' : x.slowestMs.toFixed(2), x.readRate === 'Not configured' ? 'Not set' : x.readRate, String(x.tally.paths), String(x.tally.over), String(x.tally.incomplete), String(x.tally.overloaded), String(x.uncovered),
        { text: minimum(x, x.tally), bold: true, color: (x.minMarginMs ?? 0) < 0 ? INK.bad : INK.text },
        ...(c ? [{ text: x.candidate ? minimum(x.candidate, x.candidate.tally) : 'No path', bold: true, color: (x.candidate?.minMarginMs ?? 0) < 0 ? INK.bad : INK.text }] : []),
        x.limiting.length ? { text: keyList(x.limiting), to: x.limiting[0] } : 'None',
      ],
    })),
  });
}

/** Smallest margins about one zero line. Drawn a few receivers at a time, so that a long list runs on to the next page. */
function marginChart(f: Flow, r: Report): void {
  const finite = r.receivers.filter((x) => x.minMarginMs !== undefined);
  if (!finite.length) return;
  const compared = !!r.comparison;
  const values = finite.flatMap((x) => [x.minMarginMs!, ...(x.candidate?.minMarginMs !== undefined ? [x.candidate.minMarginMs] : [])]);
  const [lo, hi] = [Math.min(0, ...values), Math.max(0, ...values)];
  const [x0, x1] = [MARGIN + 150, MARGIN + WIDTH - 62];
  const at = (v: number) => (hi === lo ? x0 : x0 + ((v - lo) / (hi - lo)) * (x1 - x0));
  const bars = compared ? 32 : 20;
  const names = new Map(finite.map((x) => [x.receiver, wrap(x.receiver, 142, 9, 'bold')]));
  const step = Math.max(bars, ...[...names.values()].map((n) => n.length * 12 + 6));
  f.heading(compared ? 'Smallest margin by receiver, current and candidate' : 'Smallest margin by receiver', { then: 24 + step });
  const legend = () => f.draw((page, y) => {
    page.box(MARGIN, y + 1, 10, 8, { fill: PARTS[0].fill });
    page.text(MARGIN + 14, y + 8, 'Current', { size: 8 });
    if (compared) {
      page.box(MARGIN + 60, y + 1, 10, 8, { fill: '#ffffff', stroke: '#000000' });
      page.text(MARGIN + 74, y + 8, 'Candidate', { size: 8 });
    }
    page.text(at(0) - textWidth('0 ms', 8) / 2, y + 8, '0 ms', { size: 8 });
  }, 13);
  legend();
  for (const x of finite) {
    f.draw((page, y) => {
      const bar = (v: number | undefined, top: number, current: boolean, missing: string) => {
        if (v === undefined) { page.text(at(0) + 5, top + 8, missing, { size: 8, color: INK.bad }); return; }
        const [a, b] = [Math.min(at(0), at(v)), Math.max(at(0), at(v))];
        page.box(a, top, b - a, 10, current ? { fill: PARTS[0].fill } : { fill: '#ffffff', stroke: '#000000' });
        page.text(MARGIN + WIDTH - textWidth(`${signed(v)} ms`, 8.5, 'bold'), top + 8, `${signed(v)} ms`, { size: 8.5, face: 'bold' });
      };
      names.get(x.receiver)!.forEach((line, i) => page.text(MARGIN, y + 10 + i * 12, line, { size: 9, face: 'bold' }));
      bar(x.minMarginMs, y + 2, true, '');
      if (compared) bar(x.candidate?.minMarginMs, y + 15, false, 'No finite margin');
      page.line(at(0), y - 2, at(0), y + step - 2, { width: 1 });
    }, step);
  }
  f.space(6);
}

function priorities(f: Flow, r: Report): void {
  if (!r.priorities.length) return;
  f.heading('What to look at first', { then: 30 });
  r.priorities.forEach((x, i) => {
    f.paragraph(`${i + 1}. ${x.text}`, { after: x.rows.length ? 0 : 4 });
    if (x.rows.length) f.paragraph(`See ${keyList(x.rows)}`, { indent: 12, size: 8.5, color: INK.link, to: x.rows[0] });
  });
}

/** How often the publisher sends, or why there is no figure. */
const sent = (f: Figures) => (f.frameHz !== undefined ? { text: short(f.frameHz) } : small(f.analog?.continuous ? 'analog' : 'not stated', INK.text));

function detailRow(r: Row, explained: Map<string, string>): TableRow {
  const note = explained.get(r.key);
  return {
    anchor: r.key,
    cells: [
      [{ text: r.key, bold: true }, ...(r.limiting ? [small('Limiting', INK.text)] : []), ...(note ? [{ text: note, size: 7.5, to: note }] : [])],
      [{ text: r.signal, bold: true }, small(r.signalId)],
      [{ text: `${r.publisher} to ${r.receiver}` }, { text: `${r.bus}, ${r.analog ? 'analog' : r.frame}` }, small(`${r.message}, ${r.messageId}`), small(r.frameId.startsWith(r.realizationId) ? r.frameId : `${r.realizationId}, ${r.frameId}`)],
      [sent(r), small(r.requiredHz === undefined ? 'none required' : `needs ${short(r.requiredHz)}`)],
      delayOf(r, 'nominal'), delayOf(r, 'worst'), r.limitMs === undefined ? 'None' : short(r.limitMs),
      { text: marginOf(r), bold: true, color: tone(r) },
      [{ text: resultText(r) }, ...(r.slow ? [small(r.slow, INK.bad)] : []), ...r.reasons.map((x) => small(x, INK.text))],
    ],
  };
}

function details(f: Flow, r: Report): void {
  f.heading('Receiver details', { size: 16, then: 160 });
  f.paragraph(`Every modelled path in this report, one row for each signal, ${r.rows.some((x) => x.analog) ? 'frame or analog channel' : 'frame'} and receiver. Times are in ms. Slowest is the slowest modelled delay. "At least" and "at most" mark figures that leave out a missing input. Within a receiver, paths without a finite result come first, then the smallest margin.`, { size: 8.5, color: INK.soft });
  if (!r.rows.length) { f.paragraph('No path to show. This is not a pass. The next section lists the subscriptions that could not be modelled.', { bold: true }); return; }
  const explained = new Map(r.explanations.flatMap((e) => e.rows.map((k): [string, string] => [k, e.id])));
  for (const x of r.receivers.filter((y) => y.tally.paths)) {
    f.space(6);
    f.keep(110);
    f.anchor(`receiver:${x.receiver}`);
    const over = x.tally.overloaded ? `, ${x.tally.overloaded} overloaded` : '';
    f.table({
      title: { text: x.readRate === 'Not sampled' ? `${x.receiver}: does not sample` : `${x.receiver}: ${x.readRate === 'Not configured' ? 'read rate not configured' : `reads at ${x.readRate}`}, ${x.method}`, note: `${x.tally.over} of ${x.tally.paths} over limit${over}`, bad: x.tally.over + x.tally.overloaded > 0 },
      columns: [
        { title: 'Path', width: 9 }, { title: 'Signal', width: 18 }, { title: 'Route', width: 29 }, { title: 'Sent, Hz', width: 9, right: true }, { title: 'Nominal', width: 9, right: true },
        { title: 'Slowest', width: 9, right: true }, { title: 'Limit', width: 7, right: true }, { title: 'Margin', width: 10, right: true }, { title: 'Result', width: 16 },
      ],
      rows: r.rows.filter((y) => y.receiver === x.receiver).map((y) => detailRow(y, explained)),
    });
  }
}

function omissions(f: Flow, r: Report): void {
  f.heading('Subscriptions not modelled', { then: 80, anchor: 'omissions' });
  const s = r.subscriptions;
  f.paragraph(`${s.requested} requested = ${s.modelled} with a modelled path + ${s.uncovered} without. One subscription is one signal of a message at one receiving LRU. Nothing below has been shown to arrive in time.`, { size: 8.5, color: INK.soft });
  if (!r.omissions.length) f.paragraph(s.requested ? 'Every subscription in this report has a modelled path.' : 'No subscription is in the scope of this report.');
  else {
    f.table({
      columns: [{ title: 'Signal', width: 24 }, { title: 'Message', width: 20 }, { title: 'Receiver', width: 14 }, { title: 'Why there is no path', width: 42 }],
      rows: r.omissions.map((o) => ({ cells: [[{ text: o.signal, bold: true }, small(o.signalId)], [{ text: o.message }, small(o.messageId), ...(r.bySource ? [small(`from ${o.publisher}`)] : [])], o.receiver, o.reasons.map((text) => ({ text }))] })),
    });
  }
  if (r.leftOutRoutes.length) {
    f.table({
      title: { text: 'Routes left out of a modelled subscription' },
      columns: [{ title: 'Signal', width: 24 }, { title: 'Message', width: 20 }, { title: 'Receiver', width: 14 }, { title: 'Route that could not be timed', width: 42 }],
      rows: r.leftOutRoutes.map((o) => ({ cells: [[{ text: o.signal, bold: true }, small(o.signalId)], [{ text: o.message }, small(o.messageId), ...(r.bySource ? [small(`from ${o.publisher}`)] : [])], o.receiver, o.routesLeftOut.map((text) => ({ text }))] })),
    });
  }
}

/** A round step that gives about five ticks. */
function tickStep(max: number): number {
  const rough = max / 5;
  const unit = 10 ** Math.floor(Math.log10(rough));
  return [1, 2, 5].map((m) => m * unit).find((s) => s >= rough) ?? 10 * unit;
}

/** Stacked bars on one axis from zero, with a labelled line at each limit. */
function delayBars(f: Flow, bars: { label: string; f: Figures }[], limits: number[]): void {
  const max = Math.max(...limits.slice(0, 1), ...bars.flatMap((b) => lengths(b.f).reduce((a, x) => a + x, 0))) * 1.05 || 1;
  const [x0, x1] = [MARGIN + 92, MARGIN + WIDTH - 88];
  const at = (ms: number) => x0 + (ms / max) * (x1 - x0);
  const shown = limits.filter((l) => l <= max);
  const height = 22 + bars.length * 24 + 16;
  f.draw((page, y) => {
    bars.forEach(({ label, f: figures }, i) => {
      const top = y + 18 + i * 24;
      page.text(MARGIN, top + 11, label, { size: 8.5, face: 'bold' });
      let from = 0;
      lengths(figures).forEach((ms, k) => {
        if (ms <= 0) return;
        const [a, b] = [at(from), at(from + ms)];
        page.box(a, top, b - a, 16, { fill: PARTS[k].fill, stroke: '#000000', line: 0.5 });
        if (b - a > 9) page.text((a + b) / 2 - textWidth(PARTS[k].letter, 7.5, 'bold') / 2, top + 10.8, PARTS[k].letter, { size: 7.5, face: 'bold', color: PARTS[k].ink });
        from += ms;
      });
      const text = figures.status === 'overloaded' ? 'No limit' : `${delayOf(figures, 'worst')} ms`;
      page.text(MARGIN + WIDTH - textWidth(text, 8.5, 'bold'), top + 11, text, { size: 8.5, face: 'bold', color: figures.late ? INK.bad : INK.text });
    });
    const foot = y + 18 + bars.length * 24;
    let used = -Infinity;
    for (const l of shown) {
      page.line(at(l), y + 13, at(l), foot, { width: 1.2, dash: [3, 2] });
      const text = `Limit ${short(l)} ms`;
      const x = Math.min(at(l) - 2, MARGIN + WIDTH - textWidth(text, 7.5));
      if (x > used + 6) { page.text(x, y + 9, text, { size: 7.5, face: 'bold' }); used = x + textWidth(text, 7.5, 'bold'); }
    }
    page.line(x0, foot, x1, foot, { width: 0.6 });
    const step = tickStep(max);
    for (let i = 0; i * step <= max; i++) {
      const ms = i * step;
      page.line(at(ms), foot, at(ms), foot + 3, { width: 0.6 });
      const text = i ? String(Number(ms.toPrecision(6))) : '0 ms';
      page.text(at(ms) - textWidth(text, 7) / 2, foot + 10, text, { size: 7, color: INK.soft });
    }
  }, height);
}

/** What the letters on the bars stand for: only those that are used, on as many lines as they need. */
function partLegend(f: Flow, shown: Explanation[]): void {
  const used = PARTS.filter((p) => (p.letter === 'C' ? shown.some((e) => e.current.analog) : p.letter === 'B' ? shown.some((e) => !e.current.analog) : true));
  const lines: (typeof PARTS)[number][][] = [[]];
  const wide = (p: (typeof PARTS)[number]) => 16 + textWidth(p.label, 8) + 14;
  for (const p of used) {
    if (lines[lines.length - 1].concat(p).reduce((n, x) => n + wide(x), 0) > WIDTH) lines.push([]);
    lines[lines.length - 1].push(p);
  }
  f.draw((page, y) => lines.forEach((line, i) => {
    let x = MARGIN;
    const top = y + i * 14;
    for (const p of line) {
      page.box(x, top + 1, 12, 10, { fill: p.fill, stroke: '#000000', line: 0.5 });
      page.text(x + 6 - textWidth(p.letter, 7, 'bold') / 2, top + 8.6, p.letter, { size: 7, face: 'bold', color: p.ink });
      page.text(x + 16, top + 9, p.label, { size: 8 });
      x += wide(p);
    }
  }), 4 + lines.length * 14);
}

/** Every term of an analog path with what it rests on. A term that is not known says what is needed. */
function analogTerms(c: Figures, next: Figures | undefined): TableRow[] {
  const cells = (t: AnalogTerm | undefined): Cell[] => (t?.ms ? [short(t.ms.nominal), short(t.ms.worst)] : ['Not known', 'Not known']);
  const how = (t: AnalogTerm) => (t.missing ? `Needed: ${t.missing}` : [t.note, t.basis === 'derived' ? undefined : `${t.basis}${t.ref ? `, ${t.ref}` : ''}`].filter(Boolean).join('. '));
  return c.analog!.terms.map((t, i) => {
    const after = next?.analog?.terms[i];
    const note = after && how(after) !== how(t) ? `${how(t)}. Candidate: ${how(after)}` : how(t);
    return { cells: [[{ text: `${t.label}, ${t.device}`, bold: true }, ...(note ? [small(note)] : [])], ...cells(t), ...(next ? cells(after) : [])] };
  });
}

function explanation(f: Flow, e: Explanation, rows: Map<string, Row>): void {
  const own = e.rows.map((k) => rows.get(k)!);
  const { current: c } = e;
  // Only worth a second bar when the candidate changes this calculation.
  const next = e.candidate && JSON.stringify([e.candidate.parts, e.candidate.status]) !== JSON.stringify([c.parts, c.status]) ? e.candidate : undefined;
  const limits = [...new Set(own.flatMap((r) => (r.limitMs === undefined ? [] : [r.limitMs])))].sort((a, b) => a - b);
  const rates = (x: Figures) => (x.frameHz === undefined ? 'Analog' : `${short(x.frameHz)} Hz`);
  const bars = [{ label: next ? `Current, ${rates(c)}` : rates(c), f: c }, ...(next ? [{ label: `Candidate, ${rates(next)}`, f: next }] : [])];
  // Paths from different publishers can be worked out alike. Each is named with its own frames.
  const from = [...new Set(own.map((r) => r.publisher))].map((x) => `${x} to ${e.receiver} on ${e.bus}, ${list([...new Set(own.filter((r) => r.publisher === x).map((r) => r.frame))])}`);
  f.heading(`${e.id}. ${from.join('; ')}`, { size: 11, then: 285 + bars.length * 24, anchor: e.id });
  f.paragraph(`Applies to ${keyList(e.rows)}: ${[...new Set(own.map((r) => r.signal))].join(', ')}.`, { to: e.rows[0], size: 8.5, color: INK.link });
  delayBars(f, bars, limits);
  const columns = [{ title: next ? 'Nominal, current' : 'Nominal', width: 13, right: true }, { title: next ? 'Slowest, current' : 'Slowest', width: 13, right: true }, ...(next ? [{ title: 'Nominal, candidate', width: 13, right: true }, { title: 'Slowest, candidate', width: 13, right: true }] : [])];
  const processing = { cells: [{ text: 'Processing in the receiver', bold: true }, 'Not modelled', 'Not modelled', ...(next ? ['Not modelled', 'Not modelled'] : [])] };
  const total = { cells: [{ text: 'Total', bold: true }, ...[c, ...(next ? [next] : [])].flatMap((x) => [{ text: delayOf(x, 'nominal'), bold: true }, { text: delayOf(x, 'worst'), bold: true }])] };
  const term = (label: string, key: DelayPart, how: string) => ({
    cells: [[{ text: label, bold: true }, small(how)], partText(c.parts[key], 'nominal'), partText(c.parts[key], 'worst'), ...(next ? [partText(next.parts[key], 'nominal'), partText(next.parts[key], 'worst')] : [])],
  });
  const period = (hz: number) => `1000 / ${short(hz)} Hz`;
  const both = (of: (x: Figures) => string) => (next && of(next) !== of(c) ? `${of(c).replace(/\.$/, '')}. Candidate: ${of(next)}` : of(c));
  if (c.analog) f.table({ columns: [{ title: 'Part, ms', width: next ? 52 : 74 }, ...columns], rows: [...analogTerms(c, next), processing, total] });
  else f.table({
    columns: [{ title: 'Part, ms', width: next ? 52 : 74 }, ...columns],
    rows: [
      term(TERMS.specified.label, 'specified', both((x) => `Stated for the signal. The wait for the next transmission is inside it: the frame is sent every ${period(x.frameHz!)}`)),
      term(TERMS.access.label, 'access', both((x) => x.busBasis)),
      // One value: nominal and slowest are the same for a frame.
      { cells: [[{ text: TERMS.frame.label, bold: true }, small(e.transmission ?? '')], ...[c, ...(next ? [next] : [])].flatMap((x): Cell[] => [{ text: partText(x.parts.frame, 'worst'), span: 2 }, ''])] },
      term(TERMS.receive.label, 'receive', both((x) => (x.receiverHz ? `Half a sample period, or a whole one. Period: ${period(x.receiverHz)}` : 'The receiver has no sampling rate, so this is unknown, not zero'))),
      term(TERMS.method.label, 'method', both((x) => x.method)),
      processing,
      total,
    ],
  });
  for (const [name, x] of [[next ? 'Current' : '', c], ...(next ? [['Candidate', next] as const] : [])] as const) {
    const sum = sumText(x, 'nominal');
    f.paragraph(sum ? `${name ? `${name}: n` : 'N'}ominal ${sum}. Slowest ${sumText(x, 'worst')}.` : `${name ? `${name}: n` : 'N'}o finite sum, because ${x.analog ? 'a converter cannot keep up' : 'the wait for the bus has no limit'}.`, { size: 8.5, after: 2 });
  }
  if (c.analog) {
    f.paragraph(c.busBasis, { size: 8.5, after: 2 });
    for (const [name, x] of [['', c], ...(next ? [['Candidate, ', next] as const] : [])] as const) if (x.analog!.schedules.length) f.paragraph(`${name}time each converter needs, of what it has: ${x.analog!.schedules.join(' ')}`.replace(/^./, (l) => l.toUpperCase()), { size: 8.5, after: 2 });
  }
  for (const [name, x] of [['', c], ...(next ? [['Candidate: ', next] as const] : [])] as const) if (x.slow) f.paragraph(`${name}${x.slow}`, { size: 8.5, bold: true, color: INK.bad, after: 2 });
  if (c.reasons.length) f.paragraph(`Open: ${c.reasons.join('. ')}.`, { size: 8.5, bold: true, after: 2 });
  const free = own.filter((r) => r.limitMs === undefined);
  if (free.length) f.paragraph(`No end-to-end limit is set for ${keyList(free.map((r) => r.key))}.`, { size: 8.5, after: 1 });
  for (const l of limits) {
    const at = own.filter((r) => r.limitMs === l);
    const line = (x: Figures) => (x.marginMs !== undefined ? `${short(l)} − ${short(x.worstMs!)} = ${signed(x.marginMs)} ms` : x.knownMarginMs === undefined ? 'no finite margin' : `${short(l)} − ${short(x.knownWorstMs!)} = at most ${signed(x.knownMarginMs)} ms, incomplete`);
    f.paragraph(`Margin for ${keyList(at.map((r) => r.key))}: ${line(at[0])}${next && at[0].candidate ? `, candidate ${line(at[0].candidate)}` : ''}.`, { size: 8.5, after: 1 });
  }
  f.space(8);
}

function engineering(f: Flow, r: Report): void {
  // Room for the introduction and the whole first explanation, which would otherwise leave this heading alone on a page.
  f.heading('Delay breakdown', { size: 16, then: r.explanations.length ? 410 : 40 });
  f.paragraph(`${r.breakdown === 'every' ? 'Every path is explained.' : 'Limiting, over-limit, too slowly sent and incomplete paths are explained.'} Paths worked out in exactly the same way share one explanation. Bars show the slowest modelled delay on one axis from zero, and a dashed line marks each end-to-end limit on it.`, { size: 8.5, color: INK.soft });
  if (!r.explanations.length) { f.paragraph(r.rows.length ? 'No path needs explaining under this setting.' : 'There is no path to explain.'); return; }
  partLegend(f, r.explanations);
  const rows = new Map(r.rows.map((x) => [x.key, x]));
  for (const e of r.explanations) explanation(f, e, rows);
}

function buses(f: Flow, r: Report): void {
  if (!r.buses.length) return;
  f.heading('Bus utilization', { then: 80 });
  f.paragraph('All traffic on each bus is counted, including messages outside the scope of this report.', { size: 8.5, color: INK.soft });
  const c = !!r.comparison;
  f.table({
    columns: [{ title: 'Bus', width: 16 }, { title: 'Load', width: 10, right: true }, ...(c ? [{ title: 'With candidate', width: 12, right: true }] : []), { title: 'Ceiling', width: 10, right: true }, { title: 'What the time on it rests on', width: 62 }],
    rows: r.buses.map((b) => ({
      cells: [
        [{ text: b.bus, bold: true }, small(b.protocol)], { text: b.loadPct === undefined ? 'No load' : `${percent(b.loadPct)}${b.over ? ', over' : ''}`, color: b.over ? INK.bad : INK.text }, ...(c ? [b.candidatePct === undefined ? '' : percent(b.candidatePct)] : []),
        b.loadPct === undefined ? 'None' : b.ceilingPct === undefined ? 'Not set' : `${short(b.ceilingPct)}%`, [{ text: b.basis }, ...(b.assumption ? [small(b.assumption)] : [])],
      ],
    })),
  });
}

function candidate(f: Flow, r: Report): void {
  const c = r.comparison;
  if (!c) return;
  f.heading('Candidate comparison', { size: 16, then: 140 });
  f.paragraph('Trial values from the Timing screen. They have not been applied to the project.', { size: 8.5, color: INK.soft });
  f.table({ columns: [{ title: 'Changed input', width: 40 }, { title: 'Value', width: 20 }, { title: 'Current', width: 20 }, { title: 'Candidate', width: 20 }], rows: c.changes.map((x) => ({ cells: [{ text: x.record, bold: true }, x.field, x.before, x.after] })) });
  const same = 'Not changed';
  f.table({
    columns: [{ title: 'Outcome', width: 40 }, { title: 'Current', width: 30, right: true }, { title: 'Candidate', width: 30, right: true }],
    rows: ([
      ['Paths over the limit', `${r.tally.over} of ${r.tally.paths}`, `${c.tally.over} of ${c.tally.paths}`], ['Paths overloaded', String(r.tally.overloaded), String(c.tally.overloaded)], ['Paths incomplete', String(r.tally.incomplete), String(c.tally.incomplete)],
      ...(c.loads.length ? c.loads.map((l): [string, string, string] => [`${l.bus} utilization, ceiling ${l.ceiling}`, l.before, l.after]) : [['Bus utilization', same, same] as [string, string, string]]),
      ...r.receivers.filter((x) => x.tally.paths).map((x): [string, string, string] => [`Smallest margin at ${x.receiver}, ms`, minimum(x, x.tally), candidateMinimum(x)]),
    ] as [string, string, string][]).map(([label, a, b]) => ({ cells: [{ text: label, bold: true }, a, b] })),
  });
  const keys = (title: string, k: string[]) => f.paragraph(`${title}: ${k.length ? `${plural(k.length, 'path')}, ${keyList(k)}` : 'none'}.`, { after: 2, ...(k.length ? { to: k[0] } : {}) });
  f.paragraph(`LRUs affected: ${none(c.lrus)}.`, { after: 2 });
  keys('New violations', c.newlyLate);
  keys('No longer over the limit', c.noLongerLate);
  keys('Limiting paths it does not change', c.unchangedLimiting);
  if (c.affectedOutside) f.paragraph(`Outside the scope of this report, ${plural(c.affectedOutside, 'more path')} ${c.affectedOutside === 1 ? 'is' : 'are'} affected, and ${c.newlyLateOutside || 'none'} of them would become late.`, { after: 2 });
  for (const x of c.blocking) f.paragraph(`Not feasible: ${x}`, { bold: true, color: INK.bad, after: 2 });
  for (const x of c.cautions) f.paragraph(`To weigh: ${x}`, { after: 2 });
  f.space(8);
  const affected = new Set(c.affected);
  const rows = r.rows.filter((x) => affected.has(x.key) && x.candidate);
  if (rows.length) {
    f.table({
      title: { text: 'Affected paths' },
      columns: [{ title: 'Path', width: 9 }, { title: 'Signal', width: 26 }, { title: 'Receiver', width: 15 }, { title: 'Slowest, current', width: 13, right: true }, { title: 'Slowest, candidate', width: 13, right: true }, { title: 'Margin, current', width: 13, right: true }, { title: 'Margin, candidate', width: 13, right: true }],
      rows: rows.map((x) => ({
        cells: [{ text: x.key, bold: true, to: x.key }, x.signal, [{ text: x.receiver }, small(`${x.bus}, ${x.frame}`)], delayOf(x, 'worst'), delayOf(x.candidate!, 'worst'), { text: marginOf(x), bold: true, color: tone(x) }, { text: marginOf(x.candidate!), bold: true, color: tone(x.candidate!) }],
      })),
    });
  }
}
const candidateMinimum = (x: ReceiverSummary) => (x.candidate ? minimum(x.candidate, x.candidate.tally) : 'No path');

function basis(f: Flow, r: Report): void {
  f.heading('Calculation basis and limits', { then: 60 });
  for (const text of [
    'Slowest = D + wait for the bus + Transmission Time + Tr + k × (Tf + Tr). Nominal = D + Transmission Time + Tr / 2 + k × the larger of Tf and Tr. Margin = end-to-end limit − slowest, where there is a limit. D is the specified delay: the longest time from a new value in the publisher until its message is in the output buffer. The wait for the next transmission is inside it, so a frame has to be sent at least every D ms. Tf is the frame period, Tr the sample period of the receiver, both in ms, and k the delay coefficient of the sampling method. Frames and readings are not in step, so two values the receiver uses can be Tf + Tr apart.',
    'Nominal figures assume a uniformly random phase between publisher and receiver, and a free bus. Their sum is an output of this model, not a measured average.',
    'A proven bound holds while the bus has no errors, every node sends its most urgent frame first, every frame on the bus is in this project, and none is sent more often than its rate and jitter say. A frame that is sent again after an error takes longer. The report supports a review. It does not replace one, and the tool that made it is not qualified.',
    'Where the bus time is an estimate, a frame that repeats while another waits can make the real delay longer than the slowest figure here. An overloaded bus gives no finite delay and no finite margin.',
    'Processing inside the publisher belongs to D. Left out: sensor acquisition before a bus, processing inside the receiver and clock alignment. The delay is not the age of the data since it was measured.',
    'Each LRU has one sampling setting, taken to be that of the task that uses the signal. Where none is chosen, zero-order hold is assumed and marked as the default.',
    ...(r.rows.some((x) => x.analog) ? ['On an analog link the delay is the sum of the terms stated for each end: the specified delay, conversion, settling and filters, the wait for the next sample and for the software to read it, and reconstruction. Reconstruction then counts k times the sum of the sample periods on the path, and nominally the longest of them. The update wait of an output and the response of a transducer are inside the specified delay and are not added again. Only a figure from a datasheet counts as a limit, so one that is measured or assumed makes the result an estimate.'] : []),
    'How far the value itself can be off between two samples is shown on Timing, not here. Figures are compared before rounding.',
  ]) f.paragraph(text, { size: 8.5 });
}

export function reportPdf(r: Report): Uint8Array {
  const f = new Flow({ header: 'ICD WORKBENCH   LATENCY REPORT', right: r.generated, footer: `${r.snapshot.kind === 'working' ? 'Working copy, not a release' : 'Baseline snapshot'}   ${r.snapshot.checksum.slice(0, 16)}` });
  f.heading(r.title, { size: 20, then: 200 });
  f.space(2);
  f.paragraph(r.headline, { size: 13, bold: true, color: r.tone === 'bad' ? INK.bad : r.tone === 'good' ? INK.good : INK.text, after: 2 });
  f.paragraph(r.evidence, { after: 8 });
  for (const n of r.notices) f.paragraph(`Note: ${n}`, { bold: true, size: 8.5 });
  counts(f, r);
  facts(f, r);
  priorities(f, r);
  receiverTable(f, r);
  marginChart(f, r);
  details(f, r);
  omissions(f, r);
  engineering(f, r);
  candidate(f, r);
  buses(f, r);
  basis(f, r);
  if (f.inexact) f.paragraph('Some characters in names have no form in the fonts of this file. They are printed as the plain letter or as their code in brackets. The CSV has the exact names.', { size: 8.5 });
  return f.finish({ title: r.title, producer: r.tool, created: new Date(r.createdAt), id: r.snapshot.checksum });
}

