/** Times are stored in UTC, in full. A person reads them in the time zone of their computer. */

const two = (n: number) => String(n).padStart(2, '0');
/** Nothing for a day without a time, which no time zone moves, and for what is no time. */
const read = (iso: string): Date | undefined => {
  const at = iso.includes('T') ? new Date(iso) : undefined;
  return at && !Number.isNaN(at.getTime()) ? at : undefined;
};

/** "2026-12-24" */
export function localDay(iso: string): string {
  const d = read(iso);
  return d ? `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}` : iso.slice(0, 10);
}

/** "2026-12-24 17:05" */
export function localMinute(iso: string): string {
  const d = read(iso);
  return d ? `${localDay(iso)} ${two(d.getHours())}:${two(d.getMinutes())}` : iso.slice(0, 16).replace('T', ' ');
}
