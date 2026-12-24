import type { ReactNode } from 'react';
import '../screens/signals/signals.css';

/** Search, grouping and sortable headings, shared by the signal and device catalogues and the receiver delays. */

export function CatalogueToolbar<G extends string>({ label = 'Search', search, placeholder, onSearch, groups, group, onGroup, children }: {
  /** Of the search box, when there is more than one. */
  label?: string;
  search: string;
  placeholder: string;
  onSearch: (text: string) => void;
  groups: readonly { value: G; label: string }[];
  group: G;
  onGroup: (g: G) => void;
  /** Filter chips. */
  children?: ReactNode;
}) {
  return (
    <div className="sig-toolbar">
      <label className="field" style={{ flex: '1 1 260px' }}>
        <span>{label}</span>
        <input type="search" value={search} placeholder={placeholder} onChange={(e) => onSearch(e.target.value)} />
      </label>
      <label className="field">
        <span>Group by</span>
        <select value={group} onChange={(e) => onGroup(e.target.value as G)}>
          {groups.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
        </select>
      </label>
      {children}
    </div>
  );
}

export function SortHeader({ label, active, descending, onSort, width, className, describedBy }: { label: string; active: boolean; descending: boolean; onSort: () => void; width?: string; className?: string; describedBy?: string }) {
  return (
    <th scope="col" className={className} style={{ width }} aria-describedby={describedBy} aria-sort={active ? (descending ? 'descending' : 'ascending') : undefined}>
      <button type="button" className="sig-sort" aria-pressed={active} title={`Sort by ${label.toLowerCase()}`} onClick={onSort}>
        {label}
        <span aria-hidden="true">{active ? (descending ? '▼' : '▲') : ''}</span>
      </button>
    </th>
  );
}

/** The rows under one heading. Without a title they stand alone. */
export function GroupRows({ title, count, span, children }: { title: string; count: number; span: number; children: ReactNode }) {
  return (
    <>
      {title && (
        <tr className="sig-group">
          <th scope="colgroup" colSpan={span}>{title} · {count}</th>
        </tr>
      )}
      {children}
    </>
  );
}
