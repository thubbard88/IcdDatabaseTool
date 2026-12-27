import { NEW_SUBSYSTEM, type MessageForm, type Problem } from '../../lib/addSignal';
import type { Project } from '../../../core/model/types';
import { Pick as Choice, Text } from '../guided/fields';

export type MessageText = Pick<MessageForm, 'name' | 'subsystem' | 'newSubsystem' | 'description' | 'requirements'>;

/** What is entered about a new message, inside a form. */
export function MessageFields({ value: f, subsystems, problems, onChange }: { value: MessageText; subsystems: Project['subsystems']; problems: Problem[]; onChange: (part: Partial<MessageText>) => void }) {
  const text = (field: keyof MessageText, label: string, more: { rows?: number; hint?: string; wide?: boolean } = {}) =>
    <Text field={field} label={label} value={f[field]} onChange={(v) => onChange({ [field]: v })} problems={problems} {...more} />;
  return (
    <>
      {text('name', 'Message name')}
      <Choice field="subsystem" label="Subsystem" value={f.subsystem} problems={problems} onChange={(subsystem) => onChange({ subsystem })}>
        <option value="">Choose a subsystem</option>
        {subsystems.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        <option value={NEW_SUBSYSTEM}>New subsystem</option>
      </Choice>
      {f.subsystem === NEW_SUBSYSTEM && text('newSubsystem', 'Name of the new subsystem')}
      {text('description', 'Purpose of the message, optional', { rows: 2, wide: true })}
      {text('requirements', 'Message requirements, optional', { rows: 2, wide: true, hint: 'One to a line: the ID, then its title' })}
    </>
  );
}
