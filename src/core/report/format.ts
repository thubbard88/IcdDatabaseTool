/** How figures and times are written in a report. The model keeps them unrounded; only these round. */

/** Two decimals, or as many more as it takes for a value off zero not to read as zero. */
export function fixed(n: number): string {
  const size = Math.abs(n);
  if (size === 0) return '0.00';
  const digits = [2, 3, 4, 5, 6, 7, 8, 9].find((d) => Number(size.toFixed(d)) > 0) ?? 9;
  return size.toFixed(digits);
}

/** With a true minus sign, and a plus on what is to spare: "−11.27", "+3.73", "0.00". */
export const signed = (n: number) => (n < 0 ? '−' : n > 0 ? '+' : '') + fixed(n);

/** Up to two decimals, without trailing zeros: 20, 1.27, 0.004. */
export const short = (n: number) => (n < 0 ? '−' : '') + String(Number(fixed(n)));

export const percent = (n: number) => `${fixed(n)}%`;

/** "2026-12-23 14:05:09 America/Los_Angeles (UTC−08:00)" */
export function stamp(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'longOffset',
  }).formatToParts(now);
  const part = (type: string) => parts.find((x) => x.type === type)?.value ?? '';
  const offset = part('timeZoneName').replace(/^GMT/, '').replace('-', '−') || '+00:00';
  return `${part('year')}-${part('month')}-${part('day')} ${part('hour')}:${part('minute')}:${part('second')} ${timeZone} (UTC${offset})`;
}

/** Path keys in their shortest form: "P001 to P003, P007". */
export function keyList(keys: string[]): string {
  const at = (k: string) => Number(k.slice(1));
  const sorted = [...new Set(keys)].sort((a, b) => at(a) - at(b));
  const runs: string[][] = [];
  for (const k of sorted) {
    const run = runs[runs.length - 1];
    if (run && at(run[run.length - 1]) === at(k) - 1) run.push(k);
    else runs.push([k]);
  }
  return runs.map((r) => (r.length > 2 ? `${r[0]} to ${r[r.length - 1]}` : r.join(', '))).join(', ');
}
