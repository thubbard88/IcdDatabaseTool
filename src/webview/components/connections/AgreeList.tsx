import type { Agreement } from '../../../core/connect';
import './connections.css';

const MARK = { yes: ['✓', 'Agrees'], no: ['✗', 'Does not agree'], unknown: ['?', 'Not stated'] } as const;

/** Whether the chosen ports agree, line by line, said before anything is connected. */
export function AgreeList({ agreement }: { agreement: Agreement }) {
  return (
    <ul className="agree" aria-label="Whether the ports agree" aria-live="polite">
      {agreement.lines.map((x) => (
        <li key={x.text} className={x.state}>
          <span aria-hidden="true">{MARK[x.state][0]}</span>
          <span><span className="sr-only">{MARK[x.state][1]}: </span>{x.text}</span>
        </li>
      ))}
    </ul>
  );
}
