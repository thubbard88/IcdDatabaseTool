import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';

/** The sample with its signals, messages and realizations repeated under new IDs on the same devices and buses. 60 copies hold 1080 signals. */
export function largeProject(copies: number): Project {
  const s = sampleProject();
  const renamed = <T,>(value: T, i: number): T => (i === 0 ? value
    : JSON.parse(JSON.stringify(value).replace(/(ICD-SIG-|ICD-MSG-|ICD-PHY-)(\d+)/g, `$1${i}$2`).replace(/"EXAMPLE-/g, `"EXAMPLE${i}-`)) as T);
  const every = <T,>(pick: (p: Project) => T): T[] => Array.from({ length: copies }, (_, i) => renamed(pick(s), i));
  return {
    ...s, signals: every((p) => p.signals).flat(), messages: every((p) => p.messages).flat(), realizations: every((p) => p.realizations).flat(),
    mappings: every((p) => p.mappings).flat(), roles: Object.assign({}, ...every((p) => p.roles)),
  };
}
