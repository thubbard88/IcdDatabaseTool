import type { ValueRow } from '../../../core/delivered';

const TONE = { meets: 'ok', fails: 'error', unknown: 'muted' } as const;

/** The verdict in words. The colour only repeats it. */
export const VerdictText = ({ row }: { row: ValueRow }) => <span className={TONE[row.verdict]}>{row.text}</span>;

export function ValueRows({ rows, label }: { rows: ValueRow[]; label: string }) {
  return (
    <div className="scroll-x">
      <table className="t" aria-label={label} style={{ minWidth: 400 }}>
        <thead><tr><th scope="col" style={{ width: '26%' }}>Value</th><th scope="col" style={{ width: '30%' }}>Sent</th><th scope="col">Against the need</th></tr></thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label}>
              <th scope="row">{row.label}</th>
              <td>{row.sent ?? <span className="warn">Not known</span>}</td>
              <td><VerdictText row={row} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
