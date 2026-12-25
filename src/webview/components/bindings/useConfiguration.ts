import { useProject } from '../../model/store';
import { useView } from '../../lib/useView';
import type { Configuration } from '../../model/types';

/** The configuration that the page shows. It is view state: choosing one writes nothing to the project. */
export function useConfiguration(): [Configuration | undefined, (id: string) => void] {
  const { project } = useProject();
  const [id, choose] = useView<string>('software/configuration', '');
  return [project.configurations?.find((c) => c.id === id), choose];
}
