import type { ReactNode } from 'react';

/** One way in or out: what it is, and what starts it. */
export function Way({ title, detail, said, children }: { title: string; detail: ReactNode; said?: ReactNode; children: ReactNode }) {
  return (
    <li className="way" aria-label={title}>
      <div className="way-what"><strong>{title}</strong><div className="muted">{detail}</div>{said}</div>
      <div className="row way-start">{children}</div>
    </li>
  );
}
