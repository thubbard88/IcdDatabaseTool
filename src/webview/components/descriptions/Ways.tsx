import type { ReactNode } from 'react';
import { Go } from '../../lib/router';
import { useProject } from '../../model/store';
import { dbcBuses } from '../../lib/dbc/draft';
import { Editing } from '../readOnly/Editing';

/** A way to add a description that opens a form here or starts an import. */
export type Way = 'type' | 'interface' | 'package';

interface Entry { key: Way | 'sheets'; label: string; text: ReactNode }

const WAYS: Entry[] = [
  { key: 'type', label: 'Start with the part and its ports', text: 'By hand, also from a PDF or a paper ICD, which nothing reads automatically. You need the document: enter the part and its ports here, then each word or frame under Sends with Add word (ARINC 429) or Add frame (CAN, CAN FD).' },
  { key: 'interface', label: 'Start with what it sends and needs', text: 'By hand: brings the messages it sends and the inputs it needs, chosen from the message definitions of the project.' },
  { key: 'package', label: 'Import package', text: 'Brings one released revision of a description, with its messages, signals and LRU types. It needs a library package (.icdlib.json) that ICD Workbench wrote, in this project or a supplier’s.' },
  { key: 'sheets', label: 'Import spreadsheet', text: 'Brings the rows of a workbook or CSV files, which can hold LRUs and buses as well as descriptions. It needs an .xlsx workbook or CSV files. Message definitions and interfaces are sheets of the form that ICD Workbench writes.' },
];

/** What each way is called, for the head of its form. */
export const WAY_LABEL = Object.fromEntries(WAYS.map((x) => [x.key, x.label])) as Record<Way, string>;

/** The ways in, each with what it brings and what it needs. */
export function Ways({ onForm, onSheets }: { onForm: (way: Way) => void; onSheets: () => void }) {
  const { project } = useProject();
  return (
    <>
      <ul className="desc-ways">
        {WAYS.map(({ key, label, text }) => (
          <li key={key}>
            <Editing><button type="button" className="btn" aria-describedby={`desc-way-${key}`} onClick={() => (key === 'sheets' ? onSheets() : onForm(key))}>{label}</button></Editing>
            <p id={`desc-way-${key}`} className="secondary">{text}</p>
          </li>
        ))}
      </ul>
      <p className="muted">
        A DBC file is not listed here: it describes a CAN network, and its nodes become installed LRUs, not a description. <Go to="buses">Import it under Connections</Go>, where it needs a CAN or CAN FD bus to compare the file with{dbcBuses(project).length ? '.' : ', and the project has none yet.'}
      </p>
    </>
  );
}
