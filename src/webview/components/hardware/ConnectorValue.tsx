import { useState } from 'react';
import { editConnectors } from '../../../core/designEdits';
import type { Connector } from '../../../core/model/types';
import type { Here } from '../../lib/hardware/here';
import { leaving } from '../../lib/openEdits';
import { FieldRow } from '../analog/FieldGroups';
import { useSetShared } from './useSetShared';
import './hardware.css';

/** One value of a connector that is from the description of its LRU: the type, or what a contact is for. */
export function ConnectorValue({ conn, here, label, keys, name, value, options, required, set }: {
  conn: Connector;
  here: Here;
  label: string;
  /** Its fields in the description. The bus of a contact is one of two: a port, or a word such as Power. */
  keys: string[];
  /** What it is a value of, if not of the connector. */
  name?: string;
  value: string;
  options?: [value: string, label: string][];
  required?: boolean;
  set: (c: Connector, value: string) => Connector;
}) {
  const [open, setOpen] = useState(false);
  const setShared = useSetShared();
  const shared = { here, keys, label, ...(here.part ? {} : { fixed: 'The description does not have this hardware, so its values cannot be changed. Checks says what to do.' }) };
  return (
    <FieldRow
      field={{ key: keys[0], label, required, parts: [{ name: '', label, ...(options ? { type: 'choice', options } : { type: 'text' }) }] }}
      name={name ? `${name} of ${conn.ref}` : conn.ref} value={value || undefined} shared={shared} open={open} onOpen={(on) => (on ? leaving(() => setOpen(true), 'field') : setOpen(false))}
      onSet={(v, say) => say && setShared(shared, (p, x) => editConnectors(p, (c) => (c.dev === conn.dev && c.ref === conn.ref ? set(c, v === undefined ? '' : String(v)) : c), x), say)}
    />
  );
}
