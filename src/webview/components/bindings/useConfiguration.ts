import { useCallback } from 'react';
import { rememberConfiguration, rememberedConfiguration } from '../../lib/bindings/remembered';
import { useView } from '../../lib/useView';
import { useProject } from '../../model/store';
import type { Configuration } from '../../../core/model/types';

/** The configuration that the page shows. It is view state: choosing one writes nothing to the project. */
export function useConfiguration(): [Configuration | undefined, (id: string) => void] {
  const { project } = useProject();
  const all = project.configurations ?? [];
  const [kept, keep] = useView<string | undefined>('software/configuration', undefined);
  const id = kept ?? rememberedConfiguration(all.map((c) => c.id));
  const choose = useCallback((next: string) => {
    rememberConfiguration(next, (project.configurations ?? []).map((c) => c.id));
    keep(next);
  }, [keep, project.configurations]);
  return [all.find((c) => c.id === id), choose];
}
