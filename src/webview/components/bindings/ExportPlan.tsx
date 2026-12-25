import { connectionPlan } from '../../lib/bindings/plan/build';
import { plural } from '../../lib/routing';
import { saveFile } from '../../lib/saveFile';
import { useProject } from '../../model/store';
import type { Configuration } from '../../model/types';
import { UntilChecked } from '../UntilChecked';

/** Export connection plan, saved as the other exports are. It waits while a large folder is still being checked. */
export function ExportPlan({ configuration, onSaid }: { configuration?: Configuration; onSaid: (text: string) => void }) {
  const { project } = useProject();
  const write = () => {
    try {
      const made = connectionPlan(project, configuration!.id);
      saveFile(made.name, made.text, 'application/json');
      const errors = made.plan.diagnostics.filter((d) => d.level === 'error').length;
      onSaid(made.plan.ready
        ? `Exporting ${made.name}.`
        : `Exporting ${made.name}. It says that it is not ready: ${plural(errors, 'error')}. Resolve ${errors === 1 ? 'it' : 'them'} before it is used.`);
    } catch (e) {
      onSaid(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <UntilChecked>
      <button type="button" className="btn" disabled={!configuration} title={configuration ? undefined : 'Choose or make a configuration'} onClick={write}>Export connection plan</button>
    </UntilChecked>
  );
}
