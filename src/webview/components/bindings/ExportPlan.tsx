import { connectionPlan } from '../../../core/bindings/plan/build';
import { countedWords, unsavedIntegration } from '../../../core/bindings/words';
import { plural } from '../../../core/routing';
import { saveBytes } from '../../lib/saveFile';
import { useProject } from '../../model/store';
import type { Configuration } from '../../../core/model/types';
import { UntilChecked } from '../UntilChecked';

/** Export connection plan. It waits while a large folder is still being checked, and says what became of the file. */
export function ExportPlan({ configuration, onSaid }: { configuration?: Configuration; onSaid: (text: string) => void }) {
  const { project, saved } = useProject();
  const write = async () => {
    try {
      const made = connectionPlan(project, configuration!.id);
      const errors = made.plan.diagnostics.filter((d) => d.level === 'error').length;
      const unsaved = unsavedIntegration(saved, project);
      onSaid(`Exporting ${made.name}.`);
      const result = await saveBytes(made.name, new TextEncoder().encode(made.text), 'application/json');
      if (result.outcome === 'cancelled') return onSaid(`${made.name} was not saved: cancelled.`);
      if (result.outcome === 'failed') return onSaid(`${made.name} could not be saved. ${result.message}`);
      onSaid([
        result.outcome === 'saved' ? `Saved ${made.name}.` : `${made.name} was handed to the browser to download.`,
        made.plan.ready ? '' : `It says that it is not ready: ${plural(errors, 'error')}. Resolve ${errors === 1 ? 'it' : 'them'} before it is used.`,
        unsaved.length ? `It holds ${countedWords(unsaved)} that ${unsaved.length === 1 ? 'is' : 'are'} not saved yet.` : '',
      ].filter(Boolean).join(' '));
    } catch (e) {
      onSaid(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <UntilChecked>
      <button type="button" className="btn" disabled={!configuration} title={configuration ? undefined : 'Choose or make a configuration'} onClick={() => void write()}>Export connection plan</button>
    </UntilChecked>
  );
}
